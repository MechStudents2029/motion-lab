/**
 * Gesture & 2D spring physics engine.
 *
 * Builds on the closed-form 1D solver in ./spring.ts:
 *   - {@link Spring2D}: two independent closed-form oscillators, one per axis.
 *   - {@link VelocityTracker}: pointer release-velocity estimation.
 *   - Exponential inertial decay, hyperbolic rubber-band resistance and snap-target selection.
 *
 * Units: positions in px, velocities in px/s, times in seconds unless a name ends in ms.
 */

import {
  computeSettlingTime,
  derive,
  evaluateSpring,
  type DampingRegime,
  type SettlingOptions,
  type SpringParams,
} from "./spring";

export interface Vec2 {
  x: number;
  y: number;
}

export interface Spring2DState extends Vec2 {
  vx: number;
  vy: number;
}

export interface Spring2DSample extends Spring2DState {
  t: number;
  /** Speed |v| in px/s. */
  speed: number;
  kinetic: number;
  potential: number;
  energy: number;
  /** Distance from the target, px. */
  distance: number;
  regime: DampingRegime;
}

function finite(n: number, name: string): void {
  if (!Number.isFinite(n)) throw new RangeError(`${name} must be a finite number`);
}

/**
 * 2D closed-form damped harmonic oscillator.
 *
 * Each axis is an independent 1D spring with the same parameters, so the 2D
 * solution is exact: x(t) and y(t) come from the Day 1 closed forms and the
 * trajectory is a (possibly spiralling) curve toward the target.
 *
 * The instance stores its launch state and a clock origin; `evaluate(t)` takes
 * time in seconds since the launch. {@link retarget} rebases the launch onto the
 * current state so position and velocity are preserved exactly (C1 continuity).
 */
export class Spring2D {
  params: SpringParams;
  private target: Vec2;
  private initial: Spring2DState;
  /** Clock origin: evaluate(t) uses t - origin. */
  private origin = 0;

  constructor(params: SpringParams, target: Vec2, initial: Spring2DState = { x: target.x, y: target.y, vx: 0, vy: 0 }) {
    derive(params); // validates
    finite(target.x, "target.x");
    finite(target.y, "target.y");
    for (const k of ["x", "y", "vx", "vy"] as const) finite(initial[k], `initial.${k}`);
    this.params = { ...params };
    this.target = { ...target };
    this.initial = { ...initial };
  }

  getTarget(): Vec2 {
    return { ...this.target };
  }

  getInitial(): Spring2DState {
    return { ...this.initial };
  }

  /** Exact state at time t (seconds since launch). */
  evaluate(t: number): Spring2DSample {
    const tau = Math.max(0, t - this.origin);
    const sx = evaluateSpring(this.params, { x: this.initial.x, v: this.initial.vx }, this.target.x, tau);
    const sy = evaluateSpring(this.params, { x: this.initial.y, v: this.initial.vy }, this.target.y, tau);
    return {
      t,
      x: sx.x,
      y: sy.x,
      vx: sx.v,
      vy: sy.v,
      speed: Math.hypot(sx.v, sy.v),
      kinetic: sx.kinetic + sy.kinetic,
      potential: sx.potential + sy.potential,
      energy: sx.energy + sy.energy,
      distance: Math.hypot(sx.x - this.target.x, sy.x - this.target.y),
      regime: derive(this.params).regime,
    };
  }

  /**
   * Mid-flight retargeting at time t: captures the current (x, y, vx, vy) and
   * relaunches toward `nextTarget` from exactly that state. Optionally swaps the
   * spring parameters at the same instant (parameter changes are also continuous).
   */
  retarget(t: number, nextTarget: Vec2, params: SpringParams = this.params): void {
    const s = this.evaluate(t);
    if (params !== this.params) derive(params);
    finite(nextTarget.x, "nextTarget.x");
    finite(nextTarget.y, "nextTarget.y");
    this.params = { ...params };
    this.initial = { x: s.x, y: s.y, vx: s.vx, vy: s.vy };
    this.target = { ...nextTarget };
    this.origin = t;
  }

  /** Restart from an explicit state at time t (e.g. after a drag release). */
  reset(t: number, state: Spring2DState, target: Vec2 = this.target, params: SpringParams = this.params): void {
    derive(params);
    this.params = { ...params };
    this.initial = { ...state };
    this.target = { ...target };
    this.origin = t;
  }

  /**
   * 2D settling time: the time (since launch) after which both axes stay within
   * their settling tolerances. Equals the max of the two 1D settling times.
   * Returns Infinity if either axis is undamped and moving.
   */
  settlingTime(opts: SettlingOptions = {}): number {
    const tx = computeSettlingTime(this.params, { x: this.initial.x, v: this.initial.vx }, this.target.x, opts);
    const ty = computeSettlingTime(this.params, { x: this.initial.y, v: this.initial.vy }, this.target.y, opts);
    return this.origin + Math.max(tx, ty);
  }

  isSettled(t: number, opts: SettlingOptions = {}): boolean {
    return t >= this.settlingTime(opts);
  }
}

// ---------------------------------------------------------------------------
// Velocity tracking
// ---------------------------------------------------------------------------

export interface PointerSample {
  x: number;
  y: number;
  /** Timestamp in milliseconds (e.g. event.timeStamp). */
  t: number;
}

export interface VelocityTrackerOptions {
  /** Only samples within this many ms before the newest sample are used. Default 100. */
  windowMs?: number;
  /** If the pointer has not moved for this many ms before the query time, velocity is 0. Default 80. */
  staleMs?: number;
  /** Time constant (ms) of the exponential recency weights. Default 40. */
  tauMs?: number;
  /** Maximum reported speed in px/s; spikes are scaled down to this magnitude. Default 6000. */
  maxSpeed?: number;
}

/**
 * Pointer velocity estimator.
 *
 * Velocity is the slope of a weighted linear regression of position against time
 * over the samples inside a bounded window ending at the newest sample:
 *
 *   slope = Σ wᵢ (tᵢ − t̄)(pᵢ − p̄) / Σ wᵢ (tᵢ − t̄)²,   wᵢ = exp(−(t_last − tᵢ) / τ)
 *
 * Recency weighting lets the estimate follow direction changes quickly while the
 * regression averages out per-event jitter. Duplicate timestamps are ignored and
 * non-monotonic samples are dropped. If the pointer paused (query time is more
 * than `staleMs` after the last sample) the velocity is exactly 0.
 */
export class VelocityTracker {
  private samples: PointerSample[] = [];
  private readonly windowMs: number;
  private readonly staleMs: number;
  private readonly tauMs: number;
  private readonly maxSpeed: number;

  constructor(opts: VelocityTrackerOptions = {}) {
    this.windowMs = opts.windowMs ?? 100;
    this.staleMs = opts.staleMs ?? 80;
    this.tauMs = opts.tauMs ?? 40;
    this.maxSpeed = opts.maxSpeed ?? 6000;
    if (!(this.windowMs > 0) || !(this.tauMs > 0) || !(this.staleMs >= 0) || !(this.maxSpeed > 0)) {
      throw new RangeError("invalid VelocityTracker options");
    }
  }

  /** Record a pointer position. Samples older than the newest one are ignored. */
  add(x: number, y: number, t: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(t)) return;
    const last = this.samples[this.samples.length - 1];
    if (last && t <= last.t) return;
    this.samples.push({ x, y, t });
    // Keep a little more than the window so the window is always complete.
    const cutoff = t - this.windowMs * 2;
    while (this.samples.length > 2 && this.samples[0]!.t < cutoff) this.samples.shift();
  }

  clear(): void {
    this.samples = [];
  }

  get size(): number {
    return this.samples.length;
  }

  /**
   * Estimated velocity in px/s. `now` (ms) is the time of the query, defaulting
   * to the newest sample's timestamp.
   */
  velocity(now?: number): Vec2 {
    const n = this.samples.length;
    if (n < 2) return { x: 0, y: 0 };
    const last = this.samples[n - 1]!;
    const query = now ?? last.t;
    if (query - last.t > this.staleMs) return { x: 0, y: 0 };

    const from = last.t - this.windowMs;
    const win = this.samples.filter((s) => s.t >= from);
    if (win.length < 2) return { x: 0, y: 0 };

    let sw = 0, st = 0, sx = 0, sy = 0;
    const ws = win.map((s) => {
      const w = Math.exp(-(last.t - s.t) / this.tauMs);
      sw += w;
      st += w * s.t;
      sx += w * s.x;
      sy += w * s.y;
      return w;
    });
    const mt = st / sw, mx = sx / sw, my = sy / sw;
    let den = 0, nx = 0, ny = 0;
    win.forEach((s, i) => {
      const w = ws[i]!;
      const dt = s.t - mt;
      den += w * dt * dt;
      nx += w * dt * (s.x - mx);
      ny += w * dt * (s.y - my);
    });
    if (den <= 1e-12) return { x: 0, y: 0 };
    // px/ms -> px/s
    let vx = (nx / den) * 1000;
    let vy = (ny / den) * 1000;
    const speed = Math.hypot(vx, vy);
    if (speed > this.maxSpeed) {
      vx *= this.maxSpeed / speed;
      vy *= this.maxSpeed / speed;
    }
    return { x: vx, y: vy };
  }
}

// ---------------------------------------------------------------------------
// Inertial decay
// ---------------------------------------------------------------------------

function assertDecay(decayRate: number): void {
  if (!Number.isFinite(decayRate) || decayRate <= 0) throw new RangeError("decayRate must be a finite number > 0");
}

export interface DecayState {
  position: number;
  velocity: number;
}

/**
 * Exponential deceleration: v′ = −λ v, so v(t) = v0 e^(−λt) and
 * x(t) = x0 + (v0 / λ)(1 − e^(−λt)). Returns the position and velocity at time t.
 */
export function evaluateDecay(pos: number, vel: number, decayRate: number, t: number): DecayState {
  assertDecay(decayRate);
  if (t <= 0) return { position: pos, velocity: vel };
  const e = Math.exp(-decayRate * t);
  return { position: pos + (vel / decayRate) * (1 - e), velocity: vel * e };
}

/** Resting point of the exponential decay: x∞ = x0 + v0 / λ (also = ∫₀^∞ v(t) dt + x0). */
export function projectDecay(pos: number, vel: number, decayRate: number): number {
  assertDecay(decayRate);
  return pos + vel / decayRate;
}

/** 2D resting point of the exponential decay. */
export function projectDecay2D(pos: Vec2, vel: Vec2, decayRate: number): Vec2 {
  return { x: projectDecay(pos.x, vel.x, decayRate), y: projectDecay(pos.y, vel.y, decayRate) };
}

/** 2D evaluation of the exponential decay. */
export function evaluateDecay2D(pos: Vec2, vel: Vec2, decayRate: number, t: number): { position: Vec2; velocity: Vec2 } {
  const x = evaluateDecay(pos.x, vel.x, decayRate, t);
  const y = evaluateDecay(pos.y, vel.y, decayRate, t);
  return { position: { x: x.position, y: y.position }, velocity: { x: x.velocity, y: y.velocity } };
}

// ---------------------------------------------------------------------------
// Rubber band
// ---------------------------------------------------------------------------

/**
 * Hyperbolic rubber-band resistance for dragging past a bound:
 *
 *   rb(d) = d · c · L / (L + c · |d|)
 *
 * Odd in d, strictly increasing, rb′(0) = c, and |rb(d)| < L for every finite d:
 * the further you pull, the harder it gets, but the offset never reaches L.
 */
export function rubberBand(offset: number, limit: number, c = 0.55): number {
  if (!Number.isFinite(limit) || limit < 0) throw new RangeError("limit must be a finite number >= 0");
  if (!Number.isFinite(c) || c <= 0) throw new RangeError("c must be a finite number > 0");
  if (!Number.isFinite(offset) || offset === 0 || limit === 0) return 0;
  return (offset * c * limit) / (limit + c * Math.abs(offset));
}

/**
 * Maps a raw dragged coordinate to a displayed coordinate that follows the
 * pointer 1:1 inside [min, max] and rubber-bands beyond either edge.
 */
export function rubberBandClamp(raw: number, min: number, max: number, limit: number, c = 0.55): number {
  if (raw < min) return min + rubberBand(raw - min, limit, c);
  if (raw > max) return max + rubberBand(raw - max, limit, c);
  return raw;
}

// ---------------------------------------------------------------------------
// Snap targets
// ---------------------------------------------------------------------------

export interface SnapSelection {
  /** Index of the chosen target in the input array. */
  index: number;
  target: Vec2;
  /** Projected inertial resting point (before snapping). */
  projected: Vec2;
  /** Distance from the projected point to the chosen target. */
  distance: number;
}

/**
 * Projects the inertial resting point x∞ = x0 + v0 / λ and chooses the snap
 * target nearest to it (Euclidean). Ties resolve to the lowest index.
 */
export function selectSnapTarget(pos: Vec2, vel: Vec2, targets: readonly Vec2[], decayRate: number): SnapSelection {
  if (targets.length === 0) throw new RangeError("targets must not be empty");
  const projected = projectDecay2D(pos, vel, decayRate);
  let best = 0;
  let bestD = Infinity;
  targets.forEach((tg, i) => {
    const d = Math.hypot(tg.x - projected.x, tg.y - projected.y);
    if (d < bestD - 1e-12) {
      bestD = d;
      best = i;
    }
  });
  return { index: best, target: { ...targets[best]! }, projected, distance: bestD };
}
