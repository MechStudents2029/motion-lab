# motion-lab

Interactive spring-physics and micro-interaction playground: a closed-form damped harmonic oscillator engine, a live displacement / velocity / energy inspector, and copyable CSS `linear()` / WAAPI presets.

**v0.1.0 · Day 1.** Vite + React + TypeScript (strict) + Vitest. No third-party animation libraries; the physics engine is plain TypeScript written from the equation of motion.

## The model

A UI spring is a damped harmonic oscillator driven toward a target:

```
m·x″ + c·x′ + k·(x − target) = 0
```

With displacement from the target `y = x − target`, natural frequency and damping ratio

```
ω0 = sqrt(k / m)
ζ  = c / (2·sqrt(k·m))
```

the equation becomes `y″ + 2ζω0·y′ + ω0²·y = 0`. Given `y0 = x0 − target` and `v0`, the closed-form solution depends on the regime:

| regime | condition | solution |
|---|---|---|
| underdamped | ζ < 1 | `y(t) = e^(−ζω0·t) · (y0·cos(ωd·t) + ((v0 + ζω0·y0)/ωd)·sin(ωd·t))`, with `ωd = ω0·sqrt(1 − ζ²)` |
| critically damped | ζ = 1 | `y(t) = e^(−ω0·t) · (y0 + (v0 + ω0·y0)·t)` |
| overdamped | ζ > 1 | `y(t) = C1·e^(r1·t) + C2·e^(r2·t)`, `r1,2 = −ζω0 ± ω0·sqrt(ζ² − 1)` |

Near `ζ = 1` the underdamped and overdamped forms divide by quantities that go to zero (`ωd`, `r1 − r2`), so the engine switches to the critically damped form inside `|ζ − 1| < 1e-6`. The tests check that position and velocity stay continuous across that band. For large `ζ`, the fast overdamped root is computed from `r1·r2 = ω0²` to avoid cancellation.

Velocity is the analytic derivative of `y(t)`; acceleration comes from the ODE itself, `a = (−c·v − k·y) / m`. Energies:

```
kinetic   = ½·m·v²
potential = ½·k·(x − target)²
E(t)      = kinetic + potential
```

**Energy dissipation.** `dE/dt = m·v·a + k·y·v = v·(m·a + k·y) = −c·v² ≤ 0`. With damping, mechanical energy never increases; with `c = 0` it is conserved and the motion is periodic with period `2π/ω0`. Both facts are tested.

### Perceptual parameters

`response` is the natural period in seconds and `dampingFraction` is `ζ`:

```
ω0 = 2π / response
k  = m·ω0²
c  = 2·dampingFraction·sqrt(k·m)
```

`physicalToPerceptual` and `perceptualToPhysical` are inverses of each other (round-trip tested).

### Why both analytic evaluation and RK4

- **Analytic** evaluation gives the state at any `t` in constant time with no accumulated error. It drives the telemetry curves, settling time, overshoot, and the CSS `linear()` export, where the curve must be exact.
- **RK4** integrates the live stage. When the user retargets mid-flight or changes parameters, the integrator simply continues from the current `(x, v)`, so the handoff is continuous by construction and no restart time needs to be solved for. Semi-implicit Euler is included as a cheaper baseline for comparison.

## Features

- **Spring stage**: trigger, reverse / retarget mid-flight from the live state, initial-velocity impulse slider, play/pause, reset.
- **Telemetry inspector** (SVG): displacement `x(t)`, velocity `v(t)` and mechanical energy `E(t)` on one plot, with a live playhead, settling-time marker, peak-overshoot callout and damping-regime badge.
- **Parameter panel**: Physical (stiffness, damping, mass) or Perceptual (response, damping ratio) controls, plus eight preset pills.
- **Code export**: tabs for CSS `linear()`, WAAPI `element.animate(...)` and a spring config object, with one-click copy and a readout of stop count and maximum approximation error.
- **Themes**: light "drafting paper" and dark "obsidian studio".

### Presets

`snappy`, `gentle`, `bouncy`, `wobbly`, `stiff`, `molasses`, `ios-sheet`, `magnetic` — see `src/engine/presets.ts` for parameters, descriptions and typical use cases.

### CSS `linear()` export

The unit step response is sampled at 240 Hz over its settling duration and normalized to progress. Douglas–Peucker reduces the point set; a refinement pass then inserts samples until the vertical deviation at every sample is within the tolerance (default 0.002). The returned `maxError` is that measured deviation.

## Benchmarks (Day 1, measured)

Runtime: Node v24.24.0, linux 6.12.115+, CPU: Intel(R) Xeon(R) Processor (8 logical cores)

## Analytic evaluation throughput

| regime | stiffness | damping | mass | ζ | ops/sec | ns/eval |
|---|---|---|---|---|---|---|
| underdamped | 200 | 8 | 1 | 0.283 | 14,011,422 | 71.4 |
| critically damped | 100 | 20 | 1 | 1.000 | 15,256,497 | 65.5 |
| overdamped | 100 | 40 | 1 | 2.000 | 13,489,065 | 74.1 |

## RK4 vs semi-implicit Euler: max absolute position error vs analytic

Unit step (x0 = 0, v0 = 0, target = 1), simulated for 2 s, error sampled after every step.

| regime | rate | RK4 max error | semi-implicit Euler max error |
|---|---|---|---|
| underdamped | 60 Hz | 3.643e-5 | 1.124e-1 |
| underdamped | 120 Hz | 2.234e-6 | 5.493e-2 |
| underdamped | 240 Hz | 1.378e-7 | 2.723e-2 |
| critically damped | 60 Hz | 8.849e-6 | 5.331e-2 |
| critically damped | 120 Hz | 5.066e-7 | 2.630e-2 |
| critically damped | 240 Hz | 3.026e-8 | 1.306e-2 |
| overdamped | 60 Hz | 5.835e-5 | 3.451e-2 |
| overdamped | 120 Hz | 2.871e-6 | 1.706e-2 |
| overdamped | 240 Hz | 1.575e-7 | 8.468e-3 |

## CSS linear() generator across presets (tolerance 0.002, 240 Hz sampling)

| preset | ζ | regime | duration (ms) | stops | max deviation |
|---|---|---|---|---|---|
| Snappy | 0.781 | underdamped | 435 | 24 | 1.651e-3 |
| Gentle | 0.913 | underdamped | 644 | 22 | 1.554e-3 |
| Bouncy | 0.346 | underdamped | 1110 | 49 | 1.878e-3 |
| Wobbly | 0.186 | underdamped | 2759 | 83 | 1.975e-3 |
| Stiff | 1.000 | critically-damped | 308 | 21 | 1.984e-3 |
| Molasses | 1.200 | overdamped | 2063 | 23 | 1.966e-3 |
| iOS Sheet | 0.930 | underdamped | 464 | 23 | 1.725e-3 |
| Magnetic | 0.601 | underdamped | 458 | 31 | 1.902e-3 |

## Production bundle (vite build)

| file | raw (bytes) | gzip (bytes) |
|---|---|---|
| index-BCjhfUqF.css | 7259 | 2213 |
| index-DrnDL2Wn.js | 238425 | 74199 |

Total JS: 238425 bytes raw, 74199 bytes gzip. Total CSS: 7259 bytes raw, 2213 bytes gzip.

Full details and reproduction notes: [docs/benchmarks.md](docs/benchmarks.md).

## Quick start

```bash
npm ci
npm run dev        # studio UI
npm run typecheck
npm test
npm run build
npm run bench      # prints the benchmark tables above
```

## Project layout

```
src/engine/spring.ts    closed-form solver, energies, settling, overshoot, RK4 / semi-implicit steppers
src/engine/presets.ts   eight presets
src/engine/export.ts    CSS linear(), WAAPI and config snippet generators
src/App.tsx             studio UI
src/styles/             design tokens and studio styles
scripts/bench.ts        benchmark harness
tests/                  Vitest suites
```

## Roadmap

- **Day 2**: gesture-driven springs (drag, release velocity capture, momentum projection), interruptible multi-spring choreography, and a shareable URL state for any configuration.
- **Day 3**: multi-dimensional springs (2D pointer followers, layout transitions) and side-by-side comparison of presets with difference plots against cubic-bezier approximations.
- **Day 4**: export to additional targets (keyframe CSS `@keyframes`, SwiftUI / Compose parameter mappings), accessibility checks for reduced motion, and a published demo.

## License

MIT
