# motion-lab benchmarks

Runtime: Node v24.24.0, linux 6.12.115+, CPU: Intel(R) Xeon(R) Processor (8 logical cores)

## Analytic evaluation throughput

| regime | stiffness | damping | mass | ζ | ops/sec | ns/eval |
|---|---|---|---|---|---|---|
| underdamped | 200 | 8 | 1 | 0.283 | 12,477,042 | 80.1 |
| critically damped | 100 | 20 | 1 | 1.000 | 14,746,703 | 67.8 |
| overdamped | 100 | 40 | 1 | 2.000 | 12,053,548 | 83.0 |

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
| Spring2D.evaluate (underdamped, 2 axes) | 4,221,421 | 236.9 |
| Spring2D.evaluate (critically damped, 2 axes) | 6,717,932 | 148.9 |
| VelocityTracker add + velocity (120 Hz stream) | 1,094,630 | 913.6 |
| projectDecay2D | 74,386,407 | 13.4 |
| rubberBand | 72,986,105 | 13.7 |
| selectSnapTarget (5 targets) | 8,870,704 | 112.7 |
| FLIP frame (evaluateFlip x 4 cards) | 147,774 | 6767.1 |
| evaluateFlip (1 card, incl. transform string) | 626,156 | 1597.0 |
| retargetFlip (mid-flight interruption, 1 card) | 524,710 | 1905.8 |

## Day 3: best-fit cubic-bezier per preset

One cubic-bezier fitted over each spring's settling duration. Errors are fractions of the travelled distance; fit time is the median of 15 runs.

| preset | ζ | best-fit curve | RMSE | L∞ | fit time (ms) |
|---|---|---|---|---|---|
| Snappy | 0.781 | `cubic-bezier(0.35, 0.77, 0.062, 1.119)` | 0.0140 | 0.0402 | 5.31 |
| Gentle | 0.913 | `cubic-bezier(0.254, 0.256, 0.159, 1.084)` | 0.0063 | 0.0153 | 5.50 |
| Bouncy | 0.346 | `cubic-bezier(0.233, 2.126, 0, 0.657)` | 0.0777 | 0.1654 | 5.58 |
| Wobbly | 0.186 | `cubic-bezier(0.084, 1.984, 0, 0.678)` | 0.1437 | 0.4556 | 5.66 |
| Stiff | 1.000 | `cubic-bezier(0.263, 0.451, 0.089, 1.068)` | 0.0080 | 0.0239 | 5.64 |
| Molasses | 1.200 | `cubic-bezier(0.233, 0.647, 0.071, 1.043)` | 0.0075 | 0.0290 | 8.58 |
| iOS Sheet | 0.930 | `cubic-bezier(0.258, 0.298, 0.139, 1.081)` | 0.0069 | 0.0174 | 7.58 |
| Magnetic | 0.601 | `cubic-bezier(0.428, 1.617, 0.023, 0.924)` | 0.0216 | 0.0739 | 7.64 |

## Day 3: comparison, choreography and URL state throughput

| operation | ops/sec | ns/op |
|---|---|---|
| evaluateCubicBezier (7 presets) | 14,663,924 | 68.2 |
| evaluateCubicBezierDerivative (7 presets) | 10,710,096 | 93.4 |
| compareCurves (spring vs bezier, 361 samples) | 2,318 | 431361.1 |
| staggered frame (12 items) | 735,896 | 1358.9 |
| coupled chain RK4 step (12 items) | 609,533 | 1640.6 |
| coupled chain 60 fps frame (12 items, 8 RK4 sub-steps) | 83,752 | 11939.9 |
| URL state round trip (encode + decode) | 149,024 | 6710.3 |

## Day 4: CSS @keyframes across presets (tolerance 0.002, 480 Hz sampling)

Deviation is measured on the emitted, rounded keyframes. Generation time is the median of 101 runs.

| preset | ζ | duration (ms) | stops | max deviation | CSS size (bytes) | generation (ms) |
|---|---|---|---|---|---|---|
| Snappy | 0.781 | 435 | 22 | 1.912e-3 | 1075 | 0.167 |
| Gentle | 0.913 | 644 | 22 | 1.805e-3 | 1075 | 0.180 |
| Bouncy | 0.346 | 1110 | 51 | 1.824e-3 | 2420 | 0.419 |
| Wobbly | 0.186 | 2759 | 86 | 1.983e-3 | 4039 | 1.239 |
| Stiff | 1.000 | 308 | 21 | 1.717e-3 | 1030 | 0.103 |
| Molasses | 1.200 | 2063 | 22 | 1.975e-3 | 1073 | 0.485 |
| iOS Sheet | 0.930 | 464 | 21 | 1.892e-3 | 1028 | 0.137 |
| Magnetic | 0.601 | 458 | 28 | 1.859e-3 | 1340 | 0.151 |

## Day 4: export throughput (cycling through all 8 presets)

| operation | ops/sec | ns/op |
|---|---|---|
| exportCssKeyframes | 2,527 | 395784.7 |
| exportSwiftUI | 587,989 | 1700.7 |
| exportCompose | 1,310,080 | 763.3 |
| exportMotionJs | 840,676 | 1189.5 |

## Production bundle (vite build)

| file | raw (bytes) | gzip (bytes) |
|---|---|---|
| index-CF1vlCiQ.js | 300164 | 92629 |
| index-CIKWLrX2.css | 14374 | 3581 |

Total JS: 300164 bytes raw, 92629 bytes gzip. Total CSS: 14374 bytes raw, 3581 bytes gzip.

## Notes

- Throughput is wall-clock time for repeated `evaluateSpring` calls (which allocate a result object per call), after a warmup pass; expect run-to-run variation.
- Stepper errors are measured against the closed-form solution, which is the reference.
- The `linear()` generator runs Douglas–Peucker first, then inserts stops until the vertical deviation at every dense sample is within the tolerance (0.002). Max deviation is measured on the 240 Hz sample grid.
- Day 2 operations are measured the same way. One `VelocityTracker` op is one `add` plus one `velocity` query on a 120 Hz sample stream; one FLIP frame evaluates `evaluateFlip` for four cards, including building the CSS `transform` string and the compensated border radius.
- Day 3 fits minimise RMSE at 120 points; the RMSE and L∞ in the table are then measured by `compareCurves` on a 361-point grid, with the L∞ peak refined between grid points. The low-damping presets show what one cubic-bezier cannot do: it has at most two turning points, while Bouncy and Wobbly keep oscillating.
- One staggered frame evaluates 12 closed-form springs. One coupled-chain frame at 60 fps is 8 RK4 sub-steps of 1/480 s over 12 masses. Both are engine time only and exclude React and SVG rendering.
- Day 4 `@keyframes` deviation is measured on the rounded values in the emitted CSS, at every 480 Hz sample. The tests replay the CSS on a finer grid and allow 0.0021 there. Export throughput cycles through all eight presets and includes building the code string.
- Gzip sizes use Node's `zlib.gzipSync` at level 9.
- Reproduce with `npm run bench`.
