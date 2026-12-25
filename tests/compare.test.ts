import { describe, expect, it } from "vitest";
import {
  BEZIER_PRESETS,
  compareCurves,
  computeBezierOvershoot,
  evaluateCubicBezier,
  evaluateCubicBezierDerivative,
  fitCubicBezierToSpring,
  formatCubicBezier,
  settlingHorizon,
  solveBezierParameter,
  UNSETTLED_HORIZON,
} from "../src/engine/compare";
import { getPreset } from "../src/engine/presets";
import type { SpringParams } from "../src/engine/spring";

const critical: SpringParams = { stiffness: 100, damping: 20, mass: 1 };
const bouncy = getPreset("bouncy")!.params;
const wobbly = getPreset("wobbly")!.params;

const bez = (id: string) => BEZIER_PRESETS.find((p) => p.id === id)!.bezier;
const at = (id: string, t: number) => {
  const b = bez(id);
  return evaluateCubicBezier(b.x1, b.y1, b.x2, b.y2, t);
};
const xOf = (x1: number, x2: number, s: number) => 3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s * s * x2 + s ** 3;

describe("evaluateCubicBezier", () => {
  it("offers the seven standard presets", () => {
    expect(BEZIER_PRESETS.map((p) => p.id)).toEqual(["ease", "ease-in", "ease-out", "ease-in-out", "material-standard", "apple-default", "back-out"]);
  });
  it("hits both end points exactly and clamps time outside [0, 1]", () => {
    for (const { id } of BEZIER_PRESETS) {
      expect(at(id, 0)).toBe(0);
      expect(at(id, 1)).toBe(1);
      expect(at(id, -0.5)).toBe(0);
      expect(at(id, 1.5)).toBe(1);
    }
  });
  it("is the identity when the control points lie on the diagonal", () => {
    for (let i = 0; i <= 50; i++) expect(evaluateCubicBezier(1 / 3, 1 / 3, 2 / 3, 2 / 3, i / 50)).toBeCloseTo(i / 50, 12);
  });
  it("matches known values", () => {
    expect(at("ease", 0.5)).toBeCloseTo(0.8024, 4);
    expect(at("ease-in-out", 0.5)).toBeCloseTo(0.5, 12);
  });
  it("is monotone when y1 and y2 are within [0, 1]", () => {
    for (const { id } of BEZIER_PRESETS.filter((p) => p.id !== "back-out")) {
      let prev = 0;
      for (let i = 1; i <= 500; i++) {
        const y = at(id, i / 500);
        expect(y).toBeGreaterThanOrEqual(prev - 1e-12);
        prev = y;
      }
    }
  });
  it("overshoots for back-out, by the analytic peak", () => {
    let peak = 0;
    for (let i = 0; i <= 5000; i++) peak = Math.max(peak, at("back-out", i / 5000));
    expect(peak).toBeGreaterThan(1.05);
    expect(computeBezierOvershoot(bez("back-out"))).toBeCloseTo(peak - 1, 6);
    expect(computeBezierOvershoot(bez("ease"))).toBe(0);
  });
  it("rejects invalid control points and NaN time", () => {
    expect(() => evaluateCubicBezier(-0.1, 0, 0.5, 1, 0.5)).toThrow(RangeError);
    expect(() => evaluateCubicBezier(0.1, 0, 1.5, 1, 0.5)).toThrow(RangeError);
    expect(() => evaluateCubicBezier(0.1, NaN, 0.5, 1, 0.5)).toThrow(RangeError);
    expect(() => evaluateCubicBezier(0.1, 0, 0.5, 1, NaN)).toThrow(RangeError);
  });
});

describe("Newton-Raphson with bisection fallback", () => {
  it("inverts x(s) over the whole control-point square, including flat and vertical tangents", () => {
    for (const x1 of [0, 0.01, 0.3, 0.5, 0.99, 1]) {
      for (const x2 of [0, 0.01, 0.3, 0.5, 0.99, 1]) {
        for (const x of [1e-9, 1e-4, 0.1, 0.4999, 0.5, 0.5001, 0.9, 0.9999, 1 - 1e-9]) {
          const s = solveBezierParameter(x1, x2, x);
          expect(s).toBeGreaterThanOrEqual(0);
          expect(s).toBeLessThanOrEqual(1);
          expect(Math.abs(xOf(x1, x2, s) - x)).toBeLessThan(1e-12);
        }
      }
    }
  });
  it("converges where the slope vanishes (x1 = 1, x2 = 0 at the midpoint)", () => {
    expect(evaluateCubicBezier(1, 0, 0, 1, 0.5)).toBeCloseTo(0.5, 5);
  });
});

describe("evaluateCubicBezierDerivative", () => {
  it("agrees with central differences", () => {
    const h = 1e-6;
    for (const { id, bezier: b } of BEZIER_PRESETS) {
      for (const t of [0.1, 0.35, 0.6, 0.9]) {
        const numeric = (at(id, t + h) - at(id, t - h)) / (2 * h);
        expect(evaluateCubicBezierDerivative(b.x1, b.y1, b.x2, b.y2, t)).toBeCloseTo(numeric, 5);
      }
    }
  });
  it("uses one-sided limits at the ends", () => {
    expect(evaluateCubicBezierDerivative(0.25, 0.1, 0.25, 1, 0)).toBeCloseTo(0.4, 12);
    expect(evaluateCubicBezierDerivative(0.25, 0.1, 0.25, 1, 1)).toBe(0);
    expect(evaluateCubicBezierDerivative(0, 0, 0.58, 1, 0)).toBeCloseTo(1 / 0.58, 12); // first control point on the end point
    expect(evaluateCubicBezierDerivative(0, 0, 1, 1, 0)).toBe(1);
    expect(evaluateCubicBezierDerivative(0, 1, 0.5, 1, 0)).toBe(Infinity);
  });
});

describe("fitCubicBezierToSpring", () => {
  it("fits a critically damped spring closely", () => {
    const fit = fitCubicBezierToSpring(critical);
    expect(fit.rmse).toBeLessThan(0.01);
    expect(fit.maxAbsDiff).toBeLessThan(0.03);
    expect(fit.duration).toBeCloseTo(settlingHorizon(critical), 12);
  });
  it("cannot follow oscillating springs: error grows as damping falls", () => {
    const a = fitCubicBezierToSpring(critical).rmse;
    const b = fitCubicBezierToSpring(bouncy).rmse;
    const c = fitCubicBezierToSpring(wobbly).rmse;
    expect(b).toBeGreaterThan(5 * a);
    expect(c).toBeGreaterThan(b);
  });
  it("beats every standard preset over the same duration", () => {
    for (const p of [critical, bouncy]) {
      const fit = fitCubicBezierToSpring(p);
      for (const preset of BEZIER_PRESETS) {
        expect(fit.rmse).toBeLessThan(compareCurves(p, { kind: "bezier", bezier: preset.bezier }).rmse);
      }
    }
  });
  it("is deterministic and returns valid CSS control points", () => {
    const one = fitCubicBezierToSpring(bouncy);
    expect(fitCubicBezierToSpring(bouncy)).toEqual(one);
    for (const x of [one.bezier.x1, one.bezier.x2]) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
    }
    expect(formatCubicBezier({ x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 })).toBe("cubic-bezier(0.25, 0.1, 0.25, 1)");
  });
  it("handles an undamped spring over the fallback horizon", () => {
    const fit = fitCubicBezierToSpring({ stiffness: 100, damping: 0, mass: 1 });
    expect(fit.duration).toBe(UNSETTLED_HORIZON);
    expect(Number.isFinite(fit.rmse)).toBe(true);
  });
});

describe("compareCurves", () => {
  it("reports exactly zero for identical springs", () => {
    const c = compareCurves(bouncy, { kind: "spring", params: { ...bouncy } });
    expect([c.maxAbsDiff, c.rmse, c.overshootDiff, c.settlingTimeDiff]).toEqual([0, 0, 0, 0]);
  });
  it("reports positive errors for mismatched springs, with RMSE <= L∞", () => {
    const c = compareCurves(bouncy, { kind: "spring", params: critical });
    expect(c.rmse).toBeGreaterThan(0.01);
    expect(c.maxAbsDiff).toBeGreaterThanOrEqual(c.rmse);
    expect(c.overshootDiff).toBeGreaterThan(0.2);
    expect(c.peakDiffTime).toBeGreaterThan(0);
    expect(c.peakDiffTime).toBeLessThan(c.horizon);
  });
  it("is antisymmetric when the curves are swapped", () => {
    const ab = compareCurves(bouncy, { kind: "spring", params: critical });
    const ba = compareCurves(critical, { kind: "spring", params: bouncy });
    expect(ba.horizon).toBe(ab.horizon);
    expect(ba.rmse).toBeCloseTo(ab.rmse, 12);
    expect(ba.peakDiff).toBeCloseTo(-ab.peakDiff, 9);
    expect(ba.settlingTimeDiff).toBeCloseTo(-ab.settlingTimeDiff, 12);
  });
  it("keeps diff = a - b on a grid spanning the longer curve, bounded by L∞", () => {
    const c = compareCurves(critical, { kind: "spring", params: wobbly }, { samples: 200 });
    expect(c.samples).toHaveLength(201);
    expect(c.horizon).toBe(settlingHorizon(wobbly));
    expect(c.samples.at(-1)!.t).toBeCloseTo(c.horizon, 12);
    for (const s of c.samples) {
      expect(s.diff).toBe(s.a - s.b);
      expect(Math.abs(s.diff)).toBeLessThanOrEqual(c.maxAbsDiff);
    }
  });
  it("stretches a bezier over spring A's settling duration unless told otherwise", () => {
    const own = compareCurves(critical, { kind: "bezier", bezier: bez("ease") });
    expect(own.settlingTimeDiff).toBe(0);
    const longer = compareCurves(critical, { kind: "bezier", bezier: bez("ease"), duration: 2 });
    expect(longer.horizon).toBe(2);
    expect(longer.settlingTimeDiff).toBeCloseTo(own.settlingA - 2, 12);
  });
  it("handles springs that never settle and rejects bad options", () => {
    const undamped = { stiffness: 100, damping: 0, mass: 1 };
    expect(compareCurves(undamped, { kind: "spring", params: undamped }).settlingTimeDiff).toBe(0);
    expect(compareCurves(undamped, { kind: "spring", params: critical }).settlingTimeDiff).toBe(Infinity);
    expect(() => compareCurves(critical, { kind: "bezier", bezier: bez("ease"), duration: 0 })).toThrow(RangeError);
    expect(() => compareCurves(critical, { kind: "spring", params: bouncy }, { horizon: NaN })).toThrow(RangeError);
  });
});
