import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  BEZIER_PRESETS,
  compareCurves,
  evaluateCompareTarget,
  fitCubicBezierToSpring,
  formatCubicBezier,
  settlingHorizon,
  type CompareTarget,
  type CubicBezier,
  type CurveComparison,
} from "../engine/compare";
import { launchPhase, REDUCED_MOTION_NOTES } from "../engine/a11y";
import { getPreset, PRESETS } from "../engine/presets";
import type { SpringParams } from "../engine/spring";
import type { CompareConfig } from "../engine/urlState";
import Slider from "./Slider";

const W = 720;
const PAD = { l: 48, r: 16 };
const IW = W - PAD.l - PAD.r;
const CURVE_H = 240;
const DIFF_H = 150;
const MONO = "var(--font-mono)";

type Phase = "idle" | "running" | "done";

const BEZIER_FIELDS: ReadonlyArray<[keyof CubicBezier, number, number]> = [["x1", 0, 1], ["y1", -1, 2.5], ["x2", 0, 1], ["y2", -1, 2.5]];

function sameBezier(a: CubicBezier, b: CubicBezier): boolean {
  return a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2;
}

function signed(n: number, digits: number, unit: string): string {
  if (!Number.isFinite(n)) return n > 0 ? "+∞" : "−∞";
  const s = Math.abs(n).toFixed(digits);
  return `${Number(s) === 0 ? "" : n > 0 ? "+" : "−"}${s}${unit}`;
}

interface CompareLabProps {
  params: SpringParams;
  presetId: string | null;
  config: CompareConfig;
  onConfig: (next: CompareConfig) => void;
  reducedMotion: boolean;
}

function CompareLab({ params, presetId, config, onConfig, reducedMotion }: CompareLabProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [reverse, setReverse] = useState(false);
  const [slow, setSlow] = useState(false);
  const [clock, setClock] = useState(0);
  const clockRef = useRef(0);
  const [fit, setFit] = useState<{ bezier: CubicBezier; params: SpringParams; ms: number } | null>(null);

  const duration = useMemo(() => settlingHorizon(params), [params]);
  const target = useMemo<CompareTarget>(
    () => (config.mode === "preset" ? { kind: "spring", params: (getPreset(config.preset) ?? PRESETS[0]!).params } : { kind: "bezier", bezier: config.bezier, duration }),
    [config, duration],
  );
  const cmp = useMemo(() => compareCurves(params, target), [params, target]);
  const { horizon } = cmp;

  const nameA = getPreset(presetId ?? "")?.name ?? "Custom spring";
  const fitted = fit !== null && fit.params === params && sameBezier(fit.bezier, config.bezier);
  const nameB = config.mode === "preset"
    ? getPreset(config.preset)?.name ?? ""
    : fitted ? "Best-fit bezier" : BEZIER_PRESETS.find((p) => sameBezier(p.bezier, config.bezier))?.name ?? "Custom bezier";

  useEffect(() => {
    if (phase !== "running") return;
    let last = performance.now();
    let raf = requestAnimationFrame(function loop(now: number) {
      const dt = Math.min(0.05, Math.max(0, now - last) / 1000);
      last = now;
      clockRef.current += dt * (slow ? 0.25 : 1);
      setClock(clockRef.current);
      if (clockRef.current >= horizon) setPhase("done");
      else raf = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(raf);
  }, [phase, slow, horizon]);

  // Reduced motion can be switched on while a race is running.
  useEffect(() => {
    if (reducedMotion) setPhase((p) => (p === "running" ? "done" : p));
  }, [reducedMotion]);

  const launch = (backwards: boolean) => {
    clockRef.current = 0;
    setClock(0);
    setReverse(backwards);
    setPhase(launchPhase(reducedMotion));
  };
  const reset = () => {
    clockRef.current = 0;
    setClock(0);
    setReverse(false);
    setPhase("idle");
  };

  const runFit = () => {
    const t0 = performance.now();
    const { bezier } = fitCubicBezierToSpring(params);
    setFit({ bezier, params, ms: performance.now() - t0 });
    onConfig({ ...config, mode: "bezier", bezier });
  };

  const t = phase === "done" ? horizon : Math.min(clock, horizon);
  const progressA = evaluateCompareTarget({ kind: "spring", params }, t, duration);
  const progressB = evaluateCompareTarget(target, t, duration);

  // Shared lane scale, wide enough for both directions so overshoot stays on stage.
  const [lo, hi] = useMemo(() => {
    const values = cmp.samples.flatMap((s) => [s.a, s.b]);
    const spill = Math.max(0.05, -Math.min(...values), Math.max(...values) - 1);
    return [-spill, 1 + spill];
  }, [cmp]);
  const laneX = (p: number) => 5 + (((reverse ? 1 - p : p) - lo) / (hi - lo)) * 90;

  const lanes = [
    { key: "a", tag: "A", name: nameA, x: laneX(progressA) },
    { key: "b", tag: "B", name: nameB, x: laneX(progressB) },
  ];
  // Rails mark the real start and end, independent of direction.
  const railX = (v: number) => 5 + ((v - lo) / (hi - lo)) * 90;

  return (
    <div className="col">
      <section className="panel" aria-labelledby="compare-title">
        <div className="panel-head">
          <span className="panel-title" id="compare-title">Side-by-side race</span>
          <span className="badge" role="status">{phase === "running" ? (slow ? "playing · 0.25×" : "playing") : phase === "done" ? "settled" : "ready"}</span>
        </div>
        <div className="panel-body">
          <div className="race">
            {lanes.map((l) => (
              <div className={`race-lane lane-${l.key}`} key={l.key}>
                <div className="race-label"><b className="num">{l.tag}</b> {l.name}</div>
                <div className="race-track">
                  <i className="race-mark" style={{ left: `${railX(0)}%` }} />
                  <i className="race-mark end" style={{ left: `${railX(1)}%` }} />
                  <i className="race-puck" style={{ left: `${l.x}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="controls">
            <button className="btn primary" onClick={() => launch(false)}>Trigger</button>
            <button className="btn" onClick={() => launch(true)}>Reverse</button>
            <button className="btn" onClick={reset}>Reset</button>
            <button className="btn" aria-pressed={slow} onClick={() => setSlow((s) => !s)}>0.25× Slow-mo</button>
          </div>

          {reducedMotion && <p className="motion-note" role="note">{REDUCED_MOTION_NOTES.compare}</p>}

          <div className="versus">
            <div className="versus-head">
              <span className="panel-title">Curve B</span>
              <div className="seg" role="group" aria-label="Compare against">
                <button aria-pressed={config.mode === "preset"} onClick={() => onConfig({ ...config, mode: "preset" })}>Spring preset</button>
                <button aria-pressed={config.mode === "bezier"} onClick={() => onConfig({ ...config, mode: "bezier" })}>Cubic-bezier</button>
              </div>
              <button className="btn" onClick={runFit}>Best-Fit Bezier</button>
            </div>
            {config.mode === "preset" ? (
              <div className="pills" role="group" aria-label="Spring presets for curve B">
                {PRESETS.map((p) => (
                  <button key={p.id} className="pill" aria-pressed={config.preset === p.id} onClick={() => onConfig({ ...config, preset: p.id })}>{p.name}</button>
                ))}
              </div>
            ) : (
              <>
                <div className="pills" role="group" aria-label="Cubic-bezier presets for curve B">
                  {BEZIER_PRESETS.map((p) => (
                    <button key={p.id} className="pill" aria-pressed={sameBezier(p.bezier, config.bezier)} onClick={() => onConfig({ ...config, bezier: { ...p.bezier } })}>{p.name}</button>
                  ))}
                </div>
                <div className="bezier-fields">
                  {BEZIER_FIELDS.map(([key, min, max]) => (
                    <Slider key={key} id={`bezier-${key}`} label={key} min={min} max={max} step={0.01} digits={3} value={config.bezier[key]} onChange={(v) => onConfig({ ...config, bezier: { ...config.bezier, [key]: v } })} />
                  ))}
                </div>
                <pre className="code">{(duration * 1000).toFixed(0)}ms {formatCubicBezier(config.bezier)}</pre>
                {fitted && <p className="preset-note">Least-squares fit to {nameA}, found in {fit.ms.toFixed(1)} ms. The bezier runs over the spring&rsquo;s settling duration.</p>}
              </>
            )}
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Curve difference">
        <div className="panel-head">
          <span className="panel-title">Curves and difference</span>
          <div className="legend">
            <span><i style={{ background: "var(--trace-x)" }} />A {nameA}</span>
            <span><i style={{ background: "var(--trace-e)" }} />B {nameB}</span>
          </div>
        </div>
        <div className="panel-body">
          <CurvePlot cmp={cmp} t={t} />
          <DiffPlot cmp={cmp} t={t} />
          <dl className="readouts">
            <div className="readout"><dt>L∞ error</dt><dd className="num">{cmp.maxAbsDiff.toFixed(4)}</dd></div>
            <div className="readout"><dt>RMSE</dt><dd className="num">{cmp.rmse.toFixed(4)}</dd></div>
            <div className="readout"><dt>overshoot Δ</dt><dd className="num">{signed(cmp.overshootDiff * 100, 2, " pp")}</dd></div>
            <div className="readout"><dt>settling Δ</dt><dd className="num">{signed(cmp.settlingTimeDiff * 1000, 0, " ms")}</dd></div>
          </dl>
          <p className="preset-note">Differences are A − B, as a fraction of the travelled distance.</p>
        </div>
      </section>
    </div>
  );
}

interface PlotProps {
  cmp: CurveComparison;
  t: number;
}

const timeX = (t: number, horizon: number) => PAD.l + (t / horizon) * IW;

const CurvePlot = memo(function CurvePlot({ cmp, t }: PlotProps) {
  const { samples, horizon } = cmp;
  const { y, a, b, grid } = useMemo(() => {
    const values = samples.flatMap((s) => [s.a, s.b]);
    const min = Math.min(0, ...values);
    const max = Math.max(1, ...values);
    const y = (v: number) => 14 + (1 - (v - min) / (max - min)) * (CURVE_H - 42);
    const path = (key: "a" | "b") => samples.map((s, i) => `${i ? "L" : "M"}${timeX(s.t, horizon).toFixed(2)},${y(s[key]).toFixed(2)}`).join(" ");
    return { y, a: path("a"), b: path("b"), grid: [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => f * horizon) };
  }, [samples, horizon]);
  const x = timeX(t, horizon);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${CURVE_H}`} role="img" aria-label="Progress of curves A and B over time">
      {grid.map((g) => (
        <g key={g}>
          <line x1={timeX(g, horizon)} x2={timeX(g, horizon)} y1={14} y2={CURVE_H - 28} stroke="var(--hairline)" />
          <text x={timeX(g, horizon)} y={CURVE_H - 10} textAnchor="middle" fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>{g.toFixed(2)}</text>
        </g>
      ))}
      {[0, 1].map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={PAD.l + IW} y1={y(v)} y2={y(v)} stroke="var(--hairline-strong)" strokeDasharray={v ? "2 4" : undefined} />
          <text x={PAD.l - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>{v}</text>
        </g>
      ))}
      <path d={b} fill="none" stroke="var(--trace-e)" strokeWidth="1.8" strokeDasharray="6 3" />
      <path d={a} fill="none" stroke="var(--trace-x)" strokeWidth="1.8" />
      <line x1={x} x2={x} y1={14} y2={CURVE_H - 28} stroke="var(--ink)" opacity="0.7" />
    </svg>
  );
});

const DiffPlot = memo(function DiffPlot({ cmp, t }: PlotProps) {
  const { samples, horizon, maxAbsDiff, peakDiff, peakDiffTime } = cmp;
  const { y, line, area, extent } = useMemo(() => {
    const extent = Math.max(0.01, maxAbsDiff * 1.35);
    const mid = DIFF_H / 2;
    const y = (v: number) => mid - (v / extent) * (mid - 12);
    const line = samples.map((s, i) => `${i ? "L" : "M"}${timeX(s.t, horizon).toFixed(2)},${y(s.diff).toFixed(2)}`).join(" ");
    return { y, line, area: `${line} L${PAD.l + IW},${mid} L${PAD.l},${mid} Z`, extent };
  }, [samples, horizon, maxAbsDiff]);
  const x = timeX(t, horizon);
  const px = timeX(peakDiffTime, horizon);
  const flip = px > W - 210;
  return (
    <svg className="chart diff-chart" viewBox={`0 0 ${W} ${DIFF_H}`} role="img" aria-label={`Difference A minus B. Largest gap ${maxAbsDiff.toFixed(4)} at ${peakDiffTime.toFixed(3)} seconds.`}>
      <path d={area} fill="var(--accent-soft)" />
      <line x1={PAD.l} x2={PAD.l + IW} y1={y(0)} y2={y(0)} stroke="var(--hairline-strong)" />
      {[extent / 1.35, -extent / 1.35].map((v) => (
        <text key={v} x={PAD.l - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>{v.toFixed(2)}</text>
      ))}
      <text x={PAD.l - 6} y={y(0) + 3} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>Δx</text>
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="1.5" />
      {maxAbsDiff > 1e-6 && (
        <g>
          <line x1={px} x2={px} y1={y(0)} y2={y(peakDiff)} stroke="var(--accent)" strokeDasharray="3 3" />
          <circle cx={px} cy={y(peakDiff)} r="3.5" fill="var(--surface)" stroke="var(--accent)" strokeWidth="1.5" />
          <text className="plot-callout" x={px + (flip ? -8 : 8)} y={y(peakDiff) + (peakDiff > 0 ? -3 : 11)} textAnchor={flip ? "end" : "start"} fontSize="10" fill="var(--accent)" fontFamily={MONO}>
            peak {signed(peakDiff, 4, "")} at {peakDiffTime.toFixed(3)}s
          </text>
        </g>
      )}
      <line x1={x} x2={x} y1={8} y2={DIFF_H - 8} stroke="var(--ink)" opacity="0.7" />
    </svg>
  );
});

export default memo(CompareLab);
