# motion-lab

Interactive spring-physics and micro-interaction playground: a closed-form damped harmonic oscillator engine, a live displacement / velocity / energy inspector, copyable CSS `linear()` / WAAPI presets, a 2D drag-and-throw gesture arena, and a shared-element FLIP layout lab.

**v0.2.0 · Day 2.** Vite + React + TypeScript (strict) + Vitest. No third-party animation libraries; the physics engine is plain TypeScript written from the equation of motion.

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

## Day 2: gestures and shared-element FLIP

### 2D springs

`Spring2D` runs one closed-form 1D spring per axis with shared parameters. Because the oscillator is linear, the axes are independent and the 2D trajectory is exact:

```
x(t) = target.x + y_x(t),   y(t) = target.y + y_y(t)
```

where `y_x`, `y_y` are the Day 1 closed forms for each axis. Mid-flight retargeting evaluates `(x, y, vx, vy)` at the switch time and relaunches from exactly that state, so position and velocity are continuous (tested). The 2D settling time is the larger of the two 1D settling times.

### Release velocity

`VelocityTracker` keeps timestamped pointer samples and estimates velocity from the samples within a 100 ms window ending at the newest sample, using weighted linear regression with exponential recency weights `wᵢ = exp(−(t_last − tᵢ)/τ)`:

```
v = Σ wᵢ (tᵢ − t̄)(pᵢ − p̄) / Σ wᵢ (tᵢ − t̄)²
```

If the pointer has paused for more than 80 ms before release, the estimate is exactly 0; the reported speed is clamped to a maximum (default 6000 px/s) so a single jittery event cannot launch the puck.

### Exponential decay projection

After release, inertia is modelled as pure exponential deceleration, `v′ = −λv`:

```
v(t) = v₀ · e^(−λt)
x(t) = x₀ + ∫₀ᵗ v(s) ds = x₀ + (v₀ / λ) · (1 − e^(−λt))
```

Letting `t → ∞` gives the resting point

```
x∞ = x₀ + v₀ / λ = x₀ + ∫₀^∞ v(t) dt
```

applied per axis. `selectSnapTarget` projects this landing point and picks the snap target nearest to it, so a fast flick toward a corner selects that corner even if the release point is closer to another target. The spring then starts at the release point with the release velocity and settles on the chosen target.

### Hyperbolic rubber-band damping

Dragging past a bound uses

```
rb(d) = d · c · L / (L + c · |d|)
```

with limit `L` and resistance coefficient `c` (default 0.55). It is an odd function, `rb′(0) = c`, strictly increasing, and `|rb(d)| < L` for every finite `d`: the further the pointer pulls, the smaller the fraction of that pull the element follows, and the element never moves a full `L` past the bound.

### FLIP invert and radius compensation

All FLIP transforms use `transform-origin: 0 0` (top-left), so the Invert step is a direct function of the rect deltas:

```
dx = first.x − last.x,   dy = first.y − last.y
sx = first.width / last.width,   sy = first.height / last.height
transform: translate3d(dx, dy, 0) scale(sx, sy)
```

Playback springs the visual rect `(x, y, width, height)` from First to Last with four closed-form springs and recomputes the invert from the current visual rect to Last each frame. At `t = 0` the visual rect equals First; as `t → ∞` it equals Last (identity transform).

A corner radius `r` drawn on an element that is then scaled by `(sx, sy)` appears as `(r·sx, r·sy)`. To keep corners crisp and constant on screen, the element is drawn with the compensated radius

```
rx = r / sx,   ry = r / sy
```

The card content is counter-scaled by `(1/sx, 1/sy)` so text is not stretched by non-uniform scales.

Mid-flight interruption (`retargetFlip`) captures the current visual rect and its analytic velocity `(vx, vy, vw, vh)` and starts a new transition toward the new Last rect from that state, giving C1 continuity: no jump in position or velocity.

### Studio tabs

- **Oscillator**: the Day 1 studio, unchanged.
- **Drag & Throw**: a pointer-captured puck in a dot-grid arena with five snap targets (four corners and centre). Modes: Magnetic Snap, Center Return and Bounded Throw. SVG overlays show the velocity vector, the projected landing crosshair and a fading trail; telemetry shows `|v|`, kinetic energy, target distance and phase. Flick NE / NW / SE / SW buttons make throws testable from the keyboard.
- **Shared FLIP**: four editorial cards morphing between Grid, List, Bento and Spotlight using real `getBoundingClientRect()` measurements and the spring-driven FLIP engine, with mid-flight retargeting, a 0.25× slow-motion toggle and a geometry overlay that draws the First ghosts and delta vectors.

Both new tabs share the studio spring parameters. With `prefers-reduced-motion: reduce`, throws and layout changes settle instantly and a notice explains why.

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

## Benchmarks (Day 2, measured)

Runtime: Node v24.24.0, linux 6.12.115+, CPU: Intel(R) Xeon(R) Processor (8 logical cores)

## Analytic evaluation throughput

| regime | stiffness | damping | mass | ζ | ops/sec | ns/eval |
|---|---|---|---|---|---|---|
| underdamped | 200 | 8 | 1 | 0.283 | 13,939,422 | 71.7 |
| critically damped | 100 | 20 | 1 | 1.000 | 13,106,112 | 76.3 |
| overdamped | 100 | 40 | 1 | 2.000 | 9,285,559 | 107.7 |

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

## Day 2: gesture and FLIP throughput

| operation | ops/sec | ns/op |
|---|---|---|
| Spring2D.evaluate (underdamped, 2 axes) | 4,104,416 | 243.6 |
| Spring2D.evaluate (critically damped, 2 axes) | 5,405,473 | 185.0 |
| VelocityTracker add + velocity (120 Hz stream) | 941,606 | 1062.0 |
| projectDecay2D | 60,456,982 | 16.5 |
| rubberBand | 55,017,026 | 18.2 |
| selectSnapTarget (5 targets) | 8,137,291 | 122.9 |
| FLIP frame (evaluateFlip x 4 cards) | 140,036 | 7141.0 |
| evaluateFlip (1 card, incl. transform string) | 632,677 | 1580.6 |
| retargetFlip (mid-flight interruption, 1 card) | 513,489 | 1947.5 |

## Production bundle (vite build)

| file | raw (bytes) | gzip (bytes) |
|---|---|---|
| index-CMtjPmeZ.js | 264373 | 81904 |
| index-lvGHNWwC.css | 12094 | 3163 |

Total JS: 264373 bytes raw, 81904 bytes gzip. Total CSS: 12094 bytes raw, 3163 bytes gzip.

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
src/engine/gesture.ts   Spring2D, VelocityTracker, exponential decay, rubber band, snap targets
src/engine/flip.ts      DOM-independent FLIP invert, evaluation and mid-flight retargeting
src/engine/a11y.ts      tablist keyboard navigation, flick directions, reduced-motion policy
src/components/         DragThrowLab and FlipLayoutLab studio tabs
src/App.tsx             studio UI and mode switcher
src/styles/             design tokens and studio styles
scripts/bench.ts        benchmark harness
tests/                  Vitest suites
```

## Roadmap

- [x] **Day 1**: closed-form spring engine, presets, telemetry inspector, CSS `linear()` / WAAPI export.
- [x] **Day 2**: gesture-driven springs (drag, release velocity capture, momentum projection, rubber banding, snap targets) and interruptible shared-element FLIP layout transitions.
- [ ] **Day 3**: side-by-side comparison of presets with difference plots against cubic-bezier approximations, multi-spring choreography (staggered sequences), and a shareable URL state for any configuration.
- [ ] **Day 4**: export to additional targets (keyframe CSS `@keyframes`, SwiftUI / Compose parameter mappings), broader accessibility checks, and a published demo.

## License

MIT
