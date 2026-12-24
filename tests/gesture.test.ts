import { describe, expect, it } from "vitest";
import {
  Spring2D,
  VelocityTracker,
  evaluateDecay,
  evaluateDecay2D,
  projectDecay,
  projectDecay2D,
  rubberBand,
  rubberBandClamp,
  selectSnapTarget,
  type Vec2,
} from "../src/engine/gesture";
import { evaluateSpring, type SpringParams } from "../src/engine/spring";

const regimes: Record<string, SpringParams> = {
  under: { stiffness: 200, damping: 8, mass: 1 },
  critical: { stiffness: 100, damping: 20, mass: 1 },
  over: { stiffness: 100, damping: 40, mass: 1 },
};

describe("Spring2D", () => {
  for (const [name, p] of Object.entries(regimes)) {
    it(`matches two independent 1D closed-form springs (${name})`, () => {
      const s = new Spring2D(p, { x: 100, y: -40 }, { x: 0, y: 10, vx: 300, vy: -120 });
      for (const t of [0, 0.016, 0.1, 0.5, 1.3]) {
        const a = s.evaluate(t);
        const ex = evaluateSpring(p, { x: 0, v: 300 }, 100, t);
        const ey = evaluateSpring(p, { x: 10, v: -120 }, -40, t);
        expect(a.x).toBeCloseTo(ex.x, 12);
        expect(a.y).toBeCloseTo(ey.x, 12);
        expect(a.vx).toBeCloseTo(ex.v, 12);
        expect(a.vy).toBeCloseTo(ey.v, 12);
        expect(a.energy).toBeCloseTo(ex.energy + ey.energy, 9);
      }
    });
  }

  it("reproduces the initial state at t = 0 and arbitrary targets", () => {
    const s = new Spring2D(regimes.under!, { x: -250, y: 75 }, { x: 12, y: 30, vx: -5, vy: 9 });
    const a = s.evaluate(0);
    expect([a.x, a.y, a.vx, a.vy]).toEqual([12, 30, -5, 9]);
    const end = s.evaluate(20);
    expect(end.x).toBeCloseTo(-250, 6);
    expect(end.y).toBeCloseTo(75, 6);
  });

  it("hands off position and velocity exactly on mid-flight retarget", () => {
    const s = new Spring2D(regimes.under!, { x: 200, y: 200 }, { x: 0, y: 0, vx: 50, vy: -80 });
    // Copy of the pre-interruption trajectory, for the left-hand slope.
    const beforeSpring = new Spring2D(regimes.under!, { x: 200, y: 200 }, { x: 0, y: 0, vx: 50, vy: -80 });
    const t1 = 0.23;
    const before = s.evaluate(t1);
    s.retarget(t1, { x: -150, y: 60 });
    const after = s.evaluate(t1);
    expect(after.x).toBeCloseTo(before.x, 12);
    expect(after.y).toBeCloseTo(before.y, 12);
    expect(after.vx).toBeCloseTo(before.vx, 12);
    expect(after.vy).toBeCloseTo(before.vy, 12);
    // C1: velocity just after the switch matches just before.
    // One-sided slopes agree across the switch (velocity is continuous, acceleration may jump).
    const h = 1e-6;
    const prev = beforeSpring.evaluate(t1 - h);
    const next = s.evaluate(t1 + h);
    expect((before.x - prev.x) / h).toBeCloseTo((next.x - after.x) / h, 0);
    expect((before.y - prev.y) / h).toBeCloseTo((next.y - after.y) / h, 0);
    const end = s.evaluate(t1 + 20);
    expect(end.x).toBeCloseTo(-150, 6);
    expect(end.y).toBeCloseTo(60, 6);
  });

  it("keeps continuity when parameters change mid-flight", () => {
    const s = new Spring2D(regimes.under!, { x: 10, y: 10 }, { x: 0, y: 0, vx: 0, vy: 0 });
    const b = s.evaluate(0.1);
    s.retarget(0.1, { x: 10, y: 10 }, regimes.over!);
    const a = s.evaluate(0.1);
    expect(a.x).toBeCloseTo(b.x, 12);
    expect(a.vy).toBeCloseTo(b.vy, 12);
    expect(a.regime).toBe("overdamped");
  });

  it("settles in 2D when both axes have settled", () => {
    const s = new Spring2D(regimes.critical!, { x: 300, y: 0 }, { x: 0, y: 0, vx: 0, vy: 900 });
    const ts = s.settlingTime();
    expect(Number.isFinite(ts)).toBe(true);
    expect(ts).toBeGreaterThan(0);
    expect(s.isSettled(ts - 1e-3)).toBe(false);
    const a = s.evaluate(ts);
    expect(Math.hypot(a.x - 300, a.y)).toBeLessThan(1);
    const b = s.evaluate(ts + 0.5);
    expect(Math.hypot(b.x - 300, b.y)).toBeLessThan(1);
  });

  it("never settles when undamped and moving", () => {
    const s = new Spring2D({ stiffness: 100, damping: 0, mass: 1 }, { x: 1, y: 1 }, { x: 0, y: 0, vx: 0, vy: 0 });
    expect(s.settlingTime()).toBe(Infinity);
  });

  it("rejects invalid input", () => {
    expect(() => new Spring2D({ stiffness: 0, damping: 1, mass: 1 }, { x: 0, y: 0 })).toThrow(RangeError);
    expect(() => new Spring2D(regimes.under!, { x: NaN, y: 0 })).toThrow(RangeError);
  });
});

describe("VelocityTracker", () => {
  const feed = (tr: VelocityTracker, vx: number, vy: number, n: number, dtMs = 8, t0 = 1000, x0 = 0, y0 = 0) => {
    for (let i = 0; i < n; i++) {
      const t = t0 + i * dtMs;
      tr.add(x0 + (vx * (t - t0)) / 1000, y0 + (vy * (t - t0)) / 1000, t);
    }
    return t0 + (n - 1) * dtMs;
  };

  it("recovers a constant velocity", () => {
    const tr = new VelocityTracker();
    const last = feed(tr, 1200, -450, 20);
    const v = tr.velocity(last);
    expect(v.x).toBeCloseTo(1200, 6);
    expect(v.y).toBeCloseTo(-450, 6);
  });

  it("is robust to small jitter around a constant velocity", () => {
    const tr = new VelocityTracker();
    const jitter = [0.4, -0.3, 0.2, -0.5, 0.1, 0.3, -0.2, 0.5, -0.4, 0.2, -0.1, 0.3];
    jitter.forEach((j, i) => tr.add(i * 8 * 0.8 + j, 0, 1000 + i * 8));
    const v = tr.velocity();
    expect(Math.abs(v.x - 800)).toBeLessThan(40);
  });

  it("returns 0 with no samples or a single sample", () => {
    const tr = new VelocityTracker();
    expect(tr.velocity()).toEqual({ x: 0, y: 0 });
    tr.add(10, 10, 100);
    expect(tr.velocity()).toEqual({ x: 0, y: 0 });
  });

  it("decays to exactly 0 after the pointer pauses", () => {
    const tr = new VelocityTracker({ staleMs: 80 });
    const last = feed(tr, 900, 300, 15);
    expect(tr.velocity(last + 40).x).toBeCloseTo(900, 6);
    expect(tr.velocity(last + 81)).toEqual({ x: 0, y: 0 });
    expect(tr.velocity(last + 5000)).toEqual({ x: 0, y: 0 });
  });

  it("clamps extreme spikes to maxSpeed while preserving direction", () => {
    const tr = new VelocityTracker({ maxSpeed: 3000 });
    tr.add(0, 0, 0);
    tr.add(500, 500, 1); // 500 px in 1 ms = ~707,000 px/s
    const v = tr.velocity(1);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(3000, 6);
    expect(v.x).toBeCloseTo(v.y, 9);
  });

  it("only uses samples inside the time window", () => {
    const tr = new VelocityTracker({ windowMs: 100 });
    // Moves right fast, then left for 150 ms: the old rightward samples must not leak in.
    for (let i = 0; i <= 10; i++) tr.add(i * 20, 0, i * 10);
    for (let i = 1; i <= 15; i++) tr.add(200 - i * 5, 0, 100 + i * 10);
    const v = tr.velocity();
    expect(v.x).toBeCloseTo(-500, 6);
  });

  it("ignores duplicate or backwards timestamps and clears", () => {
    const tr = new VelocityTracker();
    tr.add(0, 0, 10);
    tr.add(100, 0, 10);
    tr.add(100, 0, 5);
    expect(tr.size).toBe(1);
    tr.clear();
    expect(tr.size).toBe(0);
  });
});

describe("exponential decay", () => {
  const lambda = 4.2;
  it("satisfies v(t) = v0 e^(-λt) and x(t) = x0 + v0/λ (1 - e^(-λt))", () => {
    for (const t of [0, 0.05, 0.2, 1, 3]) {
      const s = evaluateDecay(10, 800, lambda, t);
      expect(s.velocity).toBeCloseTo(800 * Math.exp(-lambda * t), 9);
      expect(s.position).toBeCloseTo(10 + (800 / lambda) * (1 - Math.exp(-lambda * t)), 9);
    }
  });

  it("projects the resting point x∞ = x0 + v0/λ, consistent with ∫ v dt", () => {
    const x0 = -30, v0 = 1500;
    expect(projectDecay(x0, v0, lambda)).toBeCloseTo(x0 + v0 / lambda, 12);
    // Numerical integral of v(t) over a long horizon.
    const T = 40 / lambda;
    const n = 200_000;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) * T) / n;
      sum += evaluateDecay(x0, v0, lambda, t).velocity * (T / n);
    }
    expect(sum).toBeCloseTo(v0 / lambda, 4);
    expect(evaluateDecay(x0, v0, lambda, 100).position).toBeCloseTo(projectDecay(x0, v0, lambda), 9);
  });

  it("has position derivative equal to velocity", () => {
    const h = 1e-6;
    const a = evaluateDecay(0, 700, lambda, 0.3 - h).position;
    const b = evaluateDecay(0, 700, lambda, 0.3 + h).position;
    expect((b - a) / (2 * h)).toBeCloseTo(evaluateDecay(0, 700, lambda, 0.3).velocity, 4);
  });

  it("works per axis in 2D and rejects non-positive decay", () => {
    const p = projectDecay2D({ x: 1, y: 2 }, { x: 42, y: -21 }, 4.2);
    expect(p.x).toBeCloseTo(11, 12);
    expect(p.y).toBeCloseTo(-3, 12);
    const e = evaluateDecay2D({ x: 0, y: 0 }, { x: 10, y: 10 }, 4.2, 0);
    expect(e.velocity).toEqual({ x: 10, y: 10 });
    expect(() => projectDecay(0, 1, 0)).toThrow(RangeError);
  });
});

describe("rubber band", () => {
  it("is odd (symmetric)", () => {
    for (const d of [1, 10, 80, 400, 5000]) expect(rubberBand(-d, 100)).toBeCloseTo(-rubberBand(d, 100), 12);
    expect(rubberBand(0, 100)).toBe(0);
  });

  it("is strictly monotone and has slope c at the origin", () => {
    let prev = 0;
    for (let d = 1; d <= 2000; d += 1) {
      const r = rubberBand(d, 120);
      expect(r).toBeGreaterThan(prev);
      prev = r;
    }
    const h = 1e-6;
    expect((rubberBand(h, 120, 0.55) - rubberBand(-h, 120, 0.55)) / (2 * h)).toBeCloseTo(0.55, 6);
  });

  it("stays strictly below the limit", () => {
    for (const d of [1, 50, 1e3, 1e6, 1e12]) expect(Math.abs(rubberBand(d, 56))).toBeLessThan(56);
    expect(rubberBand(1e12, 56)).toBeGreaterThan(55.99);
  });

  it("follows the pointer inside the bounds and resists outside", () => {
    expect(rubberBandClamp(50, 0, 100, 56)).toBe(50);
    const out = rubberBandClamp(140, 0, 100, 56);
    expect(out).toBeGreaterThan(100);
    expect(out).toBeLessThan(156);
    expect(out - 100).toBeCloseTo(rubberBand(40, 56), 12);
    expect(rubberBandClamp(-40, 0, 100, 56)).toBeCloseTo(-rubberBand(40, 56), 12);
  });
});

describe("snap target selection", () => {
  const targets: Vec2[] = [
    { x: 0, y: 0 },
    { x: 400, y: 0 },
    { x: 0, y: 300 },
    { x: 400, y: 300 },
    { x: 200, y: 150 },
  ];
  const lambda = 4.2;

  it("picks the target in the direction of the throw", () => {
    const cases: Array<[Vec2, number]> = [
      [{ x: 1500, y: -1200 }, 1], // NE
      [{ x: -1500, y: -1200 }, 0], // NW
      [{ x: 1500, y: 1200 }, 3], // SE
      [{ x: -1500, y: 1200 }, 2], // SW
    ];
    for (const [v, idx] of cases) {
      const s = selectSnapTarget({ x: 200, y: 150 }, v, targets, lambda);
      expect(s.index).toBe(idx);
    }
  });

  it("returns to the nearest target when released at rest", () => {
    const s = selectSnapTarget({ x: 230, y: 140 }, { x: 0, y: 0 }, targets, lambda);
    expect(s.index).toBe(4);
    expect(s.projected).toEqual({ x: 230, y: 140 });
  });

  it("returns the projected landing point and its distance", () => {
    const s = selectSnapTarget({ x: 200, y: 150 }, { x: 840, y: 0 }, targets, lambda);
    expect(s.projected.x).toBeCloseTo(400, 9);
    expect(s.distance).toBeCloseTo(Math.hypot(s.target.x - s.projected.x, s.target.y - s.projected.y), 12);
    expect(() => selectSnapTarget({ x: 0, y: 0 }, { x: 0, y: 0 }, [], lambda)).toThrow(RangeError);
  });
});
