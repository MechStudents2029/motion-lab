/**
 * Shareable studio state as a query string. Pure functions: no window, no DOM.
 *
 * Decoding never throws. Unknown keys are ignored, enumerations must match a known
 * id, numbers must be plain decimals and are clamped, and anything else falls back
 * to the default for that field.
 */

import type { CubicBezier } from "./compare";
import { STAGGER_DIRECTIONS, type StaggerDirection } from "./choreography";
import { getPreset, PRESETS } from "./presets";

export const STUDIO_TAB_IDS = ["oscillator", "throw", "flip", "compare", "choreography"] as const;
export type StudioTab = (typeof STUDIO_TAB_IDS)[number];

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const COMPARE_MODES = ["preset", "bezier"] as const;
export interface CompareConfig {
  mode: (typeof COMPARE_MODES)[number];
  /** Spring preset id raced against the active spring in "preset" mode. */
  preset: string;
  /** Curve raced against the active spring in "bezier" mode. */
  bezier: CubicBezier;
}

export const CHOREOGRAPHY_MODES = ["stagger", "chain"] as const;
export interface ChoreographyConfig {
  mode: (typeof CHOREOGRAPHY_MODES)[number];
  count: number;
  staggerMs: number;
  direction: StaggerDirection;
}

export interface StudioState {
  tab: StudioTab;
  theme: Theme;
  stiffness: number;
  damping: number;
  mass: number;
  /** Active preset id, or null for custom parameters. */
  preset: string | null;
  compare: CompareConfig;
  choreography: ChoreographyConfig;
}

export const LIMITS = {
  stiffness: [1, 20000],
  damping: [0, 1600],
  mass: [0.2, 5],
  /** k/m and c/m bounds keep the 480 Hz RK4 stage stable for any link. */
  stiffnessPerMass: 6000,
  dampingPerMass: 600,
  bezierX: [0, 1],
  bezierY: [-4, 4],
  count: [4, 12],
  staggerMs: [0, 250],
} as const;

/** Longer query strings are not something this app produced. */
const MAX_LENGTH = 2048;
const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

export function defaultStudioState(): StudioState {
  const preset = PRESETS[0]!;
  return {
    tab: "oscillator",
    theme: "light",
    ...preset.params,
    preset: preset.id,
    compare: { mode: "bezier", preset: "bouncy", bezier: { x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 } },
    choreography: { mode: "stagger", count: 8, staggerMs: 60, direction: "forward" },
  };
}

/** Four decimals: far below a slider step, and it keeps links short. */
function num(n: number): string {
  return String(Number(n.toFixed(4)));
}

/** Query string without the leading "?". */
export function encodeStudioState(state: StudioState): string {
  const { compare, choreography: ch } = state;
  const q = new URLSearchParams();
  q.set("tab", state.tab);
  q.set("theme", state.theme);
  q.set("k", num(state.stiffness));
  q.set("c", num(state.damping));
  q.set("m", num(state.mass));
  if (state.preset !== null) q.set("preset", state.preset);
  q.set("cmp", compare.mode);
  q.set("vs", compare.preset);
  q.set("bez", [compare.bezier.x1, compare.bezier.y1, compare.bezier.x2, compare.bezier.y2].map(num).join("_"));
  q.set("seq", ch.mode);
  q.set("n", num(ch.count));
  q.set("gap", num(ch.staggerMs));
  q.set("dir", ch.direction);
  return q.toString();
}

function parseNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || !DECIMAL.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function clampTo(n: number, [lo, hi]: readonly [number, number]): number {
  return Math.min(hi, Math.max(lo, n));
}

function oneOf<T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.find((v) => v === raw) ?? fallback;
}

function parseBezier(raw: string | null): CubicBezier | null {
  const parts = raw?.split("_").map(parseNumber) ?? [];
  const [x1, y1, x2, y2] = parts;
  if (parts.length !== 4 || x1 == null || y1 == null || x2 == null || y2 == null) return null;
  return {
    x1: clampTo(x1, LIMITS.bezierX),
    y1: clampTo(y1, LIMITS.bezierY),
    x2: clampTo(x2, LIMITS.bezierX),
    y2: clampTo(y2, LIMITS.bezierY),
  };
}

/** Parse a query string, with or without the leading "?". */
export function decodeStudioState(search: string): StudioState {
  const d = defaultStudioState();
  if (typeof search !== "string" || search.length > MAX_LENGTH) return d;
  const q = new URLSearchParams(search);
  const number = (key: string, limits: readonly [number, number], fallback: number) => {
    const n = parseNumber(q.get(key));
    return n === null ? fallback : clampTo(n, limits);
  };

  // A preset supplies any parameter the link leaves out.
  const named = getPreset(q.get("preset") ?? "");
  const base = named?.params ?? d;
  const mass = number("m", LIMITS.mass, base.mass);
  const stiffness = Math.min(number("k", LIMITS.stiffness, base.stiffness), LIMITS.stiffnessPerMass * mass);
  const damping = Math.min(number("c", LIMITS.damping, base.damping), LIMITS.dampingPerMass * mass);
  // Only claim a preset when the parameters really are that preset's.
  const matches = (p: { stiffness: number; damping: number; mass: number }) => p.stiffness === stiffness && p.damping === damping && p.mass === mass;
  const claimed = named ?? (q.has("k") || q.has("c") || q.has("m") ? undefined : PRESETS[0]);

  return {
    tab: oneOf(q.get("tab"), STUDIO_TAB_IDS, d.tab),
    theme: oneOf(q.get("theme"), THEMES, d.theme),
    stiffness,
    damping,
    mass,
    preset: claimed && matches(claimed.params) ? claimed.id : null,
    compare: {
      mode: oneOf(q.get("cmp"), COMPARE_MODES, d.compare.mode),
      preset: getPreset(q.get("vs") ?? "")?.id ?? d.compare.preset,
      bezier: parseBezier(q.get("bez")) ?? d.compare.bezier,
    },
    choreography: {
      mode: oneOf(q.get("seq"), CHOREOGRAPHY_MODES, d.choreography.mode),
      count: Math.round(number("n", LIMITS.count, d.choreography.count)),
      staggerMs: number("gap", LIMITS.staggerMs, d.choreography.staggerMs),
      direction: oneOf(q.get("dir"), STAGGER_DIRECTIONS, d.choreography.direction),
    },
  };
}
