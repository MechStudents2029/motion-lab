import { describe, expect, it } from "vitest";
import { PRESETS, getPreset } from "../src/engine/presets";
import { derive } from "../src/engine/spring";

describe("presets", () => {
  it("ships eight presets with unique ids", () => {
    expect(PRESETS).toHaveLength(8);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(8);
  });
  it("every preset has valid physical parameters, description and use cases", () => {
    for (const p of PRESETS) {
      expect(() => derive(p.params)).not.toThrow();
      expect(p.description.length).toBeGreaterThan(10);
      expect(p.useCases.length).toBeGreaterThan(0);
    }
  });
  it("covers underdamped, critically damped and overdamped behaviour", () => {
    const regimes = new Set(PRESETS.map((p) => derive(p.params).regime));
    expect(regimes.has("underdamped")).toBe(true);
    expect(regimes.has("critically-damped")).toBe(true);
    expect(regimes.has("overdamped")).toBe(true);
  });
  it("orders bouncier presets at lower damping ratios", () => {
    expect(derive(getPreset("wobbly")!.params).zeta).toBeLessThan(derive(getPreset("bouncy")!.params).zeta);
    expect(derive(getPreset("bouncy")!.params).zeta).toBeLessThan(derive(getPreset("snappy")!.params).zeta);
  });
  it("looks up by id", () => {
    expect(getPreset("stiff")?.name).toBe("Stiff");
    expect(getPreset("nope")).toBeUndefined();
  });
});
