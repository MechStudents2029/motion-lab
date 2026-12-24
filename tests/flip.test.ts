import { describe, expect, it } from "vitest";
import {
  applyInvert,
  compensateRadius,
  createFlip,
  evaluateFlip,
  flipSettlingTime,
  invertRect,
  retargetFlip,
  type Rect,
} from "../src/engine/flip";
import type { SpringParams } from "../src/engine/spring";

const spring: SpringParams = { stiffness: 260, damping: 30, mass: 1 };
const bouncy: SpringParams = { stiffness: 300, damping: 12, mass: 1 };

const first: Rect = { x: 20, y: 40, width: 200, height: 100 };
const last: Rect = { x: 300, y: 10, width: 120, height: 260 };

const closeRect = (a: Rect, b: Rect, d = 9) => {
  expect(a.x).toBeCloseTo(b.x, d);
  expect(a.y).toBeCloseTo(b.y, d);
  expect(a.width).toBeCloseTo(b.width, d);
  expect(a.height).toBeCloseTo(b.height, d);
};

describe("invertRect", () => {
  it("maps Last onto First with a top-left origin", () => {
    const inv = invertRect(first, last);
    expect(inv.dx).toBe(first.x - last.x);
    expect(inv.dy).toBe(first.y - last.y);
    expect(inv.sx).toBeCloseTo(200 / 120, 12);
    expect(inv.sy).toBeCloseTo(100 / 260, 12);
    closeRect(applyInvert(last, inv), first, 12);
  });

  it("is identity when First equals Last", () => {
    expect(invertRect(first, first)).toEqual({ dx: 0, dy: 0, sx: 1, sy: 1 });
  });

  it("rejects degenerate rects", () => {
    expect(() => invertRect(first, { ...last, width: 0 })).toThrow(RangeError);
  });
});

describe("evaluateFlip", () => {
  it("equals First at t = 0 and Last as t → ∞", () => {
    const st = createFlip(first, last, spring, { radius: 10 });
    const f0 = evaluateFlip(st, 0);
    closeRect(f0.rect, first, 12);
    expect(f0.transform).toBe(`translate3d(${first.x - last.x}px, ${first.y - last.y}px, 0) scale(${Number((200 / 120).toFixed(4))}, ${Number((100 / 260).toFixed(4))})`);
    const fEnd = evaluateFlip(st, 30);
    closeRect(fEnd.rect, last, 6);
    expect(fEnd.invert.sx).toBeCloseTo(1, 6);
    expect(fEnd.transform).toBe("translate3d(0px, 0px, 0) scale(1, 1)");
  });

  it("visual rect equals Last transformed by the invert", () => {
    const st = createFlip(first, last, bouncy);
    for (const t of [0.05, 0.2, 0.6]) {
      const f = evaluateFlip(st, t);
      closeRect(applyInvert(last, f.invert), f.rect, 9);
    }
  });

  it("reports settling time", () => {
    const st = createFlip(first, last, spring);
    const ts = flipSettlingTime(st);
    expect(ts).toBeGreaterThan(0);
    expect(Number.isFinite(ts)).toBe(true);
  });
});

describe("border-radius compensation", () => {
  it("divides the radius by the current scale so on-screen corners stay constant", () => {
    const r = compensateRadius(10, 2, 0.5);
    expect(r).toEqual({ rx: 5, ry: 20 });
    expect(r.rx * 2).toBeCloseTo(10, 12);
    expect(r.ry * 0.5).toBeCloseTo(10, 12);
  });

  it("keeps the rendered radius constant through the morph", () => {
    const st = createFlip(first, last, spring, { radius: 12 });
    for (const t of [0, 0.1, 0.3, 0.8, 5]) {
      const f = evaluateFlip(st, t);
      expect(f.borderRadius.rx * f.invert.sx).toBeCloseTo(12, 9);
      expect(f.borderRadius.ry * f.invert.sy).toBeCloseTo(12, 9);
    }
  });
});

describe("mid-flight retargeting", () => {
  it("preserves rect and velocity at the interruption instant (C1)", () => {
    const st = createFlip(first, last, bouncy, { radius: 10 });
    const ti = 0.18;
    const before = evaluateFlip(st, ti);
    const next: Rect = { x: 50, y: 320, width: 400, height: 90 };
    const rt = retargetFlip(st, ti, next);
    const after = evaluateFlip(rt, ti);
    closeRect(after.rect, before.rect, 12);
    for (const k of ["vx", "vy", "vw", "vh"] as const) expect(after.velocity[k]).toBeCloseTo(before.velocity[k], 12);
    // Velocity continuity from finite differences across the interruption.
    const h = 1e-6;
    // One-sided derivatives: slope approaching ti from the left (old segment) and leaving ti to the right (new segment).
    const b0 = evaluateFlip(st, ti - h).rect;
    const b1 = evaluateFlip(st, ti).rect;
    const a0 = evaluateFlip(rt, ti).rect;
    const a1 = evaluateFlip(rt, ti + h).rect;
    expect((b1.x - b0.x) / h).toBeCloseTo((a1.x - a0.x) / h, 0);
    expect((b1.width - b0.width) / h).toBeCloseTo((a1.width - a0.width) / h, 0);
    expect((a1.x - a0.x) / h).toBeCloseTo(before.velocity.vx, 0);
    closeRect(evaluateFlip(rt, ti + 30).rect, next, 6);
    expect(rt.radius).toBe(10);
  });

  it("survives chained interruptions and parameter changes", () => {
    let st = createFlip(first, last, spring);
    const targets: Rect[] = [
      { x: 0, y: 0, width: 300, height: 80 },
      { x: 90, y: 200, width: 150, height: 150 },
      first,
    ];
    let t = 0;
    for (const tg of targets) {
      t += 0.07;
      const before = evaluateFlip(st, t);
      st = retargetFlip(st, t, tg, bouncy);
      const after = evaluateFlip(st, t);
      closeRect(after.rect, before.rect, 12);
      expect(after.velocity.vy).toBeCloseTo(before.velocity.vy, 12);
    }
    closeRect(evaluateFlip(st, t + 30).rect, first, 6);
  });

  it("carries an explicit initial velocity", () => {
    const st = createFlip(first, last, spring, { velocity: { vx: 500, vy: 0, vw: 0, vh: 0 } });
    expect(evaluateFlip(st, 0).velocity.vx).toBeCloseTo(500, 12);
  });
});
