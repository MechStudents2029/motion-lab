/**
 * Small, DOM-free accessibility helpers shared by the studio UI.
 */

export type TabKey = "ArrowRight" | "ArrowLeft" | "Home" | "End";

/**
 * Roving-tabindex keyboard model for a horizontal tablist (WAI-ARIA tabs pattern,
 * automatic activation): Left/Right move with wrap-around, Home/End jump to the ends.
 * Returns the next index, or null when the key is not a tab navigation key.
 */
export function nextTabIndex(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** Diagonal flick impulses offered to keyboard users, in the order they are presented. */
export const FLICK_DIRECTIONS: ReadonlyArray<{ id: "NE" | "NW" | "SE" | "SW"; dx: number; dy: number; label: string }> = [
  { id: "NE", dx: 1, dy: -1, label: "Flick north-east" },
  { id: "NW", dx: -1, dy: -1, label: "Flick north-west" },
  { id: "SE", dx: 1, dy: 1, label: "Flick south-east" },
  { id: "SW", dx: -1, dy: 1, label: "Flick south-west" },
];

/**
 * Motion policy: animate unless the user prefers reduced motion. Reduced motion
 * resolves transitions instantly at their destination instead of springing.
 */
export function shouldAnimate(prefersReducedMotion: boolean): boolean {
  return !prefersReducedMotion;
}

/**
 * ARIA attributes for one studio tab: roving tabindex, and `aria-controls` only
 * while the panel it names is in the document.
 */
export function studioTabProps(id: string, active: string, panelMounted = id === active) {
  return {
    id: `studio-tab-${id}`,
    role: "tab",
    "aria-selected": id === active,
    "aria-controls": panelMounted ? `studio-panel-${id}` : undefined,
    tabIndex: id === active ? 0 : -1,
  } as const;
}

/** Where a triggered playback begins: on its first frame, or already at rest under reduced motion. */
export function launchPhase(prefersReducedMotion: boolean): "running" | "done" {
  return shouldAnimate(prefersReducedMotion) ? "running" : "done";
}

/** Notices shown while reduced motion is on, for the tabs that share this wording. */
export const REDUCED_MOTION_NOTES = {
  oscillator: "Reduced motion is on: the puck moves to its target instantly. The curves still show the full motion.",
  compare: "Reduced motion is on: both lanes move to their end state instantly. The curves and difference plot still show the full motion.",
  choreography: "Reduced motion is on: items move to their targets instantly. The timeline still shows the full motion.",
} as const;
