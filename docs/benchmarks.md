# motion-lab benchmarks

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

## Notes

- Throughput is wall-clock time for repeated `evaluateSpring` calls (which allocate a result object per call), after a warmup pass; expect run-to-run variation.
- Stepper errors are measured against the closed-form solution, which is the reference.
- The `linear()` generator runs Douglas–Peucker first, then inserts stops until the vertical deviation at every dense sample is within the tolerance (0.002). Max deviation is measured on the 240 Hz sample grid.
- Day 2 operations are measured the same way. One `VelocityTracker` op is one `add` plus one `velocity` query on a 120 Hz sample stream; one FLIP frame evaluates `evaluateFlip` for four cards, including building the CSS `transform` string and the compensated border radius.
- Gzip sizes use Node's `zlib.gzipSync` at level 9.
- Reproduce with `npm run bench`.
