/**
 * Multi-spring choreography: staggered sequences of independent springs
 * (closed form) and chains of springs that follow each other (RK4).
 */

import { assertParams, computeSettlingTime, evaluateSpring, type SpringParams } from "./spring";

export type StaggerDirection = "forward" | "reverse" | "center-out" | "edges-in";

export const STAGGER_DIRECTIONS: readonly StaggerDirection[] = ["forward", "reverse", "center-out", "edges-in"];

export const MIN_ITEMS = 2;
export const MAX_ITEMS = 16;

function assertCount(count: number): void {
  if (!Number.isInteger(count) || count < MIN_ITEMS || count > MAX_ITEMS) {
    throw new RangeError(`count must be an integer between ${MIN_ITEMS} and ${MAX_ITEMS}`);
  }
}

/** Launch rank of item i: how many stagger intervals it waits. Symmetric items share a rank. */
export function staggerRank(index: number, count: number, direction: StaggerDirection): number {
  const fromEdge = Math.min(index, count - 1 - index);
  switch (direction) {
    case "forward":
      return index;
    case "reverse":
      return count - 1 - index;
    case "center-out":
      return Math.floor((count - 1) / 2) - fromEdge;
    case "edges-in":
      return fromEdge;
  }
}

export interface StaggerConfig {
  count: number;
  staggerMs: number;
  direction: StaggerDirection;
  params: SpringParams;
}

/** Everything about a sequence that does not depend on t, so a frame costs one closed-form evaluation per item. */
export interface StaggerPlan extends StaggerConfig {
  delays: number[];
  /** Settling time of a single item, in seconds (Infinity when undamped). */
  itemSettling: number;
  /** Last delay plus the item settling time. */
  totalSettling: number;
}

export function createStaggerPlan(config: StaggerConfig): StaggerPlan {
  assertCount(config.count);
  assertParams(config.params);
  if (!Number.isFinite(config.staggerMs) || config.staggerMs < 0) throw new RangeError("staggerMs must be a finite number >= 0");
  const delays = Array.from({ length: config.count }, (_, i) => (staggerRank(i, config.count, config.direction) * config.staggerMs) / 1000);
  const itemSettling = computeSettlingTime(config.params, { x: 0, v: 0 }, 1);
  return { ...config, params: { ...config.params }, delays, itemSettling, totalSettling: Math.max(...delays) + itemSettling };
}

export interface StaggerItem {
  index: number;
  delaySec: number;
  position: number;
  velocity: number;
  settled: boolean;
}

export interface StaggerFrame {
  items: StaggerItem[];
  /** Mechanical energy of all items. Items still waiting hold their full ½k. */
  energy: number;
  /** Total sequence settling time, in seconds. */
  totalSettling: number;
  settled: boolean;
}

/** State of every item in a 0 -> 1 sequence at time t (seconds). */
export function evaluateStaggerSequence(plan: StaggerPlan, t: number): StaggerFrame {
  let energy = 0;
  const items = plan.delays.map((delaySec, index): StaggerItem => {
    const local = t - delaySec;
    const s = evaluateSpring(plan.params, { x: 0, v: 0 }, 1, Math.max(0, local));
    energy += s.energy;
    return { index, delaySec, position: s.x, velocity: s.v, settled: local >= plan.itemSettling };
  });
  return { items, energy, totalSettling: plan.totalSettling, settled: t >= plan.totalSettling };
}

/** Positions and velocities of the N chain masses. */
export interface SpringChainState {
  x: number[];
  v: number[];
}

/** A chain at rest with every mass at `position`. */
export function createSpringChain(count: number, position = 0): SpringChainState {
  assertCount(count);
  if (!Number.isFinite(position)) throw new RangeError("position must be finite");
  return { x: new Array<number>(count).fill(position), v: new Array<number>(count).fill(0) };
}

/**
 * One RK4 step of the coupled 2N-state system
 *
 *   m·x_i'' = -c·x_i' - k·(x_i - x_(i-1)),   x_(-1) = target
 *
 * The coupling is one-way: a follower reads its leader's live position at every
 * RK4 stage but does not pull back on it.
 */
export function stepSpringChain(p: SpringParams, state: SpringChainState, target: number, dt: number): SpringChainState {
  assertParams(p);
  const n = state.x.length;
  const { x: x0, v: v0 } = state;
  const x = x0.slice();
  const v = v0.slice();
  const sx = new Array<number>(n).fill(0);
  const sv = new Array<number>(n).fill(0);
  for (let stage = 0; stage < 4; stage++) {
    const weight = stage === 0 || stage === 3 ? 1 : 2;
    const ahead = stage === 2 ? dt : 0.5 * dt;
    let leader = target;
    for (let i = 0; i < n; i++) {
      const xi = x[i]!;
      const vi = v[i]!;
      const a = (-p.damping * vi - p.stiffness * (xi - leader)) / p.mass;
      leader = xi;
      sx[i]! += weight * vi;
      sv[i]! += weight * a;
      if (stage < 3) {
        x[i] = x0[i]! + ahead * vi;
        v[i] = v0[i]! + ahead * a;
      }
    }
  }
  return {
    x: x0.map((xi, i) => xi + (dt / 6) * sx[i]!),
    v: v0.map((vi, i) => vi + (dt / 6) * sv[i]!),
  };
}

/**
 * Sub-step for the chain: 1/480 s, or shorter for fast springs. The chain matrix is
 * block triangular, so its eigenvalues are those of one spring, bounded by
 * c/m + ω0; keeping h·|λ| <= 1 is well inside RK4's stability region.
 */
export function chainStep(p: SpringParams): number {
  return Math.min(1 / 480, 1 / (p.damping / p.mass + Math.sqrt(p.stiffness / p.mass)));
}

/** Advance by dt in sub-steps no longer than maxStep, independent of the frame rate. */
export function advanceSpringChain(p: SpringParams, state: SpringChainState, target: number, dt: number, maxStep = chainStep(p)): SpringChainState {
  if (!(dt >= 0) || !(maxStep > 0)) throw new RangeError("dt must be >= 0 and maxStep > 0");
  const n = Math.ceil(dt / maxStep - 1e-9);
  let s = state;
  for (let i = 0; i < n; i++) s = stepSpringChain(p, s, target, dt / n);
  return s;
}

export interface SpringChainEnergy {
  kinetic: number;
  potential: number;
  total: number;
}

/**
 * Σ ½m·v_i² + Σ ½k·(x_i - x_(i-1))². Because followers are driven one-way, this
 * is not monotone: it can rise while motion travels down the chain. With
 * positive damping it still decays to zero.
 */
export function evaluateSpringChainEnergy(p: SpringParams, state: SpringChainState, target: number): SpringChainEnergy {
  assertParams(p);
  let kinetic = 0;
  let potential = 0;
  let leader = target;
  for (let i = 0; i < state.x.length; i++) {
    const xi = state.x[i]!;
    kinetic += 0.5 * p.mass * state.v[i]! ** 2;
    potential += 0.5 * p.stiffness * (xi - leader) ** 2;
    leader = xi;
  }
  return { kinetic, potential, total: kinetic + potential };
}

/** True when every mass is within tol of the target and slower than tol·ω0. */
export function isSpringChainSettled(p: SpringParams, state: SpringChainState, target: number, tol = 1e-3): boolean {
  const vtol = tol * Math.sqrt(p.stiffness / p.mass);
  return state.x.every((xi, i) => Math.abs(xi - target) <= tol && Math.abs(state.v[i]!) <= vtol);
}

export interface SpringChainForecast {
  samples: Array<{ t: number; x: number[] }>;
  /** Time after which every mass stays settled, or Infinity if that is not reached within maxTime. */
  settling: number;
  min: number;
  max: number;
}

/** Simulate ahead from a state to draw a timeline and find the settling time. */
export function forecastSpringChain(p: SpringParams, state: SpringChainState, target: number, maxTime = 20): SpringChainForecast {
  const HZ = 60;
  const total = Math.round(maxTime * HZ);
  const samples = [{ t: 0, x: state.x.slice() }];
  let s = state;
  let min = Math.min(target, ...s.x);
  let max = Math.max(target, ...s.x);
  let calmSince = isSpringChainSettled(p, s, target) ? 0 : -1;
  for (let i = 1; i <= total; i++) {
    s = advanceSpringChain(p, s, target, 1 / HZ);
    samples.push({ t: i / HZ, x: s.x });
    min = Math.min(min, ...s.x);
    max = Math.max(max, ...s.x);
    if (!isSpringChainSettled(p, s, target)) calmSince = -1;
    else if (calmSince < 0) calmSince = i;
    // One period of calm for every mass means nothing is left travelling down the chain.
    if (calmSince >= 0 && (i - calmSince) / HZ > (2 * Math.PI) / Math.sqrt(p.stiffness / p.mass)) break;
  }
  return { samples, settling: calmSince < 0 ? Infinity : calmSince / HZ, min, max };
}
