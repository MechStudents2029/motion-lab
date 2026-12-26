import { computeSettlingTime, derive, evaluateSpring, physicalToPerceptual, type SpringParams } from "./spring";

export interface LinearEasingResult {
  /** Valid CSS easing function, e.g. `linear(0, 0.62 30%, 1)`. */
  css: string;
  durationMs: number;
  stopCount: number;
  /** Maximum absolute deviation of the piecewise-linear curve from the sampled spring progress. */
  maxError: number;
  /** Normalized stops: [progress, timeFraction]. */
  stops: Array<[number, number]>;
}

export interface LinearOptions {
  /** Douglas–Peucker tolerance in normalized progress units. Default 0.002. */
  tolerance?: number;
  /** Sampling rate used to trace the spring curve. Default 240 Hz. */
  sampleHz?: number;
  /** Duration override in seconds. Default: settling time of a unit step. */
  duration?: number;
  /** Decimal places in the output. Default 4. */
  precision?: number;
}

type Pt = { t: number; p: number };

/** Perpendicular distance from point q to the segment a-b, in progress units (time scaled to [0,1]). */
function perpDistance(q: Pt, a: Pt, b: Pt): number {
  const dx = b.t - a.t;
  const dy = b.p - a.p;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(q.t - a.t, q.p - a.p);
  return Math.abs(dy * (q.t - a.t) - dx * (q.p - a.p)) / len;
}

/** Douglas–Peucker simplification that keeps endpoints; returns kept indices in order. */
export function douglasPeucker(points: Pt[], tolerance: number): number[] {
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    const a = points[start]!;
    const b = points[end]!;
    for (let i = start + 1; i < end; i++) {
      const d = perpDistance(points[i]!, a, b);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1 && maxD > tolerance) {
      keep[idx] = 1;
      stack.push([start, idx], [idx, end]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < keep.length; i++) if (keep[i]) out.push(i);
  return out;
}

function fmt(n: number, precision: number): string {
  const r = Number(n.toFixed(precision));
  return Object.is(r, -0) ? "0" : String(r);
}

/**
 * Normalized step response of the spring: progress 0 at t=0, approaching 1.
 * progress(t) = 1 - y(t) / y(0) for a release from rest.
 */
export function springProgressCurve(p: SpringParams, duration: number, hz: number): Pt[] {
  const n = Math.max(2, Math.ceil(duration * hz));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (duration * i) / n;
    const s = evaluateSpring(p, { x: 0, v: 0 }, 1, t);
    pts.push({ t: i / n, p: s.x });
  }
  return pts;
}

/** Unit-step settling duration in seconds. */
export function unitSettlingDuration(p: SpringParams): number {
  const s = computeSettlingTime(p, { x: 0, v: 0 }, 1, { tolerance: 1e-3 });
  return Number.isFinite(s) && s > 0 ? s : 1;
}

/**
 * Reduce a dense curve to the stops a piecewise-linear export needs. Returns the kept
 * indices and the measured maximum vertical deviation over every dense sample.
 *
 * `emitted` is the curve as it will be written out (rounded); interpolation runs through
 * those values, so the reported error includes rounding.
 */
function reduceCurve(pts: Pt[], tolerance: number, emitted: Pt[] = pts): { idx: number[]; maxError: number } {
  const idx = douglasPeucker(pts, tolerance);
  const devAt = (i: number, ia: number, ib: number): number => {
    const a = emitted[ia]!;
    const b = emitted[ib]!;
    const u = b.t === a.t ? 0 : (pts[i]!.t - a.t) / (b.t - a.t);
    return Math.abs(a.p + (b.p - a.p) * u - pts[i]!.p);
  };

  // Douglas–Peucker bounds perpendicular distance, not vertical deviation in progress.
  // Refine adaptively: while any segment's worst vertical deviation exceeds the
  // tolerance, insert that sample as a new stop.
  for (let guard = 0; guard < pts.length; guard++) {
    let worst = tolerance;
    let worstIdx = -1;
    let insertAt = -1;
    for (let s = 0; s < idx.length - 1; s++) {
      for (let i = idx[s]! + 1; i < idx[s + 1]!; i++) {
        const d = devAt(i, idx[s]!, idx[s + 1]!);
        if (d > worst) {
          worst = d;
          worstIdx = i;
          insertAt = s + 1;
        }
      }
    }
    if (worstIdx === -1) break;
    idx.splice(insertAt, 0, worstIdx);
  }

  let maxError = 0;
  for (let s = 0; s < idx.length - 1; s++) {
    for (let i = idx[s]!; i <= idx[s + 1]!; i++) maxError = Math.max(maxError, devAt(i, idx[s]!, idx[s + 1]!));
  }
  return { idx, maxError };
}

export function generateLinearEasing(p: SpringParams, opts: LinearOptions = {}): LinearEasingResult {
  derive(p);
  const tolerance = opts.tolerance ?? 0.002;
  const hz = opts.sampleHz ?? 240;
  const duration = opts.duration ?? unitSettlingDuration(p);
  const precision = opts.precision ?? 4;
  const pts = springProgressCurve(p, duration, hz);
  const { idx, maxError } = reduceCurve(pts, tolerance);

  const stops: Array<[number, number]> = idx.map((i) => [pts[i]!.p, pts[i]!.t]);
  const parts = stops.map(([prog, tf], i) => {
    if (i === 0) return fmt(prog, precision);
    if (i === stops.length - 1) return fmt(prog, precision);
    return `${fmt(prog, precision)} ${fmt(tf * 100, 2)}%`;
  });
  return {
    css: `linear(${parts.join(", ")})`,
    durationMs: Math.round(duration * 1000),
    stopCount: stops.length,
    maxError,
    stops,
  };
}

export interface KeyframeExport {
  offsets: number[];
  values: number[];
  durationMs: number;
}

export function generateKeyframes(p: SpringParams, samples = 60): KeyframeExport {
  const duration = unitSettlingDuration(p);
  const curve = springProgressCurve(p, duration, samples / duration);
  return {
    offsets: curve.map((c) => Number(c.t.toFixed(5))),
    values: curve.map((c) => Number(c.p.toFixed(5))),
    durationMs: Math.round(duration * 1000),
  };
}

/** WAAPI snippet: animate a CSS property from `from` to `to` along the spring curve. */
export function generateWAAPISnippet(p: SpringParams, property = "transform", from = "translateX(0px)", to = "translateX(240px)"): string {
  const easing = generateLinearEasing(p);
  return [
    `element.animate(`,
    `  [`,
    `    { ${property}: ${JSON.stringify(from)} },`,
    `    { ${property}: ${JSON.stringify(to)} },`,
    `  ],`,
    `  {`,
    `    duration: ${easing.durationMs},`,
    `    easing: ${JSON.stringify(easing.css)},`,
    `    fill: "forwards",`,
    `  },`,
    `);`,
  ].join("\n");
}

/** Spring config snippet with physical and perceptual parameters. */
export function generateConfigSnippet(p: SpringParams, name = "spring"): string {
  const q = physicalToPerceptual(p);
  const d = derive(p);
  const r = (n: number) => Number(n.toFixed(4));
  return [
    `// regime: ${d.regime}, ω0 = ${r(d.omega0)} rad/s`,
    `const ${name} = {`,
    `  stiffness: ${r(p.stiffness)},`,
    `  damping: ${r(p.damping)},`,
    `  mass: ${r(p.mass)},`,
    `  // perceptual`,
    `  response: ${r(q.response)},`,
    `  dampingFraction: ${r(q.dampingFraction)},`,
    `};`,
  ].join("\n");
}

/** CSS transition snippet using the generated linear() easing. */
export function generateCSSSnippet(p: SpringParams, property = "transform"): string {
  const e = generateLinearEasing(p);
  return `transition: ${property} ${e.durationMs}ms ${e.css};`;
}

/* ---------------------------------------------------------------------------
 * Day 4: CSS @keyframes, SwiftUI, Jetpack Compose and Motion
 * ------------------------------------------------------------------------ */

/** What a @keyframes export animates. */
export type KeyframeTarget = "translateX" | "scale" | `--${string}`;

export interface CssKeyframesOptions {
  /** @keyframes identifier. Default `spring`. */
  name?: string;
  /** Animated value: a transform function or a custom property. Default `translateX`. */
  target?: KeyframeTarget;
  /** Start value: px for translateX, unitless otherwise. Default 0. */
  from?: number;
  /** End value. Default 240 for translateX, 1 otherwise. */
  to?: number;
  /** Maximum deviation from the spring, as a fraction of the travelled distance. Default 0.002. */
  tolerance?: number;
  /** Sampling rate used to trace the spring curve. Default 480 Hz. */
  sampleHz?: number;
  /** Duration override in seconds. Default: settling time of a unit step. */
  duration?: number;
}

export interface CssKeyframesStop {
  /** Keyframe selector percentage, 0 to 100. */
  percent: number;
  /** Emitted value, in the target's units. */
  value: number;
}

export interface CssKeyframesResult {
  css: string;
  stops: CssKeyframesStop[];
  durationMs: number;
  /** Maximum deviation of the emitted (rounded) keyframes from the spring, as a fraction of the distance. */
  maxError: number;
}

const CSS_IDENT = /^-?[A-Za-z_][\w-]*$/;
const CSS_CUSTOM_PROPERTY = /^--[\w-]+$/;
const CSS_KEYWORDS = /^(none|initial|inherit|unset|revert|revert-layer|default|auto)$/i;
/** Percentages carry three decimals, so more dense samples than this could round to the same stop. */
const MAX_KEYFRAME_SAMPLES = 50_000;

/**
 * CSS `@keyframes` for the spring's step response, for browsers or tools without `linear()`.
 *
 * The closed-form curve is sampled, then reduced to the fewest stops the tolerance allows.
 * The animation runs with `linear` timing: CSS applies the timing function between each pair
 * of keyframes, so any other easing would distort the curve.
 */
export function exportCssKeyframes(p: SpringParams, opts: CssKeyframesOptions = {}): CssKeyframesResult {
  derive(p);
  const name = opts.name ?? "spring";
  const target = opts.target ?? "translateX";
  const from = opts.from ?? 0;
  const to = opts.to ?? (target === "translateX" ? 240 : 1);
  const tolerance = opts.tolerance ?? 0.002;
  const hz = opts.sampleHz ?? 480;
  if (!CSS_IDENT.test(name) || CSS_KEYWORDS.test(name)) throw new RangeError("name must be a valid @keyframes identifier");
  if (target !== "translateX" && target !== "scale" && !CSS_CUSTOM_PROPERTY.test(target)) {
    throw new RangeError("target must be translateX, scale or a custom property");
  }
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) throw new RangeError("from and to must be finite and different");
  if (!Number.isFinite(tolerance) || tolerance < 0.0005) throw new RangeError("tolerance must be at least 0.0005");
  if (!Number.isFinite(hz) || hz <= 0) throw new RangeError("sampleHz must be > 0");
  if (opts.duration !== undefined && (!Number.isFinite(opts.duration) || opts.duration <= 0)) throw new RangeError("duration must be > 0");

  // Settle within half the tolerance (0.1% by default), so landing on the target stays inside it.
  const settle = computeSettlingTime(p, { x: 0, v: 0 }, 1, { tolerance: Math.min(1e-3, tolerance / 2) });
  const duration = opts.duration ?? (Number.isFinite(settle) ? settle : 1);
  const pts = springProgressCurve(p, duration, Math.min(hz, MAX_KEYFRAME_SAMPLES / duration));

  // Four significant decimals of the distance, whatever its scale.
  const distance = to - from;
  const digits = Math.min(12, Math.max(0, 4 - Math.floor(Math.log10(Math.abs(distance)))));
  const values = pts.map((pt) => Number((from + distance * pt.p).toFixed(digits)));
  // A settled spring ends exactly on its target instead of just short of it.
  if (duration >= settle) values[values.length - 1] = to;
  const emitted = pts.map((pt, i) => ({ t: Number((pt.t * 100).toFixed(3)) / 100, p: (values[i]! - from) / distance }));

  const { idx, maxError } = reduceCurve(pts, tolerance, emitted);
  const stops = idx.map((i) => ({ percent: Number((pts[i]!.t * 100).toFixed(3)), value: values[i]! }));
  const durationMs = Math.round(duration * 1000);

  const declare = (value: number): string => {
    const v = fmt(value, digits);
    if (target === "translateX") return `transform: translateX(${v}px)`;
    if (target === "scale") return `transform: scale(${v})`;
    return `${target}: ${v}`;
  };
  const css = [
    // Unregistered custom properties jump between keyframes; registering the type lets them interpolate.
    ...(target.startsWith("--")
      ? [`@property ${target} {`, `  syntax: "<number>";`, `  inherits: true;`, `  initial-value: ${fmt(from, digits)};`, `}`, ``]
      : []),
    `@keyframes ${name} {`,
    ...stops.map((s) => `  ${s.percent}% { ${declare(s.value)}; }`),
    `}`,
    ``,
    `.${name} {`,
    `  animation: ${name} ${durationMs}ms linear both;`,
    `}`,
  ].join("\n");
  return { css, stops, durationMs, maxError };
}

export interface NativeExportOptions {
  /** Initial velocity in distances per second (1 = the whole distance in one second). Default 0. */
  initialVelocity?: number;
}

function velocityOf(opts: NativeExportOptions): number {
  const v = opts.initialVelocity ?? 0;
  if (!Number.isFinite(v)) throw new RangeError("initialVelocity must be finite");
  return v;
}

/** Decimal literal with six significant digits, never in exponent form (invalid or unidiomatic in snippets). */
function lit(n: number): string {
  if (n === 0) return "0";
  const digits = Math.min(20, Math.max(0, 5 - Math.floor(Math.log10(Math.abs(n)))));
  const s = n.toFixed(digits);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

/**
 * SwiftUI's `bounce` for a damping ratio. Apple defines ζ = 1 − bounce for bounce ≥ 0 and
 * ζ = 1 / (1 + bounce) for bounce < 0, so the inverse is 1 − ζ up to critical damping and
 * 1/ζ − 1 beyond it. The result is always in (−1, 1].
 */
export function dampingRatioToBounce(zeta: number): number {
  if (!Number.isFinite(zeta) || zeta < 0) throw new RangeError("damping ratio must be >= 0");
  return zeta <= 1 ? 1 - zeta : 1 / zeta - 1;
}

export interface SwiftUIExport {
  code: string;
  /** Perceptual duration in seconds, 2π / ω0. Not the settling time. */
  duration: number;
  /** Perceptual bounce: 1 undamped, 0 critically damped, negative when overdamped. */
  bounce: number;
}

/** SwiftUI animations: the perceptual iOS 17+ spring and the physical interpolating spring. */
export function exportSwiftUI(p: SpringParams, opts: NativeExportOptions = {}): SwiftUIExport {
  const d = derive(p);
  const velocity = velocityOf(opts);
  const duration = (2 * Math.PI) / d.omega0;
  const bounce = dampingRatioToBounce(d.regime === "critically-damped" ? 1 : d.zeta);
  const code = [
    `import SwiftUI`,
    ``,
    `// Perceptual spring (iOS 17+, macOS 14+).`,
    `// duration = 2π / ω0; bounce = ${d.zeta > 1 && bounce !== 0 ? "1/ζ − 1 (overdamped)" : "1 − ζ"}, with ζ = ${lit(d.zeta)}`,
    `let perceptual = Animation.spring(duration: ${lit(duration)}, bounce: ${lit(bounce)})`,
    ``,
    `// Physical spring (iOS 13+): the same equation of motion, parameters unchanged.`,
    `// initialVelocity is in distances per second.`,
    `let physical = Animation.interpolatingSpring(`,
    `    mass: ${lit(p.mass)},`,
    `    stiffness: ${lit(p.stiffness)},`,
    `    damping: ${lit(p.damping)},`,
    `    initialVelocity: ${lit(velocity)}`,
    `)`,
  ].join("\n");
  return { code, duration, bounce };
}

export interface ComposeExport {
  code: string;
  dampingRatio: number;
  /** Stiffness for Compose's unit mass, k / m. */
  stiffness: number;
}

/**
 * Jetpack Compose `spring()`. Compose fixes m = 1, so stiffness becomes k / m; ω0 = sqrt(k / m)
 * and ζ are then unchanged, and so is the motion.
 */
export function exportCompose(p: SpringParams): ComposeExport {
  const d = derive(p);
  const dampingRatio = d.zeta;
  const stiffness = p.stiffness / p.mass;
  const code = [
    `import androidx.compose.animation.core.spring`,
    ``,
    ...(p.mass === 1
      ? [`// Compose assumes m = 1, so stiffness is k unchanged.`]
      : [`// Compose assumes m = 1, so stiffness is k / m = ${lit(p.stiffness)} / ${lit(p.mass)}. ζ is unchanged.`]),
    `val motionSpec = spring<Float>(`,
    `    dampingRatio = ${lit(dampingRatio)}f,`,
    `    stiffness = ${lit(stiffness)}f,`,
    `)`,
  ].join("\n");
  return { code, dampingRatio, stiffness };
}

export interface MotionTransition {
  type: "spring";
  stiffness: number;
  damping: number;
  mass: number;
  /** Initial velocity in the animated value's units per second. */
  velocity: number;
}

export interface MotionExport {
  code: string;
  transition: MotionTransition;
}

/**
 * Motion (formerly Framer Motion) spring transition. Motion integrates the same equation, so the
 * parameters pass through. Its velocity is absolute, so it is scaled by the travelled distance.
 */
export function exportMotionJs(p: SpringParams, opts: NativeExportOptions & { distance?: number } = {}): MotionExport {
  derive(p);
  const distance = opts.distance ?? 240;
  if (!Number.isFinite(distance)) throw new RangeError("distance must be finite");
  const velocity = velocityOf(opts) * distance;
  const transition: MotionTransition = { type: "spring", stiffness: p.stiffness, damping: p.damping, mass: p.mass, velocity };
  const code = [
    `import { motion } from "motion/react";`,
    ``,
    `const transition = {`,
    `  type: "spring",`,
    `  stiffness: ${lit(p.stiffness)},`,
    `  damping: ${lit(p.damping)},`,
    `  mass: ${lit(p.mass)},`,
    `  velocity: ${lit(velocity)}, // px/s`,
    `};`,
    ``,
    `<motion.div animate={{ x: ${lit(distance)} }} transition={transition} />`,
  ].join("\n");
  return { code, transition };
}

/** Export formats in the order the studio lists them. */
export const EXPORT_FORMATS = [
  { id: "linear", label: "CSS linear()" },
  { id: "keyframes", label: "CSS @keyframes" },
  { id: "waapi", label: "WAAPI" },
  { id: "swiftui", label: "SwiftUI" },
  { id: "compose", label: "Compose" },
  { id: "motion", label: "Motion" },
] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number]["id"];

export interface ExportSnippet {
  code: string;
  /** Short facts for the metadata badge. */
  meta: string[];
}

/** Snippet and metadata for one format. CSS and WAAPI start from rest; Compose takes velocity in `animateTo`. */
export function buildExport(format: ExportFormat, p: SpringParams, opts: NativeExportOptions = {}): ExportSnippet {
  const d = derive(p);
  const ratio = `ζ ${d.zeta.toFixed(3)}`;
  const omega = `ω0 ${d.omega0.toFixed(2)} rad/s`;
  const sampled = (stops: number, durationMs: number, maxError: number) => [
    `${stops} stops`,
    `${durationMs} ms`,
    `max error ${(maxError * 100).toFixed(2)}%`,
  ];
  switch (format) {
    case "linear": {
      const e = generateLinearEasing(p);
      return { code: `transition: transform ${e.durationMs}ms ${e.css};`, meta: sampled(e.stopCount, e.durationMs, e.maxError) };
    }
    case "keyframes": {
      const e = exportCssKeyframes(p);
      return { code: e.css, meta: sampled(e.stops.length, e.durationMs, e.maxError) };
    }
    case "waapi": {
      const e = generateLinearEasing(p);
      return { code: generateWAAPISnippet(p), meta: sampled(e.stopCount, e.durationMs, e.maxError) };
    }
    case "swiftui": {
      const e = exportSwiftUI(p, opts);
      return { code: e.code, meta: [ratio, omega, `duration ${e.duration.toFixed(3)} s`, `bounce ${fmt(e.bounce, 3)}`] };
    }
    case "compose": {
      const e = exportCompose(p);
      return { code: e.code, meta: [ratio, omega, `k/m ${fmt(e.stiffness, 2)}`] };
    }
    case "motion":
      return { code: exportMotionJs(p, opts).code, meta: [ratio, omega, "same k, c, m"] };
  }
}
