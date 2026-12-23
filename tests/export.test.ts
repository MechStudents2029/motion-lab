import { describe, expect, it } from "vitest";
import { PRESETS } from "../src/engine/presets";
import {
  douglasPeucker,
  generateConfigSnippet,
  generateCSSSnippet,
  generateLinearEasing,
  generateWAAPISnippet,
} from "../src/engine/export";

const LINEAR_RE = /^linear\(-?\d*\.?\d+(, -?\d*\.?\d+( \d*\.?\d+%){0,2})+\)$/;

describe("CSS linear() generator", () => {
  for (const preset of PRESETS) {
    it(`produces valid CSS linear() for ${preset.id}`, () => {
      const e = generateLinearEasing(preset.params);
      expect(e.css).toMatch(LINEAR_RE);
      expect(e.stopCount).toBeGreaterThanOrEqual(2);
      expect(e.durationMs).toBeGreaterThan(0);
      expect(e.stops[0]![0]).toBeCloseTo(0, 9);
      expect(e.stops[0]![1]).toBe(0);
      expect(e.stops[e.stops.length - 1]![1]).toBe(1);
    });
  }
  it("keeps time offsets non-decreasing", () => {
    const e = generateLinearEasing(PRESETS[3]!.params);
    for (let i = 1; i < e.stops.length; i++) expect(e.stops[i]![1]).toBeGreaterThanOrEqual(e.stops[i - 1]![1]);
  });
  it("uses fewer stops as tolerance grows, with bounded error", () => {
    const p = PRESETS[2]!.params;
    const tight = generateLinearEasing(p, { tolerance: 0.0005 });
    const loose = generateLinearEasing(p, { tolerance: 0.02 });
    expect(tight.stopCount).toBeGreaterThan(loose.stopCount);
    expect(tight.maxError).toBeLessThan(loose.maxError);
    expect(loose.maxError).toBeLessThan(0.2);
  });
  it("keeps max deviation within the requested tolerance for every preset", () => {
    for (const preset of PRESETS) {
      for (const tolerance of [0.001, 0.002, 0.01]) {
        const e = generateLinearEasing(preset.params, { tolerance });
        expect(e.maxError).toBeLessThanOrEqual(tolerance);
      }
    }
  });
  it("Douglas–Peucker keeps collinear points as endpoints only", () => {
    const pts = Array.from({ length: 11 }, (_, i) => ({ t: i / 10, p: i / 10 }));
    expect(douglasPeucker(pts, 1e-6)).toEqual([0, 10]);
  });
  it("Douglas–Peucker keeps a corner", () => {
    const pts = [{ t: 0, p: 0 }, { t: 0.5, p: 1 }, { t: 1, p: 0 }];
    expect(douglasPeucker(pts, 0.01)).toEqual([0, 1, 2]);
  });
});

describe("snippet generators", () => {
  it("WAAPI snippet contains duration and easing", () => {
    const s = generateWAAPISnippet(PRESETS[0]!.params);
    expect(s).toContain("element.animate(");
    expect(s).toContain("linear(");
    expect(s).toMatch(/duration: \d+/);
  });
  it("config snippet lists physical and perceptual parameters", () => {
    const s = generateConfigSnippet(PRESETS[1]!.params);
    for (const key of ["stiffness", "damping", "mass", "response", "dampingFraction"]) expect(s).toContain(key);
  });
  it("CSS snippet is a transition declaration", () => {
    expect(generateCSSSnippet(PRESETS[0]!.params)).toMatch(/^transition: transform \d+ms linear\(.*\);$/);
  });
});
