/**
 * Closed-form damped harmonic oscillator engine.
 *
 *   m x'' + c x' + k (x - target) = 0
 *
 * Working in displacement from the target, y = x - target, the equation is
 *   y'' + 2 ζ ω0 y' + ω0² y = 0
 * with ω0 = sqrt(k / m) and ζ = c / (2 sqrt(k m)).
 *
 * All three damping regimes are solved analytically, so evaluating the state
 * at an arbitrary time t is O(1) and free of integration drift.
 */

export type DampingRegime = "underdamped" | "critically-damped" | "overdamped" | "undamped";

export interface SpringParams {
  /** Spring stiffness k (N/m in SI-like units, or px-scaled). Must be > 0. */
  stiffness: number;
  /** Viscous damping coefficient c. Must be >= 0. */
  damping: number;
  /** Mass m. Must be > 0. */
  mass: number;
}

export interface PerceptualParams {
  /** Approximate duration of one natural period, in seconds: response = 2π / ω0. */
  response: number;
  /** Damping ratio ζ. 1 = critically damped, < 1 oscillates, > 1 overdamped. */
  dampingFraction: number;
  /** Mass, default 1. Kept so the conversion is lossless. */
  mass?: number;
}

export interface SpringState {
  /** Position x. */
  x: number;
  /** Velocity dx/dt. */
  v: number;
}

export interface SpringSample extends SpringState {
  t: number;
  /** Acceleration d²x/dt². */
  a: number;
  kinetic: number;
  potential: number;
  energy: number;
}

export interface DerivedParams {
  omega0: number;
  zeta: number;
  regime: DampingRegime;
  /** Damped angular frequency ωd = ω0 sqrt(1 - ζ²), only meaningful for ζ < 1 (0 otherwise). */
  omegaD: number;
}

/** Half-width of the guard band around ζ = 1 where the critically damped closed form is used. */
export const CRITICAL_EPSILON = 1e-6;

export function assertParams(p: SpringParams): void {
  if (!Number.isFinite(p.stiffness) || p.stiffness <= 0) throw new RangeError("stiffness must be a finite number > 0");
  if (!Number.isFinite(p.damping) || p.damping < 0) throw new RangeError("damping must be a finite number >= 0");
  if (!Number.isFinite(p.mass) || p.mass <= 0) throw new RangeError("mass must be a finite number > 0");
}

export function derive(p: SpringParams): DerivedParams {
  assertParams(p);
  const omega0 = Math.sqrt(p.stiffness / p.mass);
  const zeta = p.damping / (2 * Math.sqrt(p.stiffness * p.mass));
  let regime: DampingRegime;
  if (zeta === 0) regime = "undamped";
  else if (Math.abs(zeta - 1) < CRITICAL_EPSILON) regime = "critically-damped";
  else if (zeta < 1) regime = "underdamped";
  else regime = "overdamped";
  const omegaD = zeta < 1 ? omega0 * Math.sqrt(1 - zeta * zeta) : 0;
  return { omega0, zeta, regime, omegaD };
}

/** Perceptual (response, dampingFraction) -> physical (stiffness, damping, mass). */
export function perceptualToPhysical(q: PerceptualParams): SpringParams {
  if (!Number.isFinite(q.response) || q.response <= 0) throw new RangeError("response must be > 0");
  if (!Number.isFinite(q.dampingFraction) || q.dampingFraction < 0) throw new RangeError("dampingFraction must be >= 0");
  const mass = q.mass ?? 1;
  if (!Number.isFinite(mass) || mass <= 0) throw new RangeError("mass must be > 0");
  const omega0 = (2 * Math.PI) / q.response;
  const stiffness = mass * omega0 * omega0;
  const damping = 2 * q.dampingFraction * Math.sqrt(stiffness * mass);
  return { stiffness, damping, mass };
}

/** Physical -> perceptual. Inverse of {@link perceptualToPhysical}. */
export function physicalToPerceptual(p: SpringParams): Required<PerceptualParams> {
  const d = derive(p);
  return { response: (2 * Math.PI) / d.omega0, dampingFraction: d.zeta, mass: p.mass };
}

/**
 * Displacement from target y(t) and velocity y'(t), given initial displacement y0 and velocity v0.
 * Internal helper shared by state evaluation and settling/overshoot analysis.
 */
function displacement(d: DerivedParams, y0: number, v0: number, t: number): { y: number; v: number } {
  const { omega0, zeta } = d;
  if (t <= 0) return { y: y0, v: v0 };

  if (d.regime === "undamped") {
    const c = Math.cos(omega0 * t);
    const s = Math.sin(omega0 * t);
    return { y: y0 * c + (v0 / omega0) * s, v: v0 * c - y0 * omega0 * s };
  }

  if (d.regime === "critically-damped") {
    const e = Math.exp(-omega0 * t);
    const b = v0 + omega0 * y0;
    return { y: e * (y0 + b * t), v: e * (v0 - omega0 * b * t) };
  }

  if (d.regime === "underdamped") {
    const wd = d.omegaD;
    const decay = zeta * omega0;
    const e = Math.exp(-decay * t);
    const b = (v0 + decay * y0) / wd;
    const c = Math.cos(wd * t);
    const s = Math.sin(wd * t);
    const y = e * (y0 * c + b * s);
    const v = e * ((b * wd - decay * y0) * c - (y0 * wd + decay * b) * s);
    return { y, v };
  }

  // Overdamped. Roots r1, r2 = -ζω0 ± ω0 sqrt(ζ² - 1), both real and negative.
  // r2 is computed via the product relation r1 r2 = ω0² to avoid cancellation for large ζ.
  const s = omega0 * Math.sqrt(zeta * zeta - 1);
  const r1 = -zeta * omega0 + s; // slow root, in (-ω0, 0)
  const r2 = -(omega0 * omega0) / -r1; // = ω0² / r1, fast root
  const e1 = Math.exp(r1 * t);
  const e2 = Math.exp(r2 * t);
  const c1 = (v0 - r2 * y0) / (r1 - r2);
  const c2 = y0 - c1;
  return { y: c1 * e1 + c2 * e2, v: c1 * r1 * e1 + c2 * r2 * e2 };
}

/** Analytic state (position, velocity, acceleration, energies) at time t. */
export function evaluateSpring(
  p: SpringParams,
  initial: SpringState,
  target: number,
  t: number,
): SpringSample {
  const d = derive(p);
  const { y, v } = displacement(d, initial.x - target, initial.v, t);
  const x = y + target;
  // a from the ODE itself: m a = -c v - k y
  const a = (-p.damping * v - p.stiffness * y) / p.mass;
  const kinetic = 0.5 * p.mass * v * v;
  const potential = 0.5 * p.stiffness * y * y;
  return { t, x, v, a, kinetic, potential, energy: kinetic + potential };
}

export interface SettlingOptions {
  /** Absolute position tolerance. Default: 0.1% of the initial displacement (min 1e-6 of unit scale handled by caller). */
  tolerance?: number;
  /** Also require |v| below this. Default: tolerance * ω0 (velocity scale of the tolerance). */
  velocityTolerance?: number;
  /** Upper search bound in seconds. Default 60. */
  maxTime?: number;
}

/**
 * Settling time: the earliest time after which |x(t) - target| <= tolerance and
 * |v(t)| <= velocityTolerance for all later t (within maxTime).
 * Returns Infinity for an undamped spring that is not already at rest.
 */
export function computeSettlingTime(
  p: SpringParams,
  initial: SpringState,
  target: number,
  opts: SettlingOptions = {},
): number {
  const d = derive(p);
  const y0 = initial.x - target;
  const scale = Math.max(Math.abs(y0), Math.abs(initial.v) / d.omega0);
  if (scale === 0) return 0;
  const tol = opts.tolerance ?? 1e-3 * Math.abs(y0 || scale);
  const vtol = opts.velocityTolerance ?? tol * d.omega0;
  const maxTime = opts.maxTime ?? 60;

  const inside = (t: number): boolean => {
    const s = displacement(d, y0, initial.v, t);
    return Math.abs(s.y) <= tol && Math.abs(s.v) <= vtol;
  };

  if (d.regime === "undamped") return inside(0) && Math.abs(y0) <= tol && Math.abs(initial.v) <= vtol ? 0 : Infinity;

  // Scan forward to find a time that is inside and stays inside; then bisect on the last exit.
  // Step is a fraction of the natural period so oscillations cannot hide between samples.
  const dt = (2 * Math.PI) / d.omega0 / 64;
  let t = 0;
  let lastOutside = inside(0) ? -1 : 0;
  // Walk until we are past the last exit. Because the envelope decays, once the
  // decay envelope is below tolerance the motion stays inside.
  const envelopeDone = envelopeTime(d, y0, initial.v, Math.min(tol, vtol / d.omega0));
  const horizon = Math.min(maxTime, Math.max(envelopeDone * 1.5 + dt, dt * 4));
  while (t < horizon) {
    t += dt;
    if (!inside(t)) lastOutside = t;
  }
  if (lastOutside < 0) return 0;
  if (lastOutside >= maxTime) return Infinity;
  // Bisect between lastOutside and the next guaranteed-inside point.
  let lo = lastOutside;
  let hi = Math.min(horizon + dt, maxTime);
  // Ensure hi is inside by walking forward if needed.
  let guard = 0;
  while (!inside(hi) && hi < maxTime && guard++ < 10000) hi += dt;
  if (!inside(hi)) return Infinity;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (inside(mid)) hi = mid;
    else lo = mid;
  }
  // hi is inside; but the condition is "stays inside afterwards". Verify forward and push if a later exit exists.
  let check = hi;
  let exit = -1;
  const end = Math.min(maxTime, hi + (2 * Math.PI) / d.omega0 * 2 + envelopeDone);
  while (check < end) {
    check += dt / 2;
    if (!inside(check)) exit = check;
  }
  if (exit < 0) return hi;
  lo = exit;
  hi = end + dt;
  guard = 0;
  while (!inside(hi) && hi < maxTime && guard++ < 10000) hi += dt;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (inside(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Time at which a conservative decay envelope falls below tol. */
function envelopeTime(d: DerivedParams, y0: number, v0: number, tol: number): number {
  const { omega0, zeta } = d;
  if (tol <= 0) return 60;
  if (zeta === 0) return 60;
  if (zeta < 1 - CRITICAL_EPSILON) {
    const decay = zeta * omega0;
    const b = (v0 + decay * y0) / d.omegaD;
    const amp = Math.hypot(y0, b);
    // velocity envelope <= amp * ω0 * (1 + ζ) roughly; use amp * ω0 / sqrt(1-ζ²) bound
    const vAmp = (amp * omega0) / Math.sqrt(1 - zeta * zeta);
    const bound = Math.max(amp, vAmp / omega0);
    return bound <= tol ? 0 : Math.log(bound / tol) / decay;
  }
  if (zeta <= 1 + CRITICAL_EPSILON) {
    // |y| <= (|y0| + |v0 + ω0 y0| t) e^{-ω0 t}; search
    return polyEnvelope(omega0, Math.abs(y0), Math.abs(v0 + omega0 * y0), tol, 1);
  }
  const s = omega0 * Math.sqrt(zeta * zeta - 1);
  const r1 = zeta * omega0 - s; // slow decay rate > 0
  const slow = -(-zeta * omega0 + s);
  void r1;
  const amp = Math.abs(y0) + Math.abs(v0) / omega0 + Math.abs(y0);
  return amp <= tol ? 0 : Math.log(amp / tol) / slow + 1 / slow;
}

function polyEnvelope(rate: number, a: number, b: number, tol: number, _n: number): number {
  let t = 0;
  const dt = 0.01 / rate;
  for (let i = 0; i < 1e6; i++) {
    if ((a + b * t) * Math.exp(-rate * t) <= tol && (b + rate * (a + b * t)) * Math.exp(-rate * t) <= tol * rate * 4 + tol) {
      // refine not required; conservative
      if ((a + b * t) * Math.exp(-rate * t) <= tol) return t;
    }
    t += dt;
  }
  return t;
}

export interface OvershootResult {
  /** Maximum excursion past the target, in position units (>= 0). */
  absolute: number;
  /** absolute / |x0 - target|, or 0 when starting at the target. */
  relative: number;
  /** Time of the peak overshoot, or null if there is none. */
  time: number | null;
}

/**
 * Peak overshoot: the largest amount by which the trajectory crosses and goes
 * beyond the target, measured on the far side of the target relative to the
 * initial displacement. For a critically/over-damped spring released from rest
 * this is 0.
 */
export function computeOvershoot(p: SpringParams, initial: SpringState, target: number): OvershootResult {
  const d = derive(p);
  const y0 = initial.x - target;
  const dir = y0 !== 0 ? Math.sign(y0) : -Math.sign(initial.v) || 1;
  // Overshoot side is -dir.
  const period = (2 * Math.PI) / (d.omegaD > 0 ? d.omegaD : d.omega0);
  const horizon = d.zeta === 0 ? period * 1.01 : Math.min(60, envelopeTime(d, y0, initial.v, 1e-9 * Math.max(Math.abs(y0), 1e-12)) + period);
  const n = 4000;
  let best = 0;
  let bestT: number | null = null;
  let prevV = initial.v;
  let prevT = 0;
  for (let i = 1; i <= n; i++) {
    const t = (horizon * i) / n;
    const s = displacement(d, y0, initial.v, t);
    // extremum where velocity changes sign
    if (prevV !== 0 && Math.sign(s.v) !== Math.sign(prevV)) {
      let lo = prevT;
      let hi = t;
      const s0 = Math.sign(prevV);
      for (let k = 0; k < 60; k++) {
        const mid = 0.5 * (lo + hi);
        if (Math.sign(displacement(d, y0, initial.v, mid).v) === s0) lo = mid;
        else hi = mid;
      }
      const tm = 0.5 * (lo + hi);
      const ym = displacement(d, y0, initial.v, tm).y;
      const beyond = -dir * ym;
      if (beyond > best) {
        best = beyond;
        bestT = tm;
      }
    }
    prevV = s.v;
    prevT = t;
  }
  const rel = y0 !== 0 ? best / Math.abs(y0) : 0;
  return { absolute: best, relative: rel, time: bestT };
}

/** Classical RK4 step of the spring ODE. */
export function stepSpringRK4(p: SpringParams, state: SpringState, target: number, dt: number): SpringState {
  assertParams(p);
  const acc = (x: number, v: number) => (-p.damping * v - p.stiffness * (x - target)) / p.mass;
  const { x, v } = state;
  const k1x = v;
  const k1v = acc(x, v);
  const k2x = v + 0.5 * dt * k1v;
  const k2v = acc(x + 0.5 * dt * k1x, v + 0.5 * dt * k1v);
  const k3x = v + 0.5 * dt * k2v;
  const k3v = acc(x + 0.5 * dt * k2x, v + 0.5 * dt * k2v);
  const k4x = v + dt * k3v;
  const k4v = acc(x + dt * k3x, v + dt * k3v);
  return {
    x: x + (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x),
    v: v + (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v),
  };
}

/** Semi-implicit (symplectic) Euler step: velocity first, then position. */
export function stepSpringSemiImplicit(p: SpringParams, state: SpringState, target: number, dt: number): SpringState {
  assertParams(p);
  const a = (-p.damping * state.v - p.stiffness * (state.x - target)) / p.mass;
  const v = state.v + a * dt;
  return { x: state.x + v * dt, v };
}

/** Sample the analytic trajectory at a fixed rate. */
export function sampleTrajectory(
  p: SpringParams,
  initial: SpringState,
  target: number,
  duration: number,
  hz: number,
): SpringSample[] {
  if (!(duration >= 0) || !(hz > 0)) throw new RangeError("duration must be >= 0 and hz > 0");
  const n = Math.max(1, Math.round(duration * hz));
  const out: SpringSample[] = [];
  for (let i = 0; i <= n; i++) out.push(evaluateSpring(p, initial, target, (duration * i) / n));
  return out;
}
