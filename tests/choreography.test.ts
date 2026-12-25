import { describe, expect, it } from "vitest";
import {
  advanceSpringChain,
  createSpringChain,
  createStaggerPlan,
  evaluateSpringChainEnergy,
  evaluateStaggerSequence,
  forecastSpringChain,
  STAGGER_DIRECTIONS,
  stepSpringChain,
  type StaggerDirection,
} from "../src/engine/choreography";
import { PRESETS } from "../src/engine/presets";
import { computeSettlingTime, evaluateSpring, type SpringParams } from "../src/engine/spring";

const params: SpringParams = { stiffness: 260, damping: 30, mass: 1 };
const delaysMs = (count: number, direction: StaggerDirection) =>
  createStaggerPlan({ count, staggerMs: 50, direction, params }).delays.map((d) => Math.round(d * 1000));

describe("stagger delays", () => {
  it("orders each direction", () => {
    expect(delaysMs(5, "forward")).toEqual([0, 50, 100, 150, 200]);
    expect(delaysMs(5, "reverse")).toEqual([200, 150, 100, 50, 0]);
    expect(delaysMs(5, "center-out")).toEqual([100, 50, 0, 50, 100]);
    expect(delaysMs(5, "edges-in")).toEqual([0, 50, 100, 50, 0]);
  });
  it("launches the middle pair together for even counts", () => {
    expect(delaysMs(6, "center-out")).toEqual([100, 50, 0, 0, 50, 100]);
    expect(delaysMs(6, "edges-in")).toEqual([0, 50, 100, 100, 50, 0]);
  });
  it("always starts someone at 0", () => {
    for (const d of STAGGER_DIRECTIONS) for (let n = 2; n <= 16; n++) expect(Math.min(...delaysMs(n, d))).toBe(0);
  });
  it("validates its input", () => {
    const base = { count: 5, staggerMs: 50, direction: "forward" as const, params };
    for (const count of [1, 17, 2.5, NaN]) expect(() => createStaggerPlan({ ...base, count })).toThrow(RangeError);
    for (const staggerMs of [-1, NaN, Infinity]) expect(() => createStaggerPlan({ ...base, staggerMs })).toThrow(RangeError);
  });
});

describe("evaluateStaggerSequence", () => {
  const plan = createStaggerPlan({ count: 5, staggerMs: 80, direction: "forward", params });

  it("holds each item at rest until its delay, then follows the closed form", () => {
    const f = evaluateStaggerSequence(plan, 0.2);
    f.items.forEach((it, i) => {
      expect(it.index).toBe(i);
      expect(it.delaySec).toBeCloseTo(i * 0.08, 12);
      const s = evaluateSpring(params, { x: 0, v: 0 }, 1, Math.max(0, 0.2 - i * 0.08));
      expect(it.position).toBe(s.x);
      expect(it.velocity).toBe(s.v);
    });
    expect(f.items[3]!.position).toBe(0);
    expect(f.items[4]!.velocity).toBe(0);
  });
  it("settles in total after the last delay plus one item settling time", () => {
    const settle = computeSettlingTime(params, { x: 0, v: 0 }, 1);
    expect(plan.totalSettling).toBeCloseTo(4 * 0.08 + settle, 12);
    const before = evaluateStaggerSequence(plan, plan.totalSettling - 0.01);
    expect(before.settled).toBe(false);
    expect(before.items.map((it) => it.settled)).toEqual([true, true, true, true, false]);
    const after = evaluateStaggerSequence(plan, plan.totalSettling + 1e-6);
    expect(after.settled).toBe(true);
    for (const it of after.items) {
      expect(it.settled).toBe(true);
      expect(Math.abs(it.position - 1)).toBeLessThanOrEqual(1e-3 + 1e-9);
    }
  });
  it("dissipates the sequence energy monotonically from N · ½k", () => {
    let prev = evaluateStaggerSequence(plan, 0).energy;
    expect(prev).toBeCloseTo(5 * 0.5 * params.stiffness, 9);
    for (let t = 0.02; t < 2; t += 0.02) {
      const e = evaluateStaggerSequence(plan, t).energy;
      expect(e).toBeLessThanOrEqual(prev + 1e-9);
      prev = e;
    }
  });
  it("never settles when undamped", () => {
    const f = evaluateStaggerSequence(createStaggerPlan({ count: 3, staggerMs: 0, direction: "reverse", params: { ...params, damping: 0 } }), 100);
    expect(f.totalSettling).toBe(Infinity);
    expect(f.settled).toBe(false);
  });
});

describe("coupled spring chain", () => {
  it("item 0 is a plain spring: matches the closed form", () => {
    let s = createSpringChain(4);
    for (let i = 1; i <= 240; i++) {
      s = stepSpringChain(params, s, 1, 1 / 240);
      const exact = evaluateSpring(params, { x: 0, v: 0 }, 1, i / 240);
      expect(Math.abs(s.x[0]! - exact.x)).toBeLessThan(1e-6);
    }
  });
  it("item 1 matches the exact cascaded critically damped response", () => {
    // Two critically damped stages in series: 1 - e^(-w t)(1 + wt + (wt)²/2 + (wt)³/6)
    const p = { stiffness: 100, damping: 20, mass: 1 };
    const s = advanceSpringChain(p, createSpringChain(2), 1, 0.4);
    const u = 10 * 0.4;
    expect(s.x[1]!).toBeCloseTo(1 - Math.exp(-u) * (1 + u + u ** 2 / 2 + u ** 3 / 6), 7);
  });
  it("is fourth-order accurate", () => {
    const run = (h: number) => {
      let s = createSpringChain(3);
      for (let i = 0; i < Math.round(0.4 / h); i++) s = stepSpringChain(params, s, 1, h);
      return s.x[2]!;
    };
    const exact = run(1 / 4000);
    const ratio = Math.abs(run(1 / 60 / 2) - exact) / Math.abs(run(1 / 60 / 4) - exact);
    expect(ratio).toBeGreaterThan(12);
    expect(ratio).toBeLessThan(22);
  });
  it("propagates down the chain in order", () => {
    const s = advanceSpringChain(params, createSpringChain(8), 1, 0.08);
    for (let i = 1; i < 8; i++) expect(s.x[i]!).toBeLessThan(s.x[i - 1]!);
    expect(s.x[7]!).toBeGreaterThan(0);
  });
  it("converges to the target from any preset", () => {
    for (const { params: p } of PRESETS) {
      const s = advanceSpringChain(p, createSpringChain(6), 0.7, 25);
      for (let i = 0; i < 6; i++) {
        expect(s.x[i]!).toBeCloseTo(0.7, 4);
        expect(s.v[i]!).toBeCloseTo(0, 3);
      }
    }
  });
  it("carries position and velocity through a mid-flight retarget", () => {
    const mid = advanceSpringChain(params, createSpringChain(4), 1, 0.1);
    const next = stepSpringChain(params, mid, -1, 1e-6);
    for (let i = 0; i < 4; i++) {
      expect(next.x[i]!).toBeCloseTo(mid.x[i]!, 4);
      expect(next.v[i]!).toBeCloseTo(mid.v[i]!, 2);
    }
  });
  it("dissipates all energy with positive damping, though not monotonically", () => {
    const p = { stiffness: 300, damping: 12, mass: 1 };
    const e0 = evaluateSpringChainEnergy(p, createSpringChain(6), 1);
    expect(e0).toEqual({ kinetic: 0, potential: 150, total: 150 });
    let s = createSpringChain(6);
    let peak = 0;
    for (let i = 0; i < 120; i++) {
      s = advanceSpringChain(p, s, 1, 1 / 60);
      peak = Math.max(peak, evaluateSpringChainEnergy(p, s, 1).total);
    }
    expect(peak).toBeGreaterThan(e0.total); // one-way followers are driven by their leader
    s = advanceSpringChain(p, s, 1, 10);
    expect(evaluateSpringChainEnergy(p, s, 1).total).toBeLessThan(1e-6);
  });
  it("stays stable for stiff, heavily damped springs and coarse frames", () => {
    for (const p of [
      { stiffness: 1200, damping: 120, mass: 0.2 },
      { stiffness: 20000, damping: 1600, mass: 0.2 },
    ]) {
      let s = createSpringChain(16);
      for (let i = 0; i < 200; i++) s = advanceSpringChain(p, s, 1, 0.05);
      for (const x of s.x) expect(x).toBeCloseTo(1, 4);
    }
  });
  it("does not mutate the previous state", () => {
    const s = createSpringChain(3);
    stepSpringChain(params, s, 1, 0.01);
    expect(s).toEqual({ x: [0, 0, 0], v: [0, 0, 0] });
  });
  it("forecasts the settling time and range", () => {
    const f = forecastSpringChain(params, createSpringChain(8), 1);
    expect(f.settling).toBeGreaterThan(computeSettlingTime(params, { x: 0, v: 0 }, 1));
    const settled = advanceSpringChain(params, createSpringChain(8), 1, f.settling);
    for (const x of settled.x) expect(Math.abs(x - 1)).toBeLessThanOrEqual(1.01e-3);
    expect(f.min).toBe(0);
    expect(f.max).toBeLessThan(1.01);
    expect(forecastSpringChain({ ...params, damping: 0 }, createSpringChain(2), 1, 2).settling).toBe(Infinity);
  });
});
