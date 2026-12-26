/**
 * motion-lab benchmark suite. Prints measured numbers from this machine.
 * Run: npm run bench
 */
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { cpus, platform, release } from "node:os";
import { join } from "node:path";
import { derive, evaluateSpring, stepSpringRK4, stepSpringSemiImplicit, type SpringParams } from "../src/engine/spring";
import { exportCompose, exportCssKeyframes, exportMotionJs, exportSwiftUI, generateLinearEasing } from "../src/engine/export";
import { PRESETS } from "../src/engine/presets";
import { Spring2D, VelocityTracker, projectDecay2D, rubberBand, selectSnapTarget } from "../src/engine/gesture";
import { createFlip, evaluateFlip, retargetFlip } from "../src/engine/flip";
import { BEZIER_PRESETS, compareCurves, evaluateCubicBezier, evaluateCubicBezierDerivative, fitCubicBezierToSpring, formatCubicBezier } from "../src/engine/compare";
import { advanceSpringChain, createSpringChain, createStaggerPlan, evaluateStaggerSequence, stepSpringChain } from "../src/engine/choreography";
import { decodeStudioState, defaultStudioState, encodeStudioState } from "../src/engine/urlState";

const out: string[] = [];
const log = (s = "") => {
  out.push(s);
  console.log(s);
};

log(`# motion-lab benchmarks`);
log();
log(`Runtime: Node ${process.version}, ${platform()} ${release()}, CPU: ${cpus()[0]?.model ?? "unknown"} (${cpus().length} logical cores)`);
log();

// 1. Analytic evaluation throughput
log("## Analytic evaluation throughput");
log();
log("| regime | stiffness | damping | mass | ζ | ops/sec | ns/eval |");
log("|---|---|---|---|---|---|---|");
const cases: Array<[string, SpringParams]> = [
  ["underdamped", { stiffness: 200, damping: 8, mass: 1 }],
  ["critically damped", { stiffness: 100, damping: 20, mass: 1 }],
  ["overdamped", { stiffness: 100, damping: 40, mass: 1 }],
];
let sink = 0;
for (const [name, p] of cases) {
  const init = { x: 0, v: 0 };
  for (let i = 0; i < 200_000; i++) sink += evaluateSpring(p, init, 1, (i % 1000) / 500).x; // warmup
  const N = 3_000_000;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < N; i++) sink += evaluateSpring(p, init, 1, (i % 1000) / 500).x;
  const t1 = process.hrtime.bigint();
  const ns = Number(t1 - t0);
  const ops = N / (ns / 1e9);
  log(`| ${name} | ${p.stiffness} | ${p.damping} | ${p.mass} | ${derive(p).zeta.toFixed(3)} | ${Math.round(ops).toLocaleString("en-US")} | ${(ns / N).toFixed(1)} |`);
}

// 2. Stepper error
log();
log("## RK4 vs semi-implicit Euler: max absolute position error vs analytic");
log();
log("Unit step (x0 = 0, v0 = 0, target = 1), simulated for 2 s, error sampled after every step.");
log();
log("| regime | rate | RK4 max error | semi-implicit Euler max error |");
log("|---|---|---|---|");
function maxErr(step: typeof stepSpringRK4, p: SpringParams, hz: number, duration = 2) {
  let s = { x: 0, v: 0 };
  let m = 0;
  const n = Math.round(duration * hz);
  for (let i = 1; i <= n; i++) {
    s = step(p, s, 1, 1 / hz);
    m = Math.max(m, Math.abs(s.x - evaluateSpring(p, { x: 0, v: 0 }, 1, i / hz).x));
  }
  return m;
}
for (const [name, p] of cases) {
  for (const hz of [60, 120, 240]) {
    log(`| ${name} | ${hz} Hz | ${maxErr(stepSpringRK4, p, hz).toExponential(3)} | ${maxErr(stepSpringSemiImplicit, p, hz).toExponential(3)} |`);
  }
}

// 3. linear() generator
log();
log("## CSS linear() generator across presets (tolerance 0.002, 240 Hz sampling)");
log();
log("| preset | ζ | regime | duration (ms) | stops | max deviation |");
log("|---|---|---|---|---|---|");
for (const pr of PRESETS) {
  const e = generateLinearEasing(pr.params);
  const d = derive(pr.params);
  log(`| ${pr.name} | ${d.zeta.toFixed(3)} | ${d.regime} | ${e.durationMs} | ${e.stopCount} | ${e.maxError.toExponential(3)} |`);
}

// 5. Day 2: 2D springs, velocity tracking, decay / snap, FLIP
log();
log("## Day 2: gesture and FLIP throughput");
log();
log("| operation | ops/sec | ns/op |");
log("|---|---|---|");
function measure(name: string, warmup: number, n: number, fn: (i: number) => number) {
  for (let i = 0; i < warmup; i++) sink += fn(i);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) sink += fn(i);
  const ns = Number(process.hrtime.bigint() - t0);
  const ops = n / (ns / 1e9);
  log(`| ${name} | ${Math.round(ops).toLocaleString("en-US")} | ${(ns / n).toFixed(1)} |`);
}
const spring2d = new Spring2D({ stiffness: 200, damping: 8, mass: 1 }, { x: 300, y: -120 }, { x: 0, y: 0, vx: 900, vy: -400 });
measure("Spring2D.evaluate (underdamped, 2 axes)", 200_000, 2_000_000, (i) => spring2d.evaluate((i % 1000) / 500).x);
const spring2dC = new Spring2D({ stiffness: 100, damping: 20, mass: 1 }, { x: 300, y: -120 }, { x: 0, y: 0, vx: 900, vy: -400 });
measure("Spring2D.evaluate (critically damped, 2 axes)", 200_000, 2_000_000, (i) => spring2dC.evaluate((i % 1000) / 500).y);

// VelocityTracker: a stream of 120 Hz pointer samples; each op = one add + one velocity query.
const tracker = new VelocityTracker();
measure("VelocityTracker add + velocity (120 Hz stream)", 50_000, 1_000_000, (i) => {
  const t = i * (1000 / 120);
  tracker.add(t * 0.9 + Math.sin(i) * 0.3, t * -0.4, t);
  const v = tracker.velocity(t);
  return v.x + v.y;
});
measure("projectDecay2D", 200_000, 3_000_000, (i) => projectDecay2D({ x: i % 100, y: 3 }, { x: 800, y: -200 }, 4.2).x);
measure("rubberBand", 200_000, 3_000_000, (i) => rubberBand((i % 500) - 250, 56));
const snapTargets = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 0, y: 300 }, { x: 400, y: 300 }, { x: 200, y: 150 }];
measure("selectSnapTarget (5 targets)", 200_000, 3_000_000, (i) => selectSnapTarget({ x: 200, y: 150 }, { x: (i % 2000) - 1000, y: 600 }, snapTargets, 4.2).index);

// FLIP: one frame = evaluateFlip for 4 cards (rect, velocity, transform string, radius compensation).
const flipParams = { stiffness: 260, damping: 30, mass: 1 };
const flips = [0, 1, 2, 3].map((k) =>
  createFlip({ x: 12 + k * 50, y: 12, width: 300, height: 200 }, { x: 12, y: 12 + k * 100, width: 640, height: 90 }, flipParams, { radius: 10 }),
);
measure("FLIP frame (evaluateFlip x 4 cards)", 50_000, 500_000, (i) => {
  const t = (i % 600) / 240;
  let acc = 0;
  for (const f of flips) acc += evaluateFlip(f, t).rect.x;
  return acc;
});
measure("evaluateFlip (1 card, incl. transform string)", 50_000, 1_000_000, (i) => evaluateFlip(flips[0]!, (i % 600) / 240).invert.sx);
measure("retargetFlip (mid-flight interruption, 1 card)", 50_000, 1_000_000, (i) => {
  const r = retargetFlip(flips[i % 4]!, 0.15, { x: i % 300, y: 40, width: 200, height: 120 });
  return r.from.x;
});

// 6. Day 3: cubic-bezier fit, choreography, URL codec
log();
log("## Day 3: best-fit cubic-bezier per preset");
log();
log("One cubic-bezier fitted over each spring's settling duration. Errors are fractions of the travelled distance; fit time is the median of 15 runs.");
log();
log("| preset | ζ | best-fit curve | RMSE | L∞ | fit time (ms) |");
log("|---|---|---|---|---|---|");
for (const pr of PRESETS) {
  const times: number[] = [];
  let fit = fitCubicBezierToSpring(pr.params);
  for (let i = 0; i < 15; i++) {
    const t0 = process.hrtime.bigint();
    fit = fitCubicBezierToSpring(pr.params);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  log(`| ${pr.name} | ${derive(pr.params).zeta.toFixed(3)} | \`${formatCubicBezier(fit.bezier)}\` | ${fit.rmse.toFixed(4)} | ${fit.maxAbsDiff.toFixed(4)} | ${times[7]!.toFixed(2)} |`);
}

log();
log("## Day 3: comparison, choreography and URL state throughput");
log();
log("| operation | ops/sec | ns/op |");
log("|---|---|---|");
const curves = BEZIER_PRESETS.map((p) => p.bezier);
measure("evaluateCubicBezier (7 presets)", 200_000, 3_000_000, (i) => {
  const b = curves[i % curves.length]!;
  return evaluateCubicBezier(b.x1, b.y1, b.x2, b.y2, (i % 1000) / 1000);
});
measure("evaluateCubicBezierDerivative (7 presets)", 200_000, 3_000_000, (i) => {
  const b = curves[i % curves.length]!;
  return evaluateCubicBezierDerivative(b.x1, b.y1, b.x2, b.y2, ((i % 998) + 1) / 1000);
});
measure("compareCurves (spring vs bezier, 361 samples)", 200, 2_000, (i) => compareCurves(PRESETS[i % PRESETS.length]!.params, { kind: "bezier", bezier: curves[i % curves.length]! }).rmse);
const plan = createStaggerPlan({ count: 12, staggerMs: 60, direction: "center-out", params: flipParams });
measure("staggered frame (12 items)", 50_000, 500_000, (i) => evaluateStaggerSequence(plan, (i % 600) / 400).energy);
let chain = createSpringChain(12);
measure("coupled chain RK4 step (12 items)", 50_000, 500_000, (i) => {
  chain = stepSpringChain(flipParams, chain, Math.floor(i / 1000) % 2, 1 / 480);
  return chain.x[11]!;
});
measure("coupled chain 60 fps frame (12 items, 8 RK4 sub-steps)", 10_000, 100_000, (i) => {
  chain = advanceSpringChain(flipParams, chain, Math.floor(i / 120) % 2, 1 / 60);
  return chain.x[11]!;
});
const shared = defaultStudioState();
measure("URL state round trip (encode + decode)", 20_000, 200_000, (i) => {
  shared.stiffness = 100 + (i % 1000);
  return decodeStudioState(encodeStudioState(shared)).stiffness;
});

// 7. Day 4: multi-platform export
log();
log("## Day 4: CSS @keyframes across presets (tolerance 0.002, 480 Hz sampling)");
log();
log("Deviation is measured on the emitted, rounded keyframes. Generation time is the median of 101 runs.");
log();
log("| preset | ζ | duration (ms) | stops | max deviation | CSS size (bytes) | generation (ms) |");
log("|---|---|---|---|---|---|---|");
for (const pr of PRESETS) {
  const times: number[] = [];
  let e = exportCssKeyframes(pr.params);
  for (let i = 0; i < 20; i++) e = exportCssKeyframes(pr.params); // warmup
  for (let i = 0; i < 101; i++) {
    const t0 = process.hrtime.bigint();
    e = exportCssKeyframes(pr.params);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  log(`| ${pr.name} | ${derive(pr.params).zeta.toFixed(3)} | ${e.durationMs} | ${e.stops.length} | ${e.maxError.toExponential(3)} | ${Buffer.byteLength(e.css)} | ${times[50]!.toFixed(3)} |`);
}

log();
log("## Day 4: export throughput (cycling through all 8 presets)");
log();
log("| operation | ops/sec | ns/op |");
log("|---|---|---|");
measure("exportCssKeyframes", 200, 2_000, (i) => exportCssKeyframes(PRESETS[i % PRESETS.length]!.params).stops.length);
measure("exportSwiftUI", 20_000, 200_000, (i) => exportSwiftUI(PRESETS[i % PRESETS.length]!.params).code.length);
measure("exportCompose", 20_000, 200_000, (i) => exportCompose(PRESETS[i % PRESETS.length]!.params).code.length);
measure("exportMotionJs", 20_000, 200_000, (i) => exportMotionJs(PRESETS[i % PRESETS.length]!.params).code.length);

// 4. Bundle size
log();
log("## Production bundle (vite build)");
log();
execSync("npx vite build", { stdio: "ignore" });
const dir = join("dist", "assets");
log("| file | raw (bytes) | gzip (bytes) |");
log("|---|---|---|");
let rawJs = 0, gzJs = 0, rawCss = 0, gzCss = 0;
for (const f of readdirSync(dir).sort()) {
  const buf = readFileSync(join(dir, f));
  const gz = gzipSync(buf, { level: 9 }).length;
  log(`| ${f} | ${statSync(join(dir, f)).size} | ${gz} |`);
  if (f.endsWith(".js")) { rawJs += buf.length; gzJs += gz; }
  if (f.endsWith(".css")) { rawCss += buf.length; gzCss += gz; }
}
log();
log(`Total JS: ${rawJs} bytes raw, ${gzJs} bytes gzip. Total CSS: ${rawCss} bytes raw, ${gzCss} bytes gzip.`);
if (!Number.isFinite(sink)) console.error("sink", sink);
