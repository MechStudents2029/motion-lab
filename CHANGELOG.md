# Changelog

All notable changes to motion-lab are documented here.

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
