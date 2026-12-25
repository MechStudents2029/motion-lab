/**
 * Curve comparison engine: an exact CSS cubic-bezier evaluator, a deterministic
 * best-fit solver that approximates a spring with one cubic-bezier, and a
 * comparison of a spring against another spring or a cubic-bezier.
 *
 * Every curve is a unit step response (0 -> 1), so differences are fractions of
 * the travelled distance.
 */

import { computeOvershoot, computeSettlingTime, evaluateSpring, type SpringParams } from "./spring";

export interface CubicBezier {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface BezierPreset {
  id: string;
  name: string;
  bezier: CubicBezier;
}

/** The CSS keyword easings plus three common design-system curves. */
export const BEZIER_PRESETS: readonly BezierPreset[] = [
  { id: "ease", name: "ease", bezier: { x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 } },
  { id: "ease-in", name: "ease-in", bezier: { x1: 0.42, y1: 0, x2: 1, y2: 1 } },
  { id: "ease-out", name: "ease-out", bezier: { x1: 0, y1: 0, x2: 0.58, y2: 1 } },
  { id: "ease-in-out", name: "ease-in-out", bezier: { x1: 0.42, y1: 0, x2: 0.58, y2: 1 } },
  { id: "material-standard", name: "Material standard", bezier: { x1: 0.4, y1: 0, x2: 0.2, y2: 1 } },
  { id: "apple-default", name: "Apple default", bezier: { x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 } },
  { id: "back-out", name: "Back out", bezier: { x1: 0.34, y1: 1.56, x2: 0.64, y2: 1 } },
];

/** Horizon used when a spring never settles (undamped or slower than the solver's limit), in seconds. */
export const UNSETTLED_HORIZON = 3;

function assertBezier(x1: number, y1: number, x2: number, y2: number): void {
  if (!(x1 >= 0 && x1 <= 1) || !(x2 >= 0 && x2 <= 1)) throw new RangeError("cubic-bezier x1 and x2 must be within [0, 1]");
  if (!Number.isFinite(y1) || !Number.isFinite(y2)) throw new RangeError("cubic-bezier y1 and y2 must be finite");
}

/** One Bernstein coordinate with end points 0 and 1: 3(1-s)²s·p1 + 3(1-s)s²·p2 + s³. */
function bernstein(p1: number, p2: number, s: number): number {
  const u = 1 - s;
  return 3 * u * u * s * p1 + 3 * u * s * s * p2 + s * s * s;
}

/** d/ds of {@link bernstein}. */
function bernsteinSlope(p1: number, p2: number, s: number): number {
  const u = 1 - s;
  return 3 * u * u * p1 + 6 * u * s * (p2 - p1) + 3 * s * s * (1 - p2);
}

/**
 * Invert x(s) = x for the curve parameter s. With x1, x2 in [0, 1], x(s) is
 * monotone, so the root is always bracketed. Newton-Raphson runs inside that
 * bracket; a step that leaves it (or a vanishing slope) is replaced by bisection,
 * which guarantees convergence.
 */
export function solveBezierParameter(x1: number, x2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0;
  let hi = 1;
  let s = x;
  for (let i = 0; i < 64; i++) {
    const err = bernstein(x1, x2, s) - x;
    if (Math.abs(err) < 1e-14) return s;
    if (err > 0) hi = s;
    else lo = s;
    const slope = bernsteinSlope(x1, x2, s);
    const newton = s - err / slope;
    const next = newton > lo && newton < hi ? newton : 0.5 * (lo + hi);
    if (Math.abs(next - s) < 1e-15) return next;
    s = next;
  }
  // Newton can creep on near-flat curves; finish with pure bisection.
  while (hi - lo > 1e-15) {
    const mid = 0.5 * (lo + hi);
    if (mid <= lo || mid >= hi) break;
    if (bernstein(x1, x2, mid) > x) hi = mid;
    else lo = mid;
  }
  return 0.5 * (lo + hi);
}

/** CSS `cubic-bezier(x1, y1, x2, y2)` progress at normalized time t. Time is clamped to [0, 1]. */
export function evaluateCubicBezier(x1: number, y1: number, x2: number, y2: number, t: number): number {
  assertBezier(x1, y1, x2, y2);
  if (Number.isNaN(t)) throw new RangeError("t must be a number");
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return bernstein(y1, y2, solveBezierParameter(x1, x2, t));
}

/** Slope dy/dx at an end point, following the first control point that is distinct from it. */
function endSlope(ax: number, ay: number, bx: number, by: number): number {
  if (ax > 0) return ay / ax;
  if (ay !== 0) return Math.sign(ay) * Infinity;
  if (bx > 0) return by / bx;
  if (by !== 0) return Math.sign(by) * Infinity;
  return 1;
}

/**
 * Derivative dy/dt of the eased progress, by the chain rule (dy/ds)/(dx/ds).
 * Vertical tangents return a signed Infinity; end points use the one-sided limit.
 */
export function evaluateCubicBezierDerivative(x1: number, y1: number, x2: number, y2: number, t: number): number {
  assertBezier(x1, y1, x2, y2);
  if (Number.isNaN(t)) throw new RangeError("t must be a number");
  if (t <= 0) return endSlope(x1, y1, x2, y2);
  if (t >= 1) return endSlope(1 - x2, 1 - y2, 1 - x1, 1 - y1);
  const s = solveBezierParameter(x1, x2, t);
  const dx = bernsteinSlope(x1, x2, s);
  const dy = bernsteinSlope(y1, y2, s);
  if (dx < 1e-12) return dy === 0 ? 0 : Math.sign(dy) * Infinity;
  return dy / dx;
}

/** Peak excursion above 1, from the roots of y'(s) = 0. Zero when the curve never overshoots. */
export function computeBezierOvershoot(b: CubicBezier): number {
  assertBezier(b.x1, b.y1, b.x2, b.y2);
  const a = 1 + 3 * b.y1 - 3 * b.y2;
  const h = b.y2 - 2 * b.y1; // half of the linear coefficient
  const c = b.y1;
  const roots: number[] = [];
  if (Math.abs(a) < 1e-12) {
    if (h !== 0) roots.push(-c / (2 * h));
  } else {
    const disc = h * h - a * c;
    if (disc >= 0) roots.push((-h + Math.sqrt(disc)) / a, (-h - Math.sqrt(disc)) / a);
  }
  let peak = 0;
  for (const s of roots) if (s > 0 && s < 1) peak = Math.max(peak, bernstein(b.y1, b.y2, s) - 1);
  return peak;
}

export function formatCubicBezier(b: CubicBezier, digits = 3): string {
  const f = (n: number) => String(Number(n.toFixed(digits)));
  return `cubic-bezier(${f(b.x1)}, ${f(b.y1)}, ${f(b.x2)}, ${f(b.y2)})`;
}

const REST = { x: 0, v: 0 };

/** Settling duration of the unit step, or {@link UNSETTLED_HORIZON} for a spring that never settles. */
export function settlingHorizon(params: SpringParams): number {
  const s = computeSettlingTime(params, REST, 1);
  return Number.isFinite(s) && s > 0 ? s : UNSETTLED_HORIZON;
}

export interface BezierFit {
  bezier: CubicBezier;
  /** Duration the bezier is stretched over: the spring's settling duration, in seconds. */
  duration: number;
  rmse: number;
  maxAbsDiff: number;
  /** Objective evaluations used. */
  evaluations: number;
}

/**
 * Least-squares cubic-bezier for a spring's unit step response over its settling
 * duration.
 *
 * For fixed (x1, x2) the curve parameter s(t) is fixed and y is linear in
 * (y1, y2), so the best y1, y2 come from a 2x2 linear solve. That leaves a 2D
 * search over the unit square: a coarse grid, then a shrinking pattern search
 * from the best seeds. No randomness, so the result is deterministic.
 */
export function fitCubicBezierToSpring(params: SpringParams, options: { samples?: number } = {}): BezierFit {
  const n = Math.max(16, Math.round(options.samples ?? 120));
  const duration = settlingHorizon(params);
  const goal = Array.from({ length: n - 1 }, (_, i) => evaluateSpring(params, REST, 1, (duration * (i + 1)) / n).x);
  let evaluations = 0;

  const project = (x1: number, x2: number) => {
    evaluations++;
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0, rr = 0;
    for (let i = 0; i < goal.length; i++) {
      const s = solveBezierParameter(x1, x2, (i + 1) / n);
      const u = 1 - s;
      const p = 3 * u * u * s;
      const q = 3 * u * s * s;
      const r = goal[i]! - s * s * s;
      a11 += p * p;
      a12 += p * q;
      a22 += q * q;
      b1 += p * r;
      b2 += q * r;
      rr += r * r;
    }
    const det = a11 * a22 - a12 * a12;
    const y1 = (b1 * a22 - b2 * a12) / det;
    const y2 = (a11 * b2 - a12 * b1) / det;
    return { x1, x2, y1, y2, sse: Math.max(0, rr - y1 * b1 - y2 * b2) };
  };

  const GRID = 10;
  const seeds: ReturnType<typeof project>[] = [];
  for (let i = 0; i <= GRID; i++) for (let j = 0; j <= GRID; j++) seeds.push(project(i / GRID, j / GRID));
  seeds.sort((p, q) => p.sse - q.sse);

  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  let best = seeds[0]!;
  for (const seed of seeds.slice(0, 4)) {
    let cur = seed;
    let step = 0.5 / GRID;
    while (step > 1e-5) {
      let moved = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
        const next = project(clamp01(cur.x1 + dx * step), clamp01(cur.x2 + dy * step));
        if (next.sse < cur.sse) {
          cur = next;
          moved = true;
          break;
        }
      }
      if (!moved) step /= 2;
    }
    if (cur.sse < best.sse) best = cur;
  }

  const bezier: CubicBezier = { x1: best.x1, y1: best.y1, x2: best.x2, y2: best.y2 };
  const { rmse, maxAbsDiff } = compareCurves(params, { kind: "bezier", bezier, duration }, { horizon: duration });
  return { bezier, duration, rmse, maxAbsDiff, evaluations };
}

export type CompareTarget =
  | { kind: "spring"; params: SpringParams }
  /** Duration defaults to spring A's settling duration. */
  | { kind: "bezier"; bezier: CubicBezier; duration?: number };

export interface CompareOptions {
  /** Shared time horizon in seconds. Defaults to the longer of the two curves. */
  horizon?: number;
  /** Number of intervals on the shared grid (default 360). */
  samples?: number;
}

export interface CompareSample {
  t: number;
  a: number;
  b: number;
  /** a - b */
  diff: number;
}

export interface CurveComparison {
  horizon: number;
  samples: CompareSample[];
  /** L∞ norm of the difference. */
  maxAbsDiff: number;
  peakDiffTime: number;
  /** Signed difference at the peak. */
  peakDiff: number;
  rmse: number;
  overshootA: number;
  overshootB: number;
  /** Overshoot of A minus overshoot of B, as fractions of the travelled distance. */
  overshootDiff: number;
  settlingA: number;
  /** For a bezier this is its duration: a CSS transition moves until it ends. */
  settlingB: number;
  /** Settling time of A minus settling time of B, in seconds. */
  settlingTimeDiff: number;
}

/** Progress of either kind of curve at absolute time t (seconds). */
export function evaluateCompareTarget(target: CompareTarget, t: number, defaultDuration: number): number {
  if (target.kind === "spring") return evaluateSpring(target.params, REST, 1, Math.max(0, t)).x;
  const { x1, y1, x2, y2 } = target.bezier;
  return evaluateCubicBezier(x1, y1, x2, y2, t / (target.duration ?? defaultDuration));
}

export function compareCurves(springA: SpringParams, other: CompareTarget, options: CompareOptions = {}): CurveComparison {
  const settlingA = computeSettlingTime(springA, REST, 1);
  const horizonA = settlingHorizon(springA);
  if (other.kind === "bezier" && other.duration !== undefined && !(other.duration > 0 && Number.isFinite(other.duration))) {
    throw new RangeError("bezier duration must be a finite number > 0");
  }
  const horizonB = other.kind === "spring" ? settlingHorizon(other.params) : (other.duration ?? horizonA);
  const settlingB = other.kind === "spring" ? computeSettlingTime(other.params, REST, 1) : horizonB;
  const horizon = options.horizon ?? Math.max(horizonA, horizonB);
  if (!(horizon > 0 && Number.isFinite(horizon))) throw new RangeError("horizon must be a finite number > 0");
  const n = Math.max(2, Math.round(options.samples ?? 360));

  const at = (t: number): CompareSample => {
    const a = evaluateSpring(springA, REST, 1, t).x;
    const b = evaluateCompareTarget(other, t, horizonA);
    return { t, a, b, diff: a - b };
  };
  const samples = Array.from({ length: n + 1 }, (_, i) => at((horizon * i) / n));

  // RMSE by the trapezoid rule on diff².
  let sum = 0;
  let k = 0;
  samples.forEach((s, i) => {
    sum += s.diff * s.diff * (i === 0 || i === n ? 0.5 : 1);
    if (Math.abs(s.diff) > Math.abs(samples[k]!.diff)) k = i;
  });

  // Refine the sampled peak between its neighbours by ternary search.
  let peak = samples[k]!;
  let lo = samples[Math.max(0, k - 1)]!.t;
  let hi = samples[Math.min(n, k + 1)]!.t;
  for (let i = 0; i < 40; i++) {
    const p = at(lo + (hi - lo) / 3);
    const q = at(hi - (hi - lo) / 3);
    if (Math.abs(p.diff) < Math.abs(q.diff)) lo = p.t;
    else hi = q.t;
    for (const s of [p, q]) if (Math.abs(s.diff) > Math.abs(peak.diff)) peak = s;
  }

  const overshootA = computeOvershoot(springA, REST, 1).relative;
  const overshootB = other.kind === "spring" ? computeOvershoot(other.params, REST, 1).relative : computeBezierOvershoot(other.bezier);
  return {
    horizon,
    samples,
    maxAbsDiff: Math.abs(peak.diff),
    peakDiffTime: peak.t,
    peakDiff: peak.diff,
    rmse: Math.sqrt(sum / n),
    overshootA,
    overshootB,
    overshootDiff: overshootA - overshootB,
    settlingA,
    settlingB,
    settlingTimeDiff: settlingA === settlingB ? 0 : settlingA - settlingB,
  };
}
