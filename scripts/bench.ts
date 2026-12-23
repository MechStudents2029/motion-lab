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
import { generateLinearEasing } from "../src/engine/export";
import { PRESETS } from "../src/engine/presets";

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
