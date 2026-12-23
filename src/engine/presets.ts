import type { SpringParams } from "./spring";

export interface SpringPreset {
  id: string;
  name: string;
  params: SpringParams;
  description: string;
  useCases: string[];
}

/**
 * Eight presets tuned from the physics: the damping ratio ζ sets the character
 * (overshoot ≈ exp(-π ζ / sqrt(1 - ζ²))) and ω0 = sqrt(k/m) sets the speed.
 */
export const PRESETS: readonly SpringPreset[] = [
  {
    id: "snappy",
    name: "Snappy",
    params: { stiffness: 420, damping: 32, mass: 1 },
    description: "Fast response with a barely perceptible settle; ζ ≈ 0.78 keeps it crisp without a visible bounce.",
    useCases: ["Button press feedback", "Toggle switches", "Tab indicator slides"],
  },
  {
    id: "gentle",
    name: "Gentle",
    params: { stiffness: 120, damping: 20, mass: 1 },
    description: "Moderate speed, near-critical damping (ζ ≈ 0.91) for calm, unhurried motion.",
    useCases: ["Card expansion", "Content fade-and-slide", "Accordion panels"],
  },
  {
    id: "bouncy",
    name: "Bouncy",
    params: { stiffness: 300, damping: 12, mass: 1 },
    description: "Lightly damped (ζ ≈ 0.35) with a clear overshoot and one or two visible rebounds.",
    useCases: ["Playful badges", "Like / favourite pop", "Success confirmations"],
  },
  {
    id: "wobbly",
    name: "Wobbly",
    params: { stiffness: 180, damping: 5, mass: 1 },
    description: "Very lightly damped (ζ ≈ 0.19); several oscillations before settling.",
    useCases: ["Attention nudges", "Empty-state illustrations", "Game UI flourishes"],
  },
  {
    id: "stiff",
    name: "Stiff",
    params: { stiffness: 900, damping: 60, mass: 1 },
    description: "High natural frequency, critically damped (ζ = 1): arrives quickly with no overshoot.",
    useCases: ["Drag release snapping", "Cursor followers", "Slider thumbs"],
  },
  {
    id: "molasses",
    name: "Molasses",
    params: { stiffness: 60, damping: 22, mass: 1.4 },
    description: "Slow and overdamped (ζ ≈ 1.2); heavy, deliberate easing into place.",
    useCases: ["Large hero transitions", "Parallax layers", "Ambient background motion"],
  },
  {
    id: "ios-sheet",
    name: "iOS Sheet",
    params: { stiffness: 260, damping: 30, mass: 1 },
    description: "Sheet-style motion: response near half a second with ζ ≈ 0.93, so it glides in and stops cleanly.",
    useCases: ["Bottom sheets", "Modal presentations", "Drawer open / close"],
  },
  {
    id: "magnetic",
    name: "Magnetic",
    params: { stiffness: 520, damping: 26, mass: 0.9 },
    description: "Quick pull toward the target (ζ ≈ 0.60) with a small overshoot, like a magnet catching.",
    useCases: ["Magnetic buttons", "Snap-to-grid", "Dock magnification release"],
  },
];

export function getPreset(id: string): SpringPreset | undefined {
  return PRESETS.find((p) => p.id === id);
}
