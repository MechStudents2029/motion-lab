import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  computeOvershoot,
  computeSettlingTime,
  derive,
  evaluateSpring,
  perceptualToPhysical,
  physicalToPerceptual,
  stepSpringRK4,
  type SpringParams,
  type SpringState,
} from "./engine/spring";
import { PRESETS } from "./engine/presets";
import { generateConfigSnippet, generateLinearEasing, generateWAAPISnippet } from "./engine/export";
import { nextTabIndex, REDUCED_MOTION_NOTES, shouldAnimate, studioTabProps } from "./engine/a11y";
import { decodeStudioState, encodeStudioState, STUDIO_TAB_IDS, type StudioTab, type Theme } from "./engine/urlState";
import ChoreographyLab from "./components/ChoreographyLab";
import CompareLab from "./components/CompareLab";
import DragThrowLab from "./components/DragThrowLab";
import FlipLayoutLab from "./components/FlipLayoutLab";
import Slider from "./components/Slider";

type Mode = "physical" | "perceptual";
type ExportTab = "css" | "waapi" | "config";

const TAB_LABELS: Record<StudioTab, string> = {
  oscillator: "Oscillator",
  throw: "Drag & Throw",
  flip: "Shared FLIP",
  compare: "Compare",
  choreography: "Choreography",
};

/** How the shared spring parameters affect each tab. */
const SHARED_NOTES: Record<Exclude<StudioTab, "oscillator">, string> = {
  throw: "how throws spring into their target",
  flip: "how cards morph between layouts",
  compare: "curve A",
  choreography: "every item in the sequence or chain",
};

const START = 0;
const END = 1;

function fmt(n: number, d = 3): string {
  if (!Number.isFinite(n)) return "∞";
  return n.toFixed(d);
}

export default function App() {
  // A shared link hydrates the whole studio; anything missing or invalid falls back to defaults.
  const [shared] = useState(() => decodeStudioState(window.location.search));
  const [theme, setTheme] = useState<Theme>(shared.theme);
  const [params, setParams] = useState<SpringParams>({ stiffness: shared.stiffness, damping: shared.damping, mass: shared.mass });
  const [studio, setStudio] = useState<StudioTab>(shared.tab);
  const [compare, setCompare] = useState(shared.compare);
  const [choreography, setChoreography] = useState(shared.choreography);
  const [shareStatus, setShareStatus] = useState<"idle" | "copied" | "address">("idle");
  const [reducedMotion, setReducedMotion] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = nextTabIndex(STUDIO_TAB_IDS.indexOf(studio), e.key, STUDIO_TAB_IDS.length);
    if (next === null) return;
    e.preventDefault();
    setStudio(STUDIO_TAB_IDS[next]!);
    tabRefs.current[next]?.focus();
  };
  const [presetId, setPresetId] = useState<string | null>(shared.preset);
  const [mode, setMode] = useState<Mode>("physical");
  const [impulse, setImpulse] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [target, setTarget] = useState(END);
  const [tab, setTab] = useState<ExportTab>("css");
  const [copied, setCopied] = useState(false);

  // Live physics state, integrated with RK4 so retargeting hands off the exact current state.
  const live = useRef<SpringState>({ x: START, v: 0 });
  const simTime = useRef(0);
  const targetRef = useRef(target);
  const paramsRef = useRef(params);
  const playingRef = useRef(playing);
  targetRef.current = target;
  paramsRef.current = params;
  playingRef.current = playing;
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;

  const [view, setView] = useState({ x: START, v: 0, t: 0, target: END });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!shouldAnimate(reducedRef.current)) {
        const to = targetRef.current;
        // Snap once per target change; returning the same view skips the render.
        live.current = { x: to, v: 0 };
        setView((w) => (w.x === to && w.v === 0 && w.target === to ? w : { x: to, v: 0, t: simTime.current, target: to }));
      } else if (playingRef.current) {
        // Sub-step at 480 Hz for accuracy independent of frame rate.
        const h = 1 / 480;
        let remaining = dt;
        let s = live.current;
        while (remaining > 1e-9) {
          const step = Math.min(h, remaining);
          s = stepSpringRK4(paramsRef.current, s, targetRef.current, step);
          remaining -= step;
          simTime.current += step;
        }
        live.current = s;
        setView({ x: s.x, v: s.v, t: simTime.current, target: targetRef.current });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const restart = useCallback((to: number) => {
    live.current = { x: START, v: impulse };
    simTime.current = 0;
    setTarget(to);
    setPlaying(true);
  }, [impulse]);

  const trigger = () => restart(target === END ? START : END);

  const retarget = () => {
    // Mid-flight handoff: keep live.current (position + velocity), only move the target and reset the clock.
    simTime.current = 0;
    setTarget((t) => (t === END ? START : END));
    setPlaying(true);
  };

  const derived = useMemo(() => derive(params), [params]);
  const perceptual = useMemo(() => physicalToPerceptual(params), [params]);

  // Reference trajectory for the inspector: the motion from the current launch, analytic.
  const analysis = useMemo(() => {
    const initial = { x: START, v: impulse };
    const settle = computeSettlingTime(params, initial, END);
    const over = computeOvershoot(params, initial, END);
    const duration = Number.isFinite(settle) ? Math.max(settle * 1.25, 0.4) : 3;
    const n = 360;
    const pts = Array.from({ length: n + 1 }, (_, i) => evaluateSpring(params, initial, END, (duration * i) / n));
    return { settle, over, duration, pts, initial };
  }, [params, impulse]);

  const easing = useMemo(() => generateLinearEasing(params), [params]);
  const snippet = useMemo(() => {
    if (tab === "css") return `transition: transform ${easing.durationMs}ms ${easing.css};`;
    if (tab === "waapi") return generateWAAPISnippet(params);
    return generateConfigSnippet(params);
  }, [tab, params, easing]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  };

  const share = async () => {
    const query = encodeStudioState({ tab: studio, theme, ...params, preset: presetId, compare, choreography });
    const { origin, pathname, hash } = window.location;
    window.history.replaceState(null, "", `${pathname}?${query}${hash}`);
    try {
      await navigator.clipboard.writeText(`${origin}${pathname}?${query}${hash}`);
      setShareStatus("copied");
    } catch {
      setShareStatus("address"); // no clipboard access; the link is still in the address bar
    }
    setTimeout(() => setShareStatus("idle"), 1600);
  };

  const setPhysical = (patch: Partial<SpringParams>) => {
    setPresetId(null);
    setParams((p) => ({ ...p, ...patch }));
  };
  const setPerceptual = (patch: { response?: number; dampingFraction?: number }) => {
    setPresetId(null);
    setParams((p) => {
      const q = physicalToPerceptual(p);
      return perceptualToPhysical({ response: patch.response ?? q.response, dampingFraction: patch.dampingFraction ?? q.dampingFraction, mass: p.mass });
    });
  };

  // Stage mapping: position 0..1 -> 12%..88% of width, with margin for overshoot.
  const mapX = (x: number) => 12 + x * 76;
  const preset = PRESETS.find((p) => p.id === presetId);

  const regimeClass = derived.regime === "overdamped" ? "over" : derived.regime === "critically-damped" ? "critical" : "under";

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="eyebrow">motion-lab · v0.3.0 · springs, gestures, FLIP &amp; choreography</span>
          <h1>Spring physics <span>studio</span></h1>
        </div>
        <div className="topbar-actions">
          <span className="sr-only" role="status">
            {shareStatus === "copied" ? "Share link copied to clipboard" : shareStatus === "address" ? "Clipboard unavailable. The share link is in the address bar" : ""}
          </span>
          <button className={`btn${shareStatus === "idle" ? "" : " confirmed"}`} onClick={share}>
            {shareStatus === "copied" ? "Link copied" : shareStatus === "address" ? "Link in address bar" : "Copy Share Link"}
          </button>
          <button className="btn" onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))} aria-label="Toggle theme">
            {theme === "light" ? "Obsidian studio" : "Drafting paper"}
          </button>
        </div>
      </header>

            <div className="studio-switch">
        <div className="studio-tabs" role="tablist" aria-label="Studio mode" onKeyDown={onTabKey}>
          {STUDIO_TAB_IDS.map((id, i) => (
            <button
              key={id}
              ref={(el) => { tabRefs.current[i] = el; }}
              {...studioTabProps(id, studio, id === "oscillator" || id === studio)}
              className="studio-tab"
              onClick={() => setStudio(id)}
            >
              <span className="num studio-tab-index">0{i + 1}</span> {TAB_LABELS[id]}
            </button>
          ))}
        </div>
      </div>

      <main className="grid" id="studio-panel-oscillator" role="tabpanel" aria-labelledby="studio-tab-oscillator" hidden={studio !== "oscillator"}>
        <div className="col">
          <section className="panel" aria-label="Spring stage">
            <div className="panel-head">
              <span className="panel-title">Spring stage</span>
              <span className={`badge ${regimeClass}`}>{derived.regime}</span>
            </div>
            <div className="panel-body">
              <div className="stage">
                <div className="rail" />
                {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                  <div key={v}>
                    <div className="tick" style={{ left: `${mapX(v)}%` }} />
                    <div className="tick-label" style={{ left: `${mapX(v)}%` }}>{v.toFixed(2)}</div>
                  </div>
                ))}
                <div className="target-mark" style={{ left: `${mapX(view.target)}%` }} />
                <div className="puck" style={{ left: `${mapX(view.x)}%` }} />
              </div>
              <div className="controls">
                <button className="btn primary" onClick={trigger}>Trigger</button>
                <button className="btn" onClick={retarget}>Retarget mid-flight</button>
                <button className="btn" onClick={() => setPlaying((p) => !p)}>{playing ? "Pause" : "Play"}</button>
                <button className="btn" onClick={() => restart(END)}>Reset</button>
              </div>
              {reducedMotion && <p className="motion-note" role="note">{REDUCED_MOTION_NOTES.oscillator}</p>}
              <div className="field" style={{ marginTop: 8 }}>
                <label htmlFor="impulse">Initial velocity</label>
                <input id="impulse" type="range" min={-8} max={8} step={0.1} value={impulse} onChange={(e) => setImpulse(Number(e.target.value))} />
                <output className="num">{fmt(impulse, 1)} /s</output>
              </div>
              <dl className="readouts">
                <div className="readout"><dt>x</dt><dd className="num">{fmt(view.x)}</dd></div>
                <div className="readout"><dt>v</dt><dd className="num">{fmt(view.v)}</dd></div>
                <div className="readout"><dt>t</dt><dd className="num">{fmt(view.t)} s</dd></div>
                <div className="readout"><dt>target</dt><dd className="num">{fmt(view.target, 1)}</dd></div>
              </dl>
            </div>
          </section>

          <Inspector analysis={analysis} live={view} params={params} impulse={impulse} regime={derived.regime} regimeClass={regimeClass} />

          <section className="panel" aria-label="Code export">
            <div className="panel-head">
              <span className="panel-title">Code export</span>
              <div className="tabs" role="tablist">
                {([["css", "CSS linear()"], ["waapi", "WAAPI"], ["config", "Spring config"]] as Array<[ExportTab, string]>).map(([id, label]) => (
                  <button key={id} className="tab" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
                ))}
              </div>
            </div>
            <div className="panel-body">
              <pre className="code">{snippet}</pre>
              <div className="export-foot">
                <span className="num">
                  {easing.stopCount} stops · duration {easing.durationMs} ms · max error {easing.maxError.toExponential(2)}
                </span>
                <button className="btn" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
              </div>
            </div>
          </section>
        </div>

        <div className="col">
          <ParametersPanel
            mode={mode}
            setMode={setMode}
            params={params}
            setParams={setParams}
            presetId={presetId}
            setPresetId={setPresetId}
            perceptual={perceptual}
            derived={derived}
            preset={preset}
            setPhysical={setPhysical}
            setPerceptual={setPerceptual}
            idPrefix=""
          />
        </div>
      </main>


      {studio !== "oscillator" && (
        <main className="grid" id={`studio-panel-${studio}`} role="tabpanel" aria-labelledby={`studio-tab-${studio}`}>
          {studio === "throw" && <DragThrowLab params={params} reducedMotion={reducedMotion} />}
          {studio === "flip" && <FlipLayoutLab params={params} reducedMotion={reducedMotion} />}
          {studio === "compare" && <CompareLab params={params} presetId={presetId} config={compare} onConfig={setCompare} reducedMotion={reducedMotion} />}
          {studio === "choreography" && <ChoreographyLab params={params} config={choreography} onConfig={setChoreography} reducedMotion={reducedMotion} />}
          <div className="col">
            <ParametersPanel
              mode={mode}
              setMode={setMode}
              params={params}
              setParams={setParams}
              presetId={presetId}
              setPresetId={setPresetId}
              perceptual={perceptual}
              derived={derived}
              preset={preset}
              setPhysical={setPhysical}
              setPerceptual={setPerceptual}
              idPrefix={`${studio}-`}
            />
            <section className="panel" aria-label="Shared spring">
              <div className="panel-head">
                <span className="panel-title">Shared spring</span>
              </div>
              <div className="panel-body">
                <p className="preset-note" style={{ marginTop: 0 }}>
                  These parameters are shared with the Oscillator tab. Changing stiffness, damping, mass or a preset here immediately changes {SHARED_NOTES[studio]}.
                </p>
              </div>
            </section>
          </div>
        </main>
      )}

      <footer className="footer">
        <span>m·x″ + c·x′ + k·(x − target) = 0</span>
        <span>analytic evaluation · RK4 live integration</span>
      </footer>
    </div>
  );
}

interface Analysis {
  settle: number;
  over: { absolute: number; relative: number; time: number | null };
  duration: number;
  pts: ReturnType<typeof evaluateSpring>[];
}

function Inspector({ analysis, live, params, impulse, regime, regimeClass }: {
  analysis: Analysis;
  live: { x: number; v: number; t: number; target: number };
  params: SpringParams;
  impulse: number;
  regime: string;
  regimeClass: string;
}) {
  const W = 720;
  const H = 260;
  const pad = { l: 44, r: 16, t: 16, b: 28 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const { pts, duration } = analysis;

  const xs = pts.map((p) => p.x);
  const vs = pts.map((p) => p.v);
  const es = pts.map((p) => p.energy);
  const yMin = Math.min(0, ...xs, ...vs) ;
  const yMax = Math.max(1, ...xs, ...vs, ...es);
  const span = yMax - yMin || 1;
  const sx = (t: number) => pad.l + (t / duration) * iw;
  const sy = (y: number) => pad.t + ih - ((y - yMin) / span) * ih;
  const path = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${sx(pts[i]!.t).toFixed(2)},${sy(v).toFixed(2)}`).join(" ");

  // Live playhead on the reference curve only while the live motion heads toward END from the launch.
  const playT = Math.min(live.t, duration);
  const now = evaluateSpring(params, { x: START, v: impulse }, END, playT);

  const ticks = 5;
  return (
    <section className="panel" aria-label="Telemetry inspector">
      <div className="panel-head">
        <span className="panel-title">Telemetry inspector</span>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <div className="legend">
            <span><i style={{ background: "var(--trace-x)" }} />x(t)</span>
            <span><i style={{ background: "var(--trace-v)" }} />v(t)</span>
            <span><i style={{ background: "var(--trace-e)" }} />E(t)</span>
          </div>
          <span className={`badge ${regimeClass}`}>{regime}</span>
        </div>
      </div>
      <div className="panel-body">
        <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Displacement, velocity and energy curves">
          {Array.from({ length: ticks + 1 }, (_, i) => {
            const t = (duration * i) / ticks;
            return (
              <g key={i}>
                <line x1={sx(t)} x2={sx(t)} y1={pad.t} y2={pad.t + ih} stroke="var(--hairline)" />
                <text x={sx(t)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--ink-3)" fontFamily="var(--font-mono)">{t.toFixed(2)}</text>
              </g>
            );
          })}
          <line x1={pad.l} x2={pad.l + iw} y1={sy(1)} y2={sy(1)} stroke="var(--hairline-strong)" strokeDasharray="2 4" />
          <line x1={pad.l} x2={pad.l + iw} y1={sy(0)} y2={sy(0)} stroke="var(--hairline-strong)" />
          <text x={pad.l - 6} y={sy(1) + 3} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily="var(--font-mono)">1</text>
          <text x={pad.l - 6} y={sy(0) + 3} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily="var(--font-mono)">0</text>
          <path d={path(xs)} fill="none" stroke="var(--trace-x)" strokeWidth="1.8" />
          <path d={path(vs)} fill="none" stroke="var(--trace-v)" strokeWidth="1.4" />
          <path d={path(es)} fill="none" stroke="var(--trace-e)" strokeWidth="1.4" strokeDasharray="5 3" />
          {Number.isFinite(analysis.settle) && analysis.settle <= duration && (
            <g>
              <line x1={sx(analysis.settle)} x2={sx(analysis.settle)} y1={pad.t} y2={pad.t + ih} stroke="var(--accent)" strokeDasharray="3 3" />
              <text x={sx(analysis.settle) + 4} y={pad.t + 10} fontSize="10" fill="var(--accent)" fontFamily="var(--font-mono)">settled {analysis.settle.toFixed(3)}s</text>
            </g>
          )}
          {analysis.over.time !== null && analysis.over.absolute > 1e-4 && analysis.over.time <= duration && (
            <g>
              <circle cx={sx(analysis.over.time)} cy={sy(1 + (START < END ? analysis.over.absolute : -analysis.over.absolute))} r="3.5" fill="var(--surface)" stroke="var(--trace-x)" strokeWidth="1.5" />
              <text x={sx(analysis.over.time) + 6} y={sy(1 + analysis.over.absolute) - 6} fontSize="10" fill="var(--trace-x)" fontFamily="var(--font-mono)">overshoot {(analysis.over.relative * 100).toFixed(1)}%</text>
            </g>
          )}
          <line x1={sx(playT)} x2={sx(playT)} y1={pad.t} y2={pad.t + ih} stroke="var(--ink)" strokeWidth="1" opacity="0.7" />
          <circle cx={sx(playT)} cy={sy(now.x)} r="3.5" fill="var(--trace-x)" />
          <circle cx={sx(playT)} cy={sy(now.v)} r="3" fill="var(--trace-v)" />
          <circle cx={sx(playT)} cy={sy(now.energy)} r="3" fill="var(--trace-e)" />
        </svg>
        <div className="stats">
          <span>settling <b className="num">{Number.isFinite(analysis.settle) ? `${analysis.settle.toFixed(3)} s` : "never (undamped)"}</b></span>
          <span>peak overshoot <b className="num">{(analysis.over.relative * 100).toFixed(2)}%</b></span>
          <span>playhead E <b className="num">{now.energy.toFixed(3)}</b></span>
        </div>
      </div>
    </section>
  );
}

interface ParametersPanelProps {
  mode: Mode;
  setMode: (m: Mode) => void;
  params: SpringParams;
  setParams: (p: SpringParams) => void;
  presetId: string | null;
  setPresetId: (id: string | null) => void;
  perceptual: { response: number; dampingFraction: number };
  derived: ReturnType<typeof derive>;
  preset: (typeof PRESETS)[number] | undefined;
  setPhysical: (patch: Partial<SpringParams>) => void;
  setPerceptual: (patch: { response?: number; dampingFraction?: number }) => void;
  idPrefix: string;
}

function ParametersPanel(props: ParametersPanelProps) {
  const { mode, setMode, params, setParams, presetId, setPresetId, perceptual, derived, preset, setPhysical, setPerceptual, idPrefix } = props;
  return (
    <section className="panel" aria-label="Parameters">
            <div className="panel-head">
              <span className="panel-title">Parameters</span>
              <div className="seg">
                <button aria-pressed={mode === "physical"} onClick={() => setMode("physical")}>Physical</button>
                <button aria-pressed={mode === "perceptual"} onClick={() => setMode("perceptual")}>Perceptual</button>
              </div>
            </div>
            <div className="panel-body">
              {mode === "physical" ? (
                <>
                  <Slider id={`${idPrefix}k`} label="Stiffness k" min={10} max={1200} step={1} value={params.stiffness} onChange={(v) => setPhysical({ stiffness: v })} />
                  <Slider id={`${idPrefix}c`} label="Damping c" min={0} max={120} step={0.5} value={params.damping} onChange={(v) => setPhysical({ damping: v })} />
                  <Slider id={`${idPrefix}m`} label="Mass m" min={0.2} max={5} step={0.05} value={params.mass} onChange={(v) => setPhysical({ mass: v })} />
                </>
              ) : (
                <>
                  <Slider id={`${idPrefix}resp`} label="Response" min={0.1} max={2} step={0.01} value={perceptual.response} onChange={(v) => setPerceptual({ response: v })} digits={2} suffix=" s" />
                  <Slider id={`${idPrefix}df`} label="Damping ratio" min={0} max={2.5} step={0.01} value={perceptual.dampingFraction} onChange={(v) => setPerceptual({ dampingFraction: v })} digits={2} />
                  <Slider id={`${idPrefix}m2`} label="Mass m" min={0.2} max={5} step={0.05} value={params.mass} onChange={(v) => setPhysical({ mass: v })} />
                </>
              )}
              <div className="derived">
                <div><span>ω0</span><b className="num">{fmt(derived.omega0, 2)}</b></div>
                <div><span>ζ</span><b className="num">{fmt(derived.zeta, 3)}</b></div>
                <div><span>response</span><b className="num">{fmt(perceptual.response, 3)} s</b></div>
              </div>
              <div className="pills" role="group" aria-label="Presets">
                {PRESETS.map((p) => (
                  <button key={p.id} className="pill" aria-pressed={presetId === p.id} onClick={() => { setParams({ ...p.params }); setPresetId(p.id); }}>
                    {p.name}
                  </button>
                ))}
              </div>
              <p className="preset-note">
                {preset ? (<><b>{preset.name}.</b> {preset.description} Typical uses: {preset.useCases.join(", ").toLowerCase()}.</>) : "Custom parameters."}
              </p>
            </div>
          </section>
  );
}
