# Changelog

All notable changes to motion-lab are documented here.

## [0.2.0] - 2026-12-24

### Added

- 2D gesture engine (`src/engine/gesture.ts`): `Spring2D` built on the closed-form solver with exact evaluation, mid-flight retargeting that preserves `(x, y, vx, vy)` and 2D settling time.
- `VelocityTracker`: release-velocity estimation from timestamped pointer samples using weighted linear regression over a 100 ms window, with stale-pause zeroing and spike clamping.
- Exponential inertial decay evaluation and projection (`evaluateDecay`, `projectDecay`), hyperbolic rubber-band resistance (`rubberBand`, `rubberBandClamp`) and snap-target selection from the projected landing point (`selectSnapTarget`).
- Shared-element FLIP engine (`src/engine/flip.ts`): DOM-independent `invertRect` (top-left origin), spring-interpolated `evaluateFlip` returning the visual rect, CSS `transform` and scale-compensated border radius, and `retargetFlip` for C1-continuous mid-flight interruption.
- Studio mode switcher with three tabs: Oscillator (Day 1), Drag & Throw (magnetic snap, center return and bounded throw modes, velocity / projection / trail overlays, telemetry, keyboard flick buttons) and Shared FLIP (grid, list, bento and spotlight layouts, 0.25x slow-mo, geometry overlay).
- Accessibility (`src/engine/a11y.ts`): ARIA tablist with Left/Right/Home/End keyboard navigation, keyboard flick impulses, and `prefers-reduced-motion` support that settles throws and layout changes instantly with a notice.
- Vitest suites for gestures, FLIP and accessibility helpers.
- Day 2 benchmark measurements in `scripts/bench.ts` and `docs/benchmarks.md`.

## [0.1.0] - 2026-12-23

### Added

- Closed-form damped harmonic oscillator engine (`src/engine/spring.ts`) covering underdamped, critically damped (with a `|ζ − 1| < 1e-6` guard) and overdamped regimes, plus the undamped case.
- Analytic position, velocity, acceleration, kinetic, potential and total mechanical energy at any time `t`.
- Settling-time solver and peak-overshoot calculator.
- RK4 and semi-implicit Euler steppers for real-time retargeting, and fixed-rate trajectory sampling.
- Bidirectional conversion between physical (stiffness, damping, mass) and perceptual (response, dampingFraction) parameters.
- Eight presets: snappy, gentle, bouncy, wobbly, stiff, molasses, ios-sheet, magnetic.
- CSS `linear()` easing generator with Douglas–Peucker simplification and adaptive refinement to a vertical-error tolerance; WAAPI and spring-config snippet generators.
- Studio UI with drafting-paper and obsidian-studio themes, spring stage (trigger, mid-flight retarget, impulse, play/pause), SVG telemetry inspector, dual parameter panel and tabbed export panel.
- Benchmark harness (`npm run bench`) and measured results in `docs/benchmarks.md`.
- Vitest suite covering regimes, ODE residuals, boundary continuity, energy behaviour, steppers, conversions, presets, exporters and edge cases.
- GitHub Actions CI: `npm ci`, typecheck, test, build.
