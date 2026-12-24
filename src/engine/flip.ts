/**
 * Shared-element FLIP layout engine: pure, deterministic, DOM-independent math.
 *
 * FLIP = First, Last, Invert, Play:
 *   1. First: measure the element's rect before the layout change.
 *   2. Last:  apply the layout change and measure the rect after it.
 *   3. Invert: apply a transform that makes the element at "Last" look like "First".
 *   4. Play:  animate that transform back to identity.
 *
 * Transform origin. Every transform here uses `transform-origin: 0 0` (top-left).
 * With origin top-left, the CSS transform `translate3d(dx, dy, 0) scale(sx, sy)`
 * maps a point p of the element to `last.origin + (dx, dy) + (sx, sy) ⊙ (p − last.origin)`,
 * so the inverted element occupies exactly the First rect when
 *
 *   dx = first.x − last.x,  dy = first.y − last.y,
 *   sx = first.width / last.width,  sy = first.height / last.height.
 *
 * With a centre origin the translation would need an extra ½·(1 − s)·size term;
 * the top-left origin keeps the invert a direct function of the rect deltas.
 *
 * Playback interpolates the *visual rect* (x, y, width, height) with four
 * independent closed-form springs from First to Last. Because the springs are
 * evaluated analytically, interrupting a transition mid-flight can capture the
 * exact visual rect and its exact velocity and relaunch from there.
 */

import { Spring2D, type Spring2DState } from "./gesture";
import { computeSettlingTime, evaluateSpring, type SettlingOptions, type SpringParams } from "./spring";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlipInvert {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}

/** Rect velocity: d(x, y, width, height)/dt in px/s. */
export interface RectVelocity {
  vx: number;
  vy: number;
  vw: number;
  vh: number;
}

export const ZERO_RECT_VELOCITY: RectVelocity = { vx: 0, vy: 0, vw: 0, vh: 0 };

function assertRect(r: Rect, name: string): void {
  for (const k of ["x", "y", "width", "height"] as const) {
    if (!Number.isFinite(r[k])) throw new RangeError(`${name}.${k} must be finite`);
  }
  if (r.width <= 0 || r.height <= 0) throw new RangeError(`${name} must have positive width and height`);
}

/**
 * Invert step. Returns the transform (top-left origin) that maps the Last rect
 * onto the First rect.
 */
export function invertRect(first: Rect, last: Rect): FlipInvert {
  assertRect(first, "first");
  assertRect(last, "last");
  return {
    dx: first.x - last.x,
    dy: first.y - last.y,
    sx: first.width / last.width,
    sy: first.height / last.height,
  };
}

/** Apply an inverted transform (top-left origin) to the Last rect; returns the visual rect. */
export function applyInvert(last: Rect, inv: FlipInvert): Rect {
  return { x: last.x + inv.dx, y: last.y + inv.dy, width: last.width * inv.sx, height: last.height * inv.sy };
}

/**
 * A FLIP transition in progress. The visual rect springs from `from` (with
 * initial velocity `velocity`) to `last`. `t0` is the clock time at which this
 * segment started, so callers can pass a shared absolute clock.
 */
export interface FlipState {
  from: Rect;
  last: Rect;
  velocity: RectVelocity;
  params: SpringParams;
  t0: number;
  /** Resting corner radius of the element, in px (used for scale compensation). */
  radius: number;
}

export function createFlip(first: Rect, last: Rect, params: SpringParams, opts: { velocity?: RectVelocity; t0?: number; radius?: number } = {}): FlipState {
  assertRect(first, "first");
  assertRect(last, "last");
  return {
    from: { ...first },
    last: { ...last },
    velocity: { ...(opts.velocity ?? ZERO_RECT_VELOCITY) },
    params: { ...params },
    t0: opts.t0 ?? 0,
    radius: opts.radius ?? 0,
  };
}

export interface FlipFrame {
  /** Interpolated visual rect at time t. */
  rect: Rect;
  /** Instantaneous rect velocity at time t. */
  velocity: RectVelocity;
  invert: FlipInvert;
  /** CSS transform string, to be used with `transform-origin: 0 0`. */
  transform: string;
  /** Scale-compensated border-radius components (see {@link compensateRadius}). */
  borderRadius: { rx: number; ry: number };
  /** CSS border-radius value `rx / ry`, or a uniform value when rx = ry. */
  borderRadiusCss: string;
}

function rectSprings(state: FlipState, tau: number) {
  const { from, last, velocity: v, params } = state;
  const x = evaluateSpring(params, { x: from.x, v: v.vx }, last.x, tau);
  const y = evaluateSpring(params, { x: from.y, v: v.vy }, last.y, tau);
  const w = evaluateSpring(params, { x: from.width, v: v.vw }, last.width, tau);
  const h = evaluateSpring(params, { x: from.height, v: v.vh }, last.height, tau);
  return { x, y, w, h };
}

/**
 * Scale-compensated border radius. A corner radius r drawn on an element that is
 * then scaled by (sx, sy) appears as (r·sx, r·sy) on screen. To keep the
 * on-screen corner radius equal to `radius` throughout the morph, draw
 *
 *   rx = radius / sx,  ry = radius / sy.
 */
export function compensateRadius(radius: number, sx: number, sy: number): { rx: number; ry: number } {
  const safe = (s: number) => (Math.abs(s) < 1e-6 ? 1e-6 : s);
  return { rx: radius / safe(sx), ry: radius / safe(sy) };
}

function r3(n: number): number {
  return Number(n.toFixed(4));
}

/** Evaluate the FLIP transition at absolute clock time t. */
export function evaluateFlip(state: FlipState, t: number): FlipFrame {
  const tau = Math.max(0, t - state.t0);
  const s = rectSprings(state, tau);
  // Guard against degenerate widths if an underdamped size spring undershoots below zero.
  const rect: Rect = {
    x: s.x.x,
    y: s.y.x,
    width: Math.max(1e-3, s.w.x),
    height: Math.max(1e-3, s.h.x),
  };
  const invert = invertRect(rect, state.last);
  const borderRadius = compensateRadius(state.radius, invert.sx, invert.sy);
  const uniform = Math.abs(borderRadius.rx - borderRadius.ry) < 1e-9;
  return {
    rect,
    velocity: { vx: s.x.v, vy: s.y.v, vw: s.w.v, vh: s.h.v },
    invert,
    transform: `translate3d(${r3(invert.dx)}px, ${r3(invert.dy)}px, 0) scale(${r3(invert.sx)}, ${r3(invert.sy)})`,
    borderRadius,
    borderRadiusCss: uniform ? `${r3(borderRadius.rx)}px` : `${r3(borderRadius.rx)}px / ${r3(borderRadius.ry)}px`,
  };
}

/**
 * Mid-flight interruption. At absolute time t, capture the current visual rect
 * and its instantaneous velocity, then start a new transition toward `nextLast`.
 * The returned state's evaluation at t equals the previous evaluation at t in
 * both rect and velocity (C1 continuity).
 */
export function retargetFlip(current: FlipState, t: number, nextLast: Rect, springParams: SpringParams = current.params): FlipState {
  assertRect(nextLast, "nextLast");
  const f = evaluateFlip(current, t);
  return {
    from: { ...f.rect },
    last: { ...nextLast },
    velocity: { ...f.velocity },
    params: { ...springParams },
    t0: t,
    radius: current.radius,
  };
}

/** Time (absolute clock) after which every rect component has settled at `last`. */
export function flipSettlingTime(state: FlipState, opts: SettlingOptions = {}): number {
  const { from, last, velocity: v, params } = state;
  const ts = [
    computeSettlingTime(params, { x: from.x, v: v.vx }, last.x, opts),
    computeSettlingTime(params, { x: from.y, v: v.vy }, last.y, opts),
    computeSettlingTime(params, { x: from.width, v: v.vw }, last.width, opts),
    computeSettlingTime(params, { x: from.height, v: v.vh }, last.height, opts),
  ];
  return state.t0 + Math.max(...ts);
}

/** Convenience: 2D spring for the rect's position only (used by overlays / tests). */
export function positionSpring(state: FlipState): Spring2D {
  const init: Spring2DState = { x: state.from.x, y: state.from.y, vx: state.velocity.vx, vy: state.velocity.vy };
  return new Spring2D(state.params, { x: state.last.x, y: state.last.y }, init);
}
