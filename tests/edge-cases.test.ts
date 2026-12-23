import { describe, expect, it } from "vitest";
import {
  computeOvershoot,
  computeSettlingTime,
  derive,
  evaluateSpring,
  stepSpringRK4,
  stepSpringSemiImplicit,
  type SpringParams,
  type SpringState,
} from "../src/engine/spring";

describe("extreme stiffness", () => {
  const stiff: SpringParams = { stiffness: 1e6, damping: 2 * Math.sqrt(1e6), mass: 1 }; // critically damped, ω0 = 1000
  it("stays finite and reaches the target quickly", () => {
    const d = derive(stiff);
    expect(d.omega0).toBeCloseTo(1000, 6);
    expect(d.regime).toBe("critically-damped");
    const s = evaluateSpring(stiff, { x: 0, v: 0 }, 1, 0.02);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(Math.abs(s.x - 1)).toBeLessThan(1e-6);
  });
  it("settles well under 50 ms", () => {
    const ts = computeSettlingTime(stiff, { x: 0, v: 0 }, 1);
    expect(ts).toBeGreaterThan(0);
    expect(ts).toBeLessThan(0.05);
  });
  it("handles very soft springs", () => {
    const soft: SpringParams = { stiffness: 1e-3, damping: 1e-3, mass: 1 };
    const s = evaluateSpring(soft, { x: 0, v: 0 }, 1, 1);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(s.x).toBeGreaterThan(0);
    expect(s.x).toBeLessThan(1);
  });
  it("handles heavy overdamping without cancellation blow-up", () => {
    const p: SpringParams = { stiffness: 1, damping: 2000, mass: 1 }; // ζ = 1000
    for (const t of [0, 0.5, 5, 50, 500]) {
      const s = evaluateSpring(p, { x: 0, v: 0 }, 1, t);
      expect(Number.isFinite(s.x)).toBe(true);
      expect(s.x).toBeGreaterThanOrEqual(-1e-12);
      expect(s.x).toBeLessThanOrEqual(1 + 1e-9);
    }
    const late = evaluateSpring(p, { x: 0, v: 0 }, 1, 60000);
    expect(late.x).toBeCloseTo(1, 6);
  });
});

describe("undamped spring", () => {
  const p: SpringParams = { stiffness: 64, damping: 0, mass: 1 }; // ω0 = 8
  it("conserves mechanical energy", () => {
    const e0 = evaluateSpring(p, { x: 0, v: 0.5 }, 1, 0).energy;
    for (let i = 1; i <= 400; i++) {
      const e = evaluateSpring(p, { x: 0, v: 0.5 }, 1, i * 0.01).energy;
      expect(e).toBeCloseTo(e0, 10);
    }
  });
  it("is periodic with period 2π/ω0", () => {
    const T = (2 * Math.PI) / 8;
    for (const t of [0.1, 0.37, 0.8]) {
      const a = evaluateSpring(p, { x: 0.2, v: -1 }, 1, t);
      const b = evaluateSpring(p, { x: 0.2, v: -1 }, 1, t + T);
      expect(b.x).toBeCloseTo(a.x, 10);
      expect(b.v).toBeCloseTo(a.v, 10);
    }
  });
  it("released from rest reaches the mirror point 2·target − x0", () => {
    const half = Math.PI / 8;
    const s = evaluateSpring(p, { x: 0, v: 0 }, 1, half);
    expect(s.x).toBeCloseTo(2, 10);
    expect(computeOvershoot(p, { x: 0, v: 0 }, 1).relative).toBeCloseTo(1, 3);
  });
});

describe("retargeting continuity", () => {
  const p: SpringParams = { stiffness: 300, damping: 12, mass: 1 };
  it("analytic evaluation from a mid-flight state matches continuing the original motion", () => {
    const tSwitch = 0.13;
    const mid = evaluateSpring(p, { x: 0, v: 0 }, 1, tSwitch);
    for (const dt of [0, 0.02, 0.1, 0.5]) {
      const continued = evaluateSpring(p, { x: mid.x, v: mid.v }, 1, dt);
      const original = evaluateSpring(p, { x: 0, v: 0 }, 1, tSwitch + dt);
      expect(continued.x).toBeCloseTo(original.x, 10);
      expect(continued.v).toBeCloseTo(original.v, 10);
    }
  });
  it("changing the target mid-flight preserves position and velocity at the switch instant", () => {
    const mid = evaluateSpring(p, { x: 0, v: 0 }, 1, 0.13);
    const after = evaluateSpring(p, { x: mid.x, v: mid.v }, 0, 0);
    expect(after.x).toBe(mid.x);
    expect(after.v).toBe(mid.v);
  });
  it("RK4 live integration with a mid-flight retarget stays continuous and converges to the new target", () => {
    let s: SpringState = { x: 0, v: 0 };
    const h = 1 / 240;
    for (let i = 0; i < 24; i++) s = stepSpringRK4(p, s, 1, h);
    const before = { ...s };
    // retarget to 0; first step must not jump
    s = stepSpringRK4(p, s, 0, h);
    expect(Math.abs(s.x - before.x)).toBeLessThan(0.05);
    for (let i = 0; i < 240 * 3; i++) s = stepSpringRK4(p, s, 0, h);
    expect(Math.abs(s.x)).toBeLessThan(1e-4);
    expect(Math.abs(s.v)).toBeLessThan(1e-3);
  });
});

describe("initial velocity impulse", () => {
  it("an impulse toward the target reduces arrival time for a critically damped spring", () => {
    const p: SpringParams = { stiffness: 100, damping: 20, mass: 1 };
    const rest = computeSettlingTime(p, { x: 0, v: 0 }, 1);
    const pushed = computeSettlingTime(p, { x: 0, v: 3 }, 1);
    expect(pushed).toBeLessThan(rest);
  });
  it("a large impulse can cause overshoot even in an overdamped spring", () => {
    const p: SpringParams = { stiffness: 100, damping: 40, mass: 1 };
    const o = computeOvershoot(p, { x: 0, v: 60 }, 1);
    expect(o.absolute).toBeGreaterThan(0);
  });
  it("semi-implicit Euler remains stable for small steps on a stiff spring", () => {
    const p: SpringParams = { stiffness: 2000, damping: 20, mass: 1 };
    let s: SpringState = { x: 0, v: 0 };
    for (let i = 0; i < 240 * 2; i++) s = stepSpringSemiImplicit(p, s, 1, 1 / 240);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(Math.abs(s.x - 1)).toBeLessThan(1e-2);
  });
});
