import { describe, expect, it } from "vitest";
import { FLICK_DIRECTIONS, nextTabIndex, shouldAnimate } from "../src/engine/a11y";
import { createFlip, evaluateFlip } from "../src/engine/flip";

describe("tablist keyboard navigation", () => {
  it("moves right and left with wrap-around", () => {
    expect(nextTabIndex(0, "ArrowRight", 3)).toBe(1);
    expect(nextTabIndex(2, "ArrowRight", 3)).toBe(0);
    expect(nextTabIndex(0, "ArrowLeft", 3)).toBe(2);
    expect(nextTabIndex(1, "ArrowLeft", 3)).toBe(0);
  });
  it("jumps to the ends with Home and End", () => {
    expect(nextTabIndex(2, "Home", 3)).toBe(0);
    expect(nextTabIndex(0, "End", 3)).toBe(2);
  });
  it("ignores other keys", () => {
    expect(nextTabIndex(1, "Enter", 3)).toBeNull();
    expect(nextTabIndex(1, "ArrowDown", 3)).toBeNull();
    expect(nextTabIndex(0, "ArrowRight", 0)).toBeNull();
  });
});

describe("keyboard flick impulses", () => {
  it("offers NE, NW, SE and SW with correct screen directions", () => {
    expect(FLICK_DIRECTIONS.map((f) => f.id)).toEqual(["NE", "NW", "SE", "SW"]);
    for (const f of FLICK_DIRECTIONS) {
      expect(Math.sign(f.dx)).toBe(f.id.includes("E") ? 1 : -1);
      expect(Math.sign(f.dy)).toBe(f.id.includes("S") ? 1 : -1); // screen y grows downward
      expect(f.label.toLowerCase()).toContain("flick");
    }
  });
});

describe("reduced motion policy", () => {
  it("animates only when reduced motion is not preferred", () => {
    expect(shouldAnimate(false)).toBe(true);
    expect(shouldAnimate(true)).toBe(false);
  });
  it("a FLIP evaluated at its settling horizon is already at Last (instant settle target)", () => {
    const last = { x: 10, y: 10, width: 300, height: 200 };
    const st = createFlip({ x: 0, y: 0, width: 100, height: 100 }, last, { stiffness: 260, damping: 30, mass: 1 });
    const f = evaluateFlip(st, 30);
    expect(f.rect.x).toBeCloseTo(last.x, 6);
    expect(f.rect.height).toBeCloseTo(last.height, 6);
  });
});
