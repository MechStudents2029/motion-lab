import { describe, expect, it } from "vitest";
import { FLICK_DIRECTIONS, launchPhase, nextTabIndex, REDUCED_MOTION_NOTES, shouldAnimate, studioTabProps } from "../src/engine/a11y";
import { createSpringChain, createStaggerPlan, evaluateStaggerSequence, forecastSpringChain } from "../src/engine/choreography";
import { compareCurves } from "../src/engine/compare";
import { createFlip, evaluateFlip } from "../src/engine/flip";
import { STUDIO_TAB_IDS } from "../src/engine/urlState";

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

describe("five-tab studio tablist", () => {
  const press = (from: string, key: string) => STUDIO_TAB_IDS[nextTabIndex(STUDIO_TAB_IDS.indexOf(from as never), key, STUDIO_TAB_IDS.length)!];

  it("lists the tabs in order", () => {
    expect(STUDIO_TAB_IDS).toEqual(["oscillator", "throw", "flip", "compare", "choreography"]);
  });
  it("visits every tab with ArrowRight and ArrowLeft, wrapping at the ends", () => {
    let id: string = "oscillator";
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) seen.push((id = press(id, "ArrowRight")!));
    expect(seen).toEqual(["throw", "flip", "compare", "choreography", "oscillator"]);
    expect(press("oscillator", "ArrowLeft")).toBe("choreography");
    expect(press("choreography", "ArrowLeft")).toBe("compare");
  });
  it("jumps to Oscillator with Home and Choreography with End", () => {
    for (const id of STUDIO_TAB_IDS) {
      expect(press(id, "Home")).toBe("oscillator");
      expect(press(id, "End")).toBe("choreography");
    }
  });
  it("keeps exactly one tab selected and in the tab order", () => {
    for (const active of STUDIO_TAB_IDS) {
      const props = STUDIO_TAB_IDS.map((id) => studioTabProps(id, active));
      expect(props.filter((p) => p["aria-selected"]).map((p) => p.id)).toEqual([`studio-tab-${active}`]);
      expect(props.filter((p) => p.tabIndex === 0)).toHaveLength(1);
      expect(props.every((p) => p.role === "tab")).toBe(true);
    }
  });
  it("only points aria-controls at a panel that is in the document", () => {
    expect(studioTabProps("compare", "compare")["aria-controls"]).toBe("studio-panel-compare");
    expect(studioTabProps("compare", "flip")["aria-controls"]).toBeUndefined();
    expect(studioTabProps("oscillator", "flip", true)["aria-controls"]).toBe("studio-panel-oscillator");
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
  it("starts Compare and Choreography playback already finished", () => {
    expect(launchPhase(true)).toBe("done");
    expect(launchPhase(false)).toBe("running");
    for (const note of Object.values(REDUCED_MOTION_NOTES)) expect(note).toMatch(/^Reduced motion is on/);
  });
  it("the finished frame of a comparison, a wave and a chain is at the target", () => {
    const params = { stiffness: 300, damping: 12, mass: 1 };
    const end = compareCurves(params, { kind: "bezier", bezier: { x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 } }).samples.at(-1)!;
    expect(Math.abs(end.a - 1)).toBeLessThanOrEqual(1.01e-3);
    expect(end.b).toBe(1);
    const plan = createStaggerPlan({ count: 6, staggerMs: 60, direction: "edges-in", params });
    expect(evaluateStaggerSequence(plan, plan.totalSettling + 1e-9).settled).toBe(true);
    expect(forecastSpringChain(params, createSpringChain(6, 1), 1).settling).toBe(0);
  });
  it("a FLIP evaluated at its settling horizon is already at Last (instant settle target)", () => {
    const last = { x: 10, y: 10, width: 300, height: 200 };
    const st = createFlip({ x: 0, y: 0, width: 100, height: 100 }, last, { stiffness: 260, damping: 30, mass: 1 });
    const f = evaluateFlip(st, 30);
    expect(f.rect.x).toBeCloseTo(last.x, 6);
    expect(f.rect.height).toBeCloseTo(last.height, 6);
  });
});
