import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  advanceSpringChain,
  createSpringChain,
  createStaggerPlan,
  evaluateSpringChainEnergy,
  evaluateStaggerSequence,
  forecastSpringChain,
  STAGGER_DIRECTIONS,
  type SpringChainState,
  type StaggerDirection,
} from "../engine/choreography";
import { launchPhase, REDUCED_MOTION_NOTES, shouldAnimate } from "../engine/a11y";
import { UNSETTLED_HORIZON } from "../engine/compare";
import { evaluateSpring, type SpringParams } from "../engine/spring";
import type { ChoreographyConfig } from "../engine/urlState";
import Slider from "./Slider";

const W = 720;
const PAD = { l: 48, r: 16 };
const IW = W - PAD.l - PAD.r;
const ROW = 24;
const MONO = "var(--font-mono)";
/** Visible lane range; positions outside it are pinned to the edge and drawn hollow. */
const LANE_MIN = -0.5;
const LANE_MAX = 1.5;
/** Longest chain run and forecast, in seconds. */
const CHAIN_MAX = 20;

const DIRECTION_LABELS: Record<StaggerDirection, string> = {
  forward: "Forward",
  reverse: "Reverse",
  "center-out": "Center-out",
  "edges-in": "Edges-in",
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const laneX = (p: number) => PAD.l + ((clamp(p, LANE_MIN, LANE_MAX) - LANE_MIN) / (LANE_MAX - LANE_MIN)) * IW;
const seconds = (s: number) => (Number.isFinite(s) ? `${s.toFixed(3)} s` : "never");
const compact = (n: number) => (Math.abs(n) >= 1e5 ? n.toExponential(2) : n.toFixed(2));

interface LabProps {
  params: SpringParams;
  config: ChoreographyConfig;
  reducedMotion: boolean;
}

function ChoreographyLab({ params, config, onConfig, reducedMotion }: LabProps & { onConfig: (next: ChoreographyConfig) => void }) {
  return (
    <div className="col">
      <section className="panel" aria-labelledby="choreo-title">
        <div className="panel-head">
          <span className="panel-title" id="choreo-title">Choreography</span>
          <div className="seg" role="group" aria-label="Choreography mode">
            <button aria-pressed={config.mode === "stagger"} onClick={() => onConfig({ ...config, mode: "stagger" })}>Staggered Wave</button>
            <button aria-pressed={config.mode === "chain"} onClick={() => onConfig({ ...config, mode: "chain" })}>Coupled Chain</button>
          </div>
        </div>
        <div className="panel-body">
          <Slider id="choreo-count" label="Items" min={4} max={12} step={1} digits={0} value={config.count} onChange={(count) => onConfig({ ...config, count })} />
          {config.mode === "stagger" && (
            <>
              <Slider id="choreo-stagger" label="Stagger" min={0} max={250} step={5} digits={0} suffix=" ms" value={config.staggerMs} onChange={(staggerMs) => onConfig({ ...config, staggerMs })} />
              <div className="pills" role="group" aria-label="Stagger direction">
                {STAGGER_DIRECTIONS.map((d) => (
                  <button key={d} className="pill" aria-pressed={config.direction === d} onClick={() => onConfig({ ...config, direction: d })}>{DIRECTION_LABELS[d]}</button>
                ))}
              </div>
            </>
          )}
          {config.mode === "stagger" ? <StaggerStage params={params} config={config} reducedMotion={reducedMotion} /> : <ChainStage key={config.count} params={params} config={config} reducedMotion={reducedMotion} />}
          {reducedMotion && <p className="motion-note" role="note">{REDUCED_MOTION_NOTES.choreography}</p>}
        </div>
      </section>
    </div>
  );
}

/** Item lanes shared by both modes. */
function Lanes({ positions, target, linked }: { positions: number[]; target: number; linked: boolean }) {
  const h = positions.length * ROW + 12;
  const y = (i: number) => 6 + ROW * (i + 0.5);
  return (
    <>
      {[0, 0.5, 1].map((v) => <line key={v} x1={laneX(v)} x2={laneX(v)} y1={4} y2={h - 4} stroke="var(--hairline)" />)}
      <line x1={laneX(target)} x2={laneX(target)} y1={4} y2={h - 4} stroke="var(--accent)" strokeDasharray="3 3" />
      {linked && <polyline points={positions.map((p, i) => `${laneX(p)},${y(i)}`).join(" ")} fill="none" stroke="var(--trace-x)" strokeWidth="1.5" opacity="0.5" />}
      {positions.map((p, i) => {
        const off = p < LANE_MIN || p > LANE_MAX;
        return (
          <g key={i}>
            <line x1={PAD.l} x2={PAD.l + IW} y1={y(i)} y2={y(i)} stroke="var(--hairline)" />
            <text x={PAD.l - 10} y={y(i) + 3} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>{String(i + 1).padStart(2, "0")}</text>
            <circle cx={laneX(p)} cy={y(i)} r="8" fill={off ? "var(--surface)" : "var(--ink)"} stroke={off ? "var(--accent)" : "var(--ink)"} />
            {!off && <circle cx={laneX(p)} cy={y(i)} r="2.5" fill="var(--accent)" />}
          </g>
        );
      })}
    </>
  );
}

function StaggerStage({ params, config: { count, staggerMs, direction }, reducedMotion }: LabProps) {
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const [slow, setSlow] = useState(false);
  const [clock, setClock] = useState(0);
  const clockRef = useRef(0);

  const plan = useMemo(() => createStaggerPlan({ count, staggerMs, direction, params }), [count, staggerMs, direction, params]);
  const itemSpan = Number.isFinite(plan.itemSettling) ? plan.itemSettling : UNSETTLED_HORIZON;
  const horizon = Math.max(...plan.delays) + itemSpan;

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

  // Reduced motion can be switched on while a wave is running.
  useEffect(() => {
    if (reducedMotion) setPhase((p) => (p === "running" ? "done" : p));
  }, [reducedMotion]);

  const start = () => {
    clockRef.current = 0;
    setClock(0);
    setPhase(launchPhase(reducedMotion));
  };
  const reset = () => {
    clockRef.current = 0;
    setClock(0);
    setPhase("idle");
  };

  const t = phase === "done" ? horizon : Math.min(clock, horizon);
  const frame = evaluateStaggerSequence(plan, t);
  const peakV = Math.max(...frame.items.map((it) => Math.abs(it.velocity)));
  const h = count * ROW + 12;

  // Each row plots its own response inside the bar that spans delay -> settled.
  const rows = useMemo(() => {
    const x = (s: number) => PAD.l + (s / horizon) * IW;
    return plan.delays.map((delay, i) => {
      const top = 6 + ROW * i + 3;
      const curve = Array.from({ length: 49 }, (_, k) => {
        const s = (itemSpan * k) / 48;
        const p = evaluateSpring(params, { x: 0, v: 0 }, 1, s).x;
        return `${k ? "L" : "M"}${x(delay + s).toFixed(2)},${(top + ROW - 8 - (p / 2) * (ROW - 10)).toFixed(2)}`;
      }).join(" ");
      return { x0: x(delay), x1: x(delay + itemSpan), top, curve };
    });
  }, [plan, params, itemSpan, horizon]);
  const playX = PAD.l + (t / horizon) * IW;

  return (
    <>
      <svg className="chart choreo-lane" viewBox={`0 0 ${W} ${h}`} role="img" aria-label={`${count} items moving from start to target`}>
        <Lanes positions={frame.items.map((it) => it.position)} target={1} linked={false} />
      </svg>
      <div className="controls">
        <button className="btn primary" onClick={start}>Trigger</button>
        <button className="btn" onClick={reset}>Reset</button>
        <button className="btn" aria-pressed={slow} onClick={() => setSlow((s) => !s)}>0.25× Slow-mo</button>
      </div>

      <div className="choreo-sub panel-title">Timeline</div>
      <svg className="chart" viewBox={`0 0 ${W} ${h + 18}`} role="img" aria-label={`Stagger timeline. Sequence settles after ${seconds(plan.totalSettling)}.`}>
        {rows.map((r, i) => {
          const live = t >= plan.delays[i]! && !frame.items[i]!.settled && phase !== "idle";
          return (
            <g key={i}>
              <text x={PAD.l - 10} y={r.top + 12} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>{(plan.delays[i]! * 1000).toFixed(0)}</text>
              <rect x={r.x0} y={r.top} width={r.x1 - r.x0} height={ROW - 6} rx="3" fill={live ? "var(--accent-soft)" : "var(--surface-2)"} stroke={live ? "var(--accent)" : "var(--hairline-strong)"} />
              <path d={r.curve} fill="none" stroke="var(--trace-x)" strokeWidth="1.3" />
            </g>
          );
        })}
        <line x1={playX} x2={playX} y1={4} y2={h - 2} stroke="var(--ink)" opacity="0.7" />
        <text x={PAD.l} y={h + 12} fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>0 s</text>
        <text x={PAD.l + IW} y={h + 12} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>{horizon.toFixed(2)} s</text>
      </svg>
      <dl className="readouts">
        <div className="readout"><dt>sequence settles</dt><dd className="num">{seconds(plan.totalSettling)}</dd></div>
        <div className="readout"><dt>settled items</dt><dd className="num">{frame.items.filter((it) => it.settled).length} / {count}</dd></div>
        <div className="readout"><dt>peak |v|</dt><dd className="num">{compact(peakV)} /s</dd></div>
        <div className="readout"><dt>total energy</dt><dd className="num">{compact(frame.energy)}</dd></div>
      </dl>
    </>
  );
}

const CHART_H = 200;

function ChainStage({ params, config: { count }, reducedMotion }: LabProps) {
  const chain = useRef<SpringChainState>(createSpringChain(count));
  const clockRef = useRef(0);
  const [view, setView] = useState({ state: chain.current, t: 0 });
  const [target, setTarget] = useState(0);
  const [slow, setSlow] = useState(false);
  /** Where the current run was launched from; the forecast and playhead are relative to it. */
  const [origin, setOrigin] = useState<{ state: SpringChainState; target: number } | null>(null);

  const forecast = useMemo(() => (origin ? forecastSpringChain(params, origin.state, origin.target, CHAIN_MAX) : null), [origin, params]);

  // Changing the spring mid-flight restarts the forecast from the live state.
  const lastParams = useRef(params);
  useEffect(() => {
    if (lastParams.current === params) return;
    lastParams.current = params;
    clockRef.current = 0;
    setOrigin((o) => o && { state: chain.current, target: o.target });
  }, [params]);

  useEffect(() => {
    if (!origin || !forecast) return;
    const end = Math.min(forecast.settling, CHAIN_MAX);
    let last = performance.now();
    let raf = requestAnimationFrame(function loop(now: number) {
      const dt = Math.min(0.05, Math.max(0, now - last) / 1000) * (slow ? 0.25 : 1);
      last = now;
      if (clockRef.current >= end) return;
      clockRef.current += dt;
      chain.current = advanceSpringChain(params, chain.current, origin.target, dt);
      if (clockRef.current >= end && Number.isFinite(forecast.settling)) chain.current = createSpringChain(count, origin.target);
      setView({ state: chain.current, t: Math.min(clockRef.current, end) });
      raf = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(raf);
  }, [origin, forecast, params, slow, count]);

  /** Put every item at rest on the target, with the playhead at the end of the timeline. */
  const finish = useCallback((to: number) => {
    chain.current = createSpringChain(count, to);
    clockRef.current = CHAIN_MAX;
    setView({ state: chain.current, t: CHAIN_MAX });
  }, [count]);

  /** Move the target only; positions and velocities carry over, unless motion is reduced. */
  const aim = useCallback((to: number) => {
    clockRef.current = 0;
    setTarget(to);
    setOrigin({ state: chain.current, target: to });
    if (!shouldAnimate(reducedMotion)) finish(to);
  }, [reducedMotion, finish]);

  // Reduced motion can be switched on while the chain is moving.
  useEffect(() => {
    if (!shouldAnimate(reducedMotion) && origin) finish(origin.target);
  }, [reducedMotion, origin, finish]);

  const reset = () => {
    chain.current = createSpringChain(count);
    clockRef.current = 0;
    setTarget(0);
    setOrigin(null);
    setView({ state: chain.current, t: 0 });
  };

  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    aim(clamp(LANE_MIN + ((px - PAD.l) / IW) * (LANE_MAX - LANE_MIN), LANE_MIN, LANE_MAX));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.1 : 0;
    const to = e.key === "Home" ? LANE_MIN : e.key === "End" ? LANE_MAX : step ? clamp(target + step, LANE_MIN, LANE_MAX) : null;
    if (to === null) return;
    e.preventDefault();
    aim(to);
  };

  const { state, t } = view;
  const energy = evaluateSpringChainEnergy(params, state, target);
  const tailV = state.v[count - 1]!;
  const h = count * ROW + 12;
  const peak = forecast ? Math.max(Math.abs(forecast.min), Math.abs(forecast.max)) : 0;

  const plot = useMemo(() => {
    if (!forecast) return null;
    const lo = Math.max(forecast.min, -2);
    const hi = Math.min(forecast.max, 3);
    const span = hi - lo || 1;
    const end = Math.min(CHAIN_MAX, Number.isFinite(forecast.settling) ? Math.max(0.4, forecast.settling) : CHAIN_MAX);
    const x = (s: number) => PAD.l + (s / end) * IW;
    const y = (v: number) => 10 + (1 - (clamp(v, lo - span, hi + span) - lo) / span) * (CHART_H - 34);
    const visible = forecast.samples.filter((s) => s.t <= end + 1e-9);
    const paths = Array.from({ length: count }, (_, i) => visible.map((s, k) => `${k ? "L" : "M"}${x(s.t).toFixed(1)},${y(s.x[i]!).toFixed(1)}`).join(" "));
    return { end, x, y, paths };
  }, [forecast, count]);

  return (
    <>
      <svg
        className="chart choreo-lane aimable"
        viewBox={`0 0 ${W} ${h}`}
        role="slider"
        tabIndex={0}
        aria-label="Chain target. Click to aim, or use the arrow keys."
        aria-valuemin={LANE_MIN}
        aria-valuemax={LANE_MAX}
        aria-valuenow={Number(target.toFixed(2))}
        onPointerDown={onPointer}
        onKeyDown={onKey}
      >
        <Lanes positions={state.x} target={target} linked />
      </svg>
      <div className="controls">
        <button className="btn primary" onClick={() => aim(target > 0.5 ? 0 : 1)}>Trigger</button>
        <button className="btn" onClick={reset}>Reset</button>
        <button className="btn" aria-pressed={slow} onClick={() => setSlow((s) => !s)}>0.25× Slow-mo</button>
      </div>
      <p className="preset-note">Item 1 springs to the target; every other item springs to the live position of the one before it. Click the lane to move the target mid-flight.</p>
      {peak > 3 && (
        <p className="motion-note" role="note">
          Each follower overshoots its leader at this damping, so the swing grows down the chain: it peaks at {compact(peak)}× the unit distance. Hollow items are off the lane. Raise the damping ratio above 0.71 to stop the growth.
        </p>
      )}

      <div className="choreo-sub panel-title">Timeline</div>
      <svg className="chart" viewBox={`0 0 ${W} ${CHART_H}`} role="img" aria-label="Position of every chain item over time">
        <defs><clipPath id="chain-clip"><rect x={PAD.l} y={6} width={IW} height={CHART_H - 26} /></clipPath></defs>
        <rect x={PAD.l} y={6} width={IW} height={CHART_H - 26} fill="none" stroke="var(--hairline)" />
        {plot ? (
          <>
            <g clipPath="url(#chain-clip)">
              <line x1={PAD.l} x2={PAD.l + IW} y1={plot.y(target)} y2={plot.y(target)} stroke="var(--accent)" strokeDasharray="3 3" />
              {plot.paths.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--trace-x)" strokeWidth="1.4" opacity={1 - (0.75 * i) / count} />)}
            </g>
            <line x1={plot.x(Math.min(t, plot.end))} x2={plot.x(Math.min(t, plot.end))} y1={6} y2={CHART_H - 20} stroke="var(--ink)" opacity="0.7" />
            <text x={PAD.l} y={CHART_H - 6} fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>0 s</text>
            <text x={PAD.l + IW} y={CHART_H - 6} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily={MONO}>{plot.end.toFixed(2)} s</text>
          </>
        ) : (
          <text x={W / 2} y={CHART_H / 2} textAnchor="middle" fontSize="11" fill="var(--ink-3)" fontFamily={MONO}>Trigger the chain to plot it</text>
        )}
      </svg>
      <dl className="readouts five">
        <div className="readout"><dt>chain settles</dt><dd className="num">{!forecast ? "–" : Number.isFinite(forecast.settling) ? seconds(forecast.settling) : `> ${CHAIN_MAX} s`}</dd></div>
        <div className="readout"><dt>last item v</dt><dd className="num">{compact(tailV)} /s</dd></div>
        <div className="readout"><dt>kinetic</dt><dd className="num">{compact(energy.kinetic)}</dd></div>
        <div className="readout"><dt>potential</dt><dd className="num">{compact(energy.potential)}</dd></div>
        <div className="readout"><dt>total energy</dt><dd className="num">{compact(energy.total)}</dd></div>
      </dl>
    </>
  );
}

export default memo(ChoreographyLab);
