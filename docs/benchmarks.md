# motion-lab benchmarks

Runtime: Node v24.24.0, linux 6.12.115+, CPU: Intel(R) Xeon(R) Processor (8 logical cores)

## Analytic evaluation throughput

| regime | stiffness | damping | mass | ζ | ops/sec | ns/eval |
|---|---|---|---|---|---|---|
| underdamped | 200 | 8 | 1 | 0.283 | 12,878,644 | 77.6 |
| critically damped | 100 | 20 | 1 | 1.000 | 12,308,590 | 81.2 |
| overdamped | 100 | 40 | 1 | 2.000 | 10,214,849 | 97.9 |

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
| Spring2D.evaluate (underdamped, 2 axes) | 3,416,129 | 292.7 |
| Spring2D.evaluate (critically damped, 2 axes) | 3,981,840 | 251.1 |
| VelocityTracker add + velocity (120 Hz stream) | 842,054 | 1187.6 |
| projectDecay2D | 76,455,584 | 13.1 |
| rubberBand | 73,132,232 | 13.7 |
| selectSnapTarget (5 targets) | 7,761,259 | 128.8 |
| FLIP frame (evaluateFlip x 4 cards) | 120,679 | 8286.4 |
| evaluateFlip (1 card, incl. transform string) | 646,190 | 1547.5 |
| retargetFlip (mid-flight interruption, 1 card) | 544,056 | 1838.0 |

## Day 3: best-fit cubic-bezier per preset

One cubic-bezier fitted over each spring's settling duration. Errors are fractions of the travelled distance; fit time is the median of 15 runs.

| preset | ζ | best-fit curve | RMSE | L∞ | fit time (ms) |
|---|---|---|---|---|---|
| Snappy | 0.781 | `cubic-bezier(0.35, 0.77, 0.062, 1.119)` | 0.0140 | 0.0402 | 5.71 |
| Gentle | 0.913 | `cubic-bezier(0.254, 0.256, 0.159, 1.084)` | 0.0063 | 0.0153 | 5.65 |
| Bouncy | 0.346 | `cubic-bezier(0.233, 2.126, 0, 0.657)` | 0.0777 | 0.1654 | 5.84 |
| Wobbly | 0.186 | `cubic-bezier(0.084, 1.984, 0, 0.678)` | 0.1437 | 0.4556 | 5.91 |
| Stiff | 1.000 | `cubic-bezier(0.263, 0.451, 0.089, 1.068)` | 0.0080 | 0.0239 | 5.79 |
| Molasses | 1.200 | `cubic-bezier(0.233, 0.647, 0.071, 1.043)` | 0.0075 | 0.0290 | 8.62 |
| iOS Sheet | 0.930 | `cubic-bezier(0.258, 0.298, 0.139, 1.081)` | 0.0069 | 0.0174 | 7.59 |
| Magnetic | 0.601 | `cubic-bezier(0.428, 1.617, 0.023, 0.924)` | 0.0216 | 0.0739 | 7.61 |

## Day 3: comparison, choreography and URL state throughput

| operation | ops/sec | ns/op |
|---|---|---|
| evaluateCubicBezier (7 presets) | 13,438,675 | 74.4 |
| evaluateCubicBezierDerivative (7 presets) | 10,035,911 | 99.6 |
| compareCurves (spring vs bezier, 361 samples) | 2,290 | 436632.1 |
| staggered frame (12 items) | 1,164,638 | 858.6 |
| coupled chain RK4 step (12 items) | 748,853 | 1335.4 |
| coupled chain 60 fps frame (12 items, 8 RK4 sub-steps) | 133,935 | 7466.3 |
| URL state round trip (encode + decode) | 143,062 | 6990.0 |

## Production bundle (vite build)

| file | raw (bytes) | gzip (bytes) |
|---|---|---|
| index-2YyfyJYU.js | 295026 | 90747 |
| index-BdBVToCJ.css | 13960 | 3512 |

Total JS: 295026 bytes raw, 90747 bytes gzip. Total CSS: 13960 bytes raw, 3512 bytes gzip.

## Notes

- Throughput is wall-clock time for repeated `evaluateSpring` calls (which allocate a result object per call), after a warmup pass; expect run-to-run variation.
- Stepper errors are measured against the closed-form solution, which is the reference.
- The `linear()` generator runs Douglas–Peucker first, then inserts stops until the vertical deviation at every dense sample is within the tolerance (0.002). Max deviation is measured on the 240 Hz sample grid.
- Day 2 operations are measured the same way. One `VelocityTracker` op is one `add` plus one `velocity` query on a 120 Hz sample stream; one FLIP frame evaluates `evaluateFlip` for four cards, including building the CSS `transform` string and the compensated border radius.
- Day 3 fits minimise RMSE at 120 points; the RMSE and L∞ in the table are then measured by `compareCurves` on a 361-point grid, with the L∞ peak refined between grid points. The low-damping presets show what one cubic-bezier cannot do: it has at most two turning points, while Bouncy and Wobbly keep oscillating.
- One staggered frame evaluates 12 closed-form springs. One coupled-chain frame at 60 fps is 8 RK4 sub-steps of 1/480 s over 12 masses. Both are engine time only and exclude React and SVG rendering.
- Gzip sizes use Node's `zlib.gzipSync` at level 9.
- Reproduce with `npm run bench`.
