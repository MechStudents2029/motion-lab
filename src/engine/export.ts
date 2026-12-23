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

export function generateLinearEasing(p: SpringParams, opts: LinearOptions = {}): LinearEasingResult {
  derive(p);
  const tolerance = opts.tolerance ?? 0.002;
  const hz = opts.sampleHz ?? 240;
  const duration = opts.duration ?? unitSettlingDuration(p);
  const precision = opts.precision ?? 4;
  const pts = springProgressCurve(p, duration, hz);
  const idx = douglasPeucker(pts, tolerance);

  // Douglas–Peucker bounds perpendicular distance, not vertical deviation in progress.
  // Refine adaptively: while any segment's worst vertical deviation exceeds the
  // tolerance, insert that sample as a new stop.
  const devAt = (i: number, ia: number, ib: number): number => {
    const a = pts[ia]!;
    const b = pts[ib]!;
    const u = b.t === a.t ? 0 : (pts[i]!.t - a.t) / (b.t - a.t);
    return Math.abs(a.p + (b.p - a.p) * u - pts[i]!.p);
  };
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

  // Max deviation: compare every dense sample to the linear interpolation between kept stops (in time).
  let maxError = 0;
  let seg = 0;
  for (let i = 0; i < pts.length; i++) {
    while (seg < idx.length - 2 && pts[i]!.t > pts[idx[seg + 1]!]!.t) seg++;
    const a = pts[idx[seg]!]!;
    const b = pts[idx[seg + 1]!]!;
    const u = b.t === a.t ? 0 : (pts[i]!.t - a.t) / (b.t - a.t);
    const approx = a.p + (b.p - a.p) * u;
    maxError = Math.max(maxError, Math.abs(approx - pts[i]!.p));
  }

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
