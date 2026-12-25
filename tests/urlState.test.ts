import { describe, expect, it } from "vitest";
import { BEZIER_PRESETS } from "../src/engine/compare";
import { STAGGER_DIRECTIONS } from "../src/engine/choreography";
import { PRESETS } from "../src/engine/presets";
import {
  decodeStudioState,
  defaultStudioState,
  encodeStudioState,
  LIMITS,
  STUDIO_TAB_IDS,
  THEMES,
  type StudioState,
} from "../src/engine/urlState";

const roundTrip = (s: StudioState) => decodeStudioState(encodeStudioState(s));

describe("round trips", () => {
  it("preserves every tab and theme", () => {
    for (const tab of STUDIO_TAB_IDS) {
      for (const theme of THEMES) {
        const s = { ...defaultStudioState(), tab, theme };
        expect(roundTrip(s)).toEqual(s);
      }
    }
  });
  it("preserves every spring preset, on both sides of a comparison", () => {
    for (const p of PRESETS) {
      const s: StudioState = { ...defaultStudioState(), ...p.params, preset: p.id };
      s.compare = { ...s.compare, mode: "preset", preset: p.id };
      expect(roundTrip(s)).toEqual(s);
    }
  });
  it("preserves every bezier preset and custom curves", () => {
    for (const bezier of [...BEZIER_PRESETS.map((p) => p.bezier), { x1: 0.1234, y1: -0.5, x2: 0, y2: 2.5 }]) {
      const s = { ...defaultStudioState(), tab: "compare" as const };
      s.compare = { ...s.compare, mode: "bezier", bezier };
      expect(roundTrip(s)).toEqual(s);
    }
  });
  it("preserves every choreography configuration", () => {
    for (const mode of ["stagger", "chain"] as const) {
      for (const direction of STAGGER_DIRECTIONS) {
        for (const count of [4, 7, 12]) {
          const s: StudioState = { ...defaultStudioState(), tab: "choreography", choreography: { mode, count, staggerMs: 85, direction } };
          expect(roundTrip(s)).toEqual(s);
        }
      }
    }
  });
  it("keeps custom parameters to four decimals and is then a fixed point", () => {
    const s: StudioState = { ...defaultStudioState(), stiffness: 157.91367041742973, damping: 17.592918860102842, mass: 1.35, preset: null };
    const once = roundTrip(s);
    expect(once.stiffness).toBeCloseTo(s.stiffness, 4);
    expect(once.damping).toBeCloseTo(s.damping, 4);
    expect(once.preset).toBeNull();
    expect(roundTrip(once)).toEqual(once);
  });
  it("accepts a leading question mark and ignores unknown keys", () => {
    const s = { ...defaultStudioState(), tab: "flip" as const };
    expect(decodeStudioState(`?${encodeStudioState(s)}&utm_source=x`)).toEqual(s);
  });
});

describe("partial links", () => {
  it("falls back to defaults field by field", () => {
    expect(decodeStudioState("")).toEqual(defaultStudioState());
    expect(decodeStudioState("?")).toEqual(defaultStudioState());
    expect(decodeStudioState("tab=compare")).toEqual({ ...defaultStudioState(), tab: "compare" });
  });
  it("takes parameters from a named preset", () => {
    const wobbly = PRESETS.find((p) => p.id === "wobbly")!;
    expect(decodeStudioState("preset=wobbly")).toMatchObject({ ...wobbly.params, preset: "wobbly" });
  });
  it("drops the preset label when the parameters do not match it", () => {
    expect(decodeStudioState("preset=wobbly&k=500")).toMatchObject({ stiffness: 500, damping: 5, preset: null });
    expect(decodeStudioState("k=500").preset).toBeNull();
  });
});

describe("clamping", () => {
  it("clamps out-of-range numbers", () => {
    const hi = decodeStudioState("k=1e9&c=1e9&m=1e9&bez=5_99_-3_-99&n=500&gap=99999");
    expect(hi.stiffness).toBe(LIMITS.stiffness[1]);
    expect(hi.damping).toBe(LIMITS.damping[1]);
    expect(hi.mass).toBe(LIMITS.mass[1]);
    expect(hi.compare.bezier).toEqual({ x1: 1, y1: 4, x2: 0, y2: -4 });
    expect(hi.choreography).toMatchObject({ count: 12, staggerMs: 250 });
    const lo = decodeStudioState("k=-5&c=-5&m=0&n=-1&gap=-10");
    expect(lo).toMatchObject({ stiffness: 1, damping: 0, mass: 0.2 });
    expect(lo.choreography).toMatchObject({ count: 4, staggerMs: 0 });
  });
  it("bounds k/m and c/m so the live integrator stays stable", () => {
    const s = decodeStudioState("k=20000&c=1600&m=0.2");
    expect(s.stiffness / s.mass).toBeLessThanOrEqual(LIMITS.stiffnessPerMass);
    expect(s.damping / s.mass).toBeLessThanOrEqual(LIMITS.dampingPerMass);
  });
  it("rounds fractional counts", () => {
    expect(decodeStudioState("n=6.6").choreography.count).toBe(7);
  });
});

describe("hostile input", () => {
  it("rejects anything that is not a plain finite decimal", () => {
    const d = defaultStudioState();
    for (const bad of ["NaN", "Infinity", "-Infinity", "1e999", "0x10", "", "12px", "null", "1,5", "%00"]) {
      const s = decodeStudioState(`k=${bad}&c=${bad}&m=${bad}&n=${bad}&gap=${bad}&bez=0.1_${bad}_0.2_1`);
      expect(s).toEqual({ ...d, preset: null });
    }
    for (const bad of ["0.1_0.2_0.3", "0.1_0.2_0.3_0.4_0.5", "a_b_c_d"]) expect(decodeStudioState(`bez=${bad}`)).toEqual(d);
  });
  it("never lets markup or prototype keys through", () => {
    const xss = encodeURIComponent('"><script>alert(1)</script>');
    const s = decodeStudioState(`tab=${xss}&theme=${xss}&preset=${xss}&cmp=${xss}&vs=${xss}&seq=${xss}&dir=${xss}`);
    expect(s).toEqual(defaultStudioState());
    expect(decodeStudioState("preset=__proto__&vs=constructor&tab=toString&__proto__=1")).toEqual(defaultStudioState());
  });
  it("survives malformed encoding, noise and oversized strings", () => {
    for (const raw of ["%", "%E0%A4%A", "&&&===", "????", "\u0000\uffff", `tab=compare&x=${"a".repeat(5000)}`]) {
      expect(decodeStudioState(raw)).toEqual(defaultStudioState());
    }
  });
});
