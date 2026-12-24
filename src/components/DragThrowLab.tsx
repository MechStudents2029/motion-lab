import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  Spring2D,
  VelocityTracker,
  projectDecay2D,
  rubberBandClamp,
  selectSnapTarget,
  type Spring2DState,
  type Vec2,
} from "../engine/gesture";
import { derive, type SpringParams } from "../engine/spring";

export type ThrowMode = "magnetic" | "center" | "bounded";

const ARENA_W = 720;
const ARENA_H = 440;
const PUCK_W = 96;
const PUCK_H = 64;
const INSET_X = PUCK_W / 2 + 28;
const INSET_Y = PUCK_H / 2 + 28;
/** Default inertial decay rate λ (1/s). Resting distance = |v| / λ. */
export const DECAY_RATE = 4.2;
/** Maximum visual rubber-band excursion past a bound, px. */
const RB_LIMIT = 56;
const TRAIL_MS = 700;
const FLICK_SPEED = 1800;

export const SNAP_LABELS = ["NW", "NE", "SW", "SE", "C"] as const;

/** Five magnetic snap targets: four corners plus the centre, in arena coordinates. */
export const SNAP_TARGETS: readonly Vec2[] = [
  { x: INSET_X, y: INSET_Y },
  { x: ARENA_W - INSET_X, y: INSET_Y },
  { x: INSET_X, y: ARENA_H - INSET_Y },
  { x: ARENA_W - INSET_X, y: ARENA_H - INSET_Y },
  { x: ARENA_W / 2, y: ARENA_H / 2 },
];

const CENTER = SNAP_TARGETS[4]!;
const BOUNDS = { minX: PUCK_W / 2, maxX: ARENA_W - PUCK_W / 2, minY: PUCK_H / 2, maxY: ARENA_H - PUCK_H / 2 };

const MODE_INFO: Record<ThrowMode, { label: string; note: string }> = {
  magnetic: { label: "Magnetic Snap", note: "On release the throw is projected with exponential decay and the nearest of the five snap targets catches it; the spring starts with the exact release velocity." },
  center: { label: "Center Return", note: "Dragging past the arena edges meets hyperbolic rubber-band resistance; on release the puck springs back to the centre with its release velocity." },
  bounded: { label: "Bounded Throw", note: "The inertial landing point is clamped inside the bounds; the puck springs there with its release velocity and rubber-bands if dragged past an edge." },
};

interface TrailPoint extends Vec2 {
  t: number;
}

interface Telemetry {
  pos: Vec2;
  vel: Vec2;
  speed: number;
  kinetic: number;
  targetDist: number;
  target: Vec2 | null;
  projected: Vec2 | null;
  phase: "idle" | "dragging" | "spring";
  settled: boolean;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export default function DragThrowLab({ params, reducedMotion }: { params: SpringParams; reducedMotion: boolean }) {
  const [mode, setMode] = useState<ThrowMode>("magnetic");
  const arenaRef = useRef<HTMLDivElement>(null);
  const modeRef = useRef(mode);
  const paramsRef = useRef(params);
  const reducedRef = useRef(reducedMotion);
  modeRef.current = mode;
  paramsRef.current = params;
  reducedRef.current = reducedMotion;

  // Physics, kept in refs and pushed to React state once per animation frame.
  const pos = useRef<Vec2>({ ...CENTER });
  const vel = useRef<Vec2>({ x: 0, y: 0 });
  const spring = useRef<Spring2D | null>(null);
  const target = useRef<Vec2 | null>(null);
  const projected = useRef<Vec2 | null>(null);
  const springStart = useRef(0);
  const dragging = useRef(false);
  const grab = useRef<Vec2>({ x: 0, y: 0 });
  const tracker = useRef(new VelocityTracker({ windowMs: 100, staleMs: 80, maxSpeed: 5000 }));
  const trail = useRef<TrailPoint[]>([]);
  const lastPointerT = useRef(0);

  const [tele, setTele] = useState<Telemetry>({
    pos: { ...CENTER }, vel: { x: 0, y: 0 }, speed: 0, kinetic: 0, targetDist: 0, target: null, projected: null, phase: "idle", settled: true,
  });
  const [trailView, setTrailView] = useState<TrailPoint[]>([]);
  const [activeSnap, setActiveSnap] = useState<number | null>(null);

  const toArena = (e: PointerEvent): Vec2 => {
    const r = arenaRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * ARENA_W, y: ((e.clientY - r.top) / r.height) * ARENA_H };
  };

  /** Choose where a release at (p, v) should end up, per mode. */
  const resolveTarget = useCallback((p: Vec2, v: Vec2): { target: Vec2; projected: Vec2; snap: number | null } => {
    const proj = projectDecay2D(p, v, DECAY_RATE);
    const m = modeRef.current;
    if (m === "magnetic") {
      // Project from the release point, clamped to the bounds so a throw that leaves the arena still picks an edge target.
      const s = selectSnapTarget(p, v, SNAP_TARGETS, DECAY_RATE);
      return { target: s.target, projected: s.projected, snap: s.index };
    }
    if (m === "center") return { target: { ...CENTER }, projected: proj, snap: null };
    return {
      target: { x: clamp(proj.x, BOUNDS.minX, BOUNDS.maxX), y: clamp(proj.y, BOUNDS.minY, BOUNDS.maxY) },
      projected: proj,
      snap: null,
    };
  }, []);

  const launch = useCallback((p: Vec2, v: Vec2, now: number) => {
    const r = resolveTarget(p, v);
    target.current = r.target;
    projected.current = r.projected;
    setActiveSnap(r.snap);
    if (reducedRef.current) {
      spring.current = null;
      pos.current = { ...r.target };
      vel.current = { x: 0, y: 0 };
      return;
    }
    const state: Spring2DState = { x: p.x, y: p.y, vx: v.x, vy: v.y };
    spring.current = new Spring2D(paramsRef.current, r.target, state);
    springStart.current = now;
  }, [resolveTarget]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const p = toArena(e);
    // Grab anywhere on the puck; clicks on the arena pick the puck up at its centre.
    const onPuck = Math.abs(p.x - pos.current.x) <= PUCK_W / 2 + 8 && Math.abs(p.y - pos.current.y) <= PUCK_H / 2 + 8;
    grab.current = onPuck ? { x: p.x - pos.current.x, y: p.y - pos.current.y } : { x: 0, y: 0 };
    dragging.current = true;
    spring.current = null;
    target.current = null;
    projected.current = null;
    setActiveSnap(null);
    tracker.current.clear();
    trail.current = [];
    if (!onPuck) {
      pos.current = { ...p };
    }
    vel.current = { x: 0, y: 0 };
    tracker.current.add(pos.current.x, pos.current.y, e.timeStamp);
    lastPointerT.current = e.timeStamp;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const p = toArena(e);
    const want = { x: p.x - grab.current.x, y: p.y - grab.current.y };
    pos.current = {
      x: rubberBandClamp(want.x, BOUNDS.minX, BOUNDS.maxX, RB_LIMIT),
      y: rubberBandClamp(want.y, BOUNDS.minY, BOUNDS.maxY, RB_LIMIT),
    };
    tracker.current.add(pos.current.x, pos.current.y, e.timeStamp);
    lastPointerT.current = e.timeStamp;
    const v = tracker.current.velocity(e.timeStamp);
    vel.current = v;
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!dragging.current) return;
    dragging.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const v = cancelled ? { x: 0, y: 0 } : tracker.current.velocity(e.timeStamp);
    vel.current = v;
    launch(pos.current, v, performance.now());
  };

  const flick = (dx: number, dy: number) => {
    const n = Math.hypot(dx, dy) || 1;
    const v = { x: (dx / n) * FLICK_SPEED, y: (dy / n) * FLICK_SPEED };
    // Start a flick from rest if a spring is running: capture its current position.
    vel.current = v;
    trail.current = [];
    launch(pos.current, v, performance.now());
  };

  const reset = () => {
    dragging.current = false;
    spring.current = null;
    target.current = null;
    projected.current = null;
    pos.current = { ...CENTER };
    vel.current = { x: 0, y: 0 };
    trail.current = [];
    setActiveSnap(null);
  };

  // Parameter changes mid-flight retarget the running spring from its current state.
  useEffect(() => {
    const s = spring.current;
    if (!s) return;
    const now = performance.now();
    s.retarget((now - springStart.current) / 1000, s.getTarget(), params);
  }, [params]);

  useEffect(() => {
    let raf = 0;
    const loop = (now: number) => {
      const s = spring.current;
      let settled = true;
      if (s) {
        const t = (now - springStart.current) / 1000;
        const st = s.evaluate(t);
        pos.current = { x: st.x, y: st.y };
        vel.current = { x: st.vx, y: st.vy };
        settled = t >= s.settlingTime({ tolerance: 0.25 });
        if (settled) {
          const tg = s.getTarget();
          pos.current = { ...tg };
          vel.current = { x: 0, y: 0 };
          spring.current = null;
        }
      }
      if (dragging.current) {
        // A held pointer that stops moving has zero velocity once the pause exceeds the stale window.
        vel.current = tracker.current.velocity(lastPointerT.current + (performance.now() - lastPointerT.current));
        settled = false;
      }
      const moving = dragging.current || spring.current !== null;
      if (moving) trail.current.push({ ...pos.current, t: now });
      trail.current = trail.current.filter((p) => now - p.t <= TRAIL_MS);

      const tg = target.current;
      setTele({
        pos: { ...pos.current },
        vel: { ...vel.current },
        speed: Math.hypot(vel.current.x, vel.current.y),
        kinetic: 0.5 * paramsRef.current.mass * (vel.current.x ** 2 + vel.current.y ** 2),
        targetDist: tg ? Math.hypot(tg.x - pos.current.x, tg.y - pos.current.y) : 0,
        target: tg ? { ...tg } : null,
        projected: projected.current ? { ...projected.current } : null,
        phase: dragging.current ? "dragging" : spring.current ? "spring" : "idle",
        settled,
      });
      setTrailView(trail.current.slice());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const regime = useMemo(() => derive(params).regime, [params]);
  const regimeClass = regime === "overdamped" ? "over" : regime === "critically-damped" ? "critical" : "under";

  const onArenaKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const map: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const d = map[e.key];
    if (!d || dragging.current) return;
    e.preventDefault();
    pos.current = { x: clamp(pos.current.x + d[0] * 16, BOUNDS.minX, BOUNDS.maxX), y: clamp(pos.current.y + d[1] * 16, BOUNDS.minY, BOUNDS.maxY) };
    spring.current = null;
  };

  // Velocity arrow: scale 1 px of arrow per 6 px/s, capped.
  const arrowLen = Math.min(150, tele.speed / 6);
  const arrowAngle = Math.atan2(tele.vel.y, tele.vel.x);
  const showArrow = tele.speed > 20;
  const ax = tele.pos.x + Math.cos(arrowAngle) * arrowLen;
  const ay = tele.pos.y + Math.sin(arrowAngle) * arrowLen;

  const trailPath = trailView.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  return (
    <div className="col">
      <section className="panel" aria-labelledby="throw-title">
        <div className="panel-head">
          <span className="panel-title" id="throw-title">Drag &amp; throw arena</span>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div className="seg" role="group" aria-label="Throw mode">
              {(Object.keys(MODE_INFO) as ThrowMode[]).map((m) => (
                <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{MODE_INFO[m].label}</button>
              ))}
            </div>
            <span className={`badge ${regimeClass}`}>{regime}</span>
          </div>
        </div>
        <div className="panel-body">
          <div
            ref={arenaRef}
            className={`arena${tele.phase === "dragging" ? " dragging" : ""}`}
            style={{ aspectRatio: `${ARENA_W} / ${ARENA_H}` }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => endDrag(e, false)}
            onPointerCancel={(e) => endDrag(e, true)}
            onKeyDown={onArenaKey}
            tabIndex={0}
            role="application"
            aria-label="Throw arena. Drag the puck with a pointer, move it with the arrow keys, or use the flick buttons below."
          >
            <svg className="arena-overlay" viewBox={`0 0 ${ARENA_W} ${ARENA_H}`} aria-hidden="true">
              <defs>
                <marker id="vel-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="var(--trace-v)" />
                </marker>
              </defs>
              {/* bounds rectangle */}
              <rect x={BOUNDS.minX} y={BOUNDS.minY} width={BOUNDS.maxX - BOUNDS.minX} height={BOUNDS.maxY - BOUNDS.minY} fill="none" stroke="var(--hairline)" strokeDasharray="3 5" />
              {SNAP_TARGETS.map((t, i) => {
                const on = mode === "magnetic";
                const active = activeSnap === i;
                return (
                  <g key={i} opacity={on ? 1 : 0.45}>
                    <circle cx={t.x} cy={t.y} r={active ? 16 : 12} fill={active ? "var(--accent-soft)" : "none"} stroke={active ? "var(--accent)" : "var(--hairline-strong)"} strokeDasharray={active ? undefined : "2 3"} />
                    <circle cx={t.x} cy={t.y} r="2" fill={active ? "var(--accent)" : "var(--ink-3)"} />
                    <text x={t.x} y={t.y - 20} textAnchor="middle" fontSize="10" fontFamily="var(--font-mono)" fill={active ? "var(--accent)" : "var(--ink-3)"}>{SNAP_LABELS[i]}</text>
                  </g>
                );
              })}
              {trailView.length > 1 && (
                <path d={trailPath} fill="none" stroke="var(--trace-x)" strokeWidth="2" strokeLinecap="round" opacity="0.35" />
              )}
              {trailView.map((p, i) => {
                const age = trailView.length > 1 ? i / (trailView.length - 1) : 1;
                return <circle key={i} cx={p.x} cy={p.y} r={1.5 + age * 2} fill="var(--trace-x)" opacity={0.08 + age * 0.35} />;
              })}
              {tele.target && tele.phase === "spring" && (
                <line x1={tele.pos.x} y1={tele.pos.y} x2={tele.target.x} y2={tele.target.y} stroke="var(--accent)" strokeWidth="1" strokeDasharray="2 4" opacity="0.7" />
              )}
              {tele.target && mode === "bounded" && (
                <g stroke="var(--accent)" strokeWidth="1.2" opacity="0.8">
                  <circle cx={tele.target.x} cy={tele.target.y} r="6" fill="none" />
                </g>
              )}
              {tele.projected && (tele.phase === "spring" || tele.phase === "idle") && (
                <g stroke="var(--trace-e)" strokeWidth="1.4">
                  <line x1={tele.projected.x - 9} x2={tele.projected.x + 9} y1={tele.projected.y} y2={tele.projected.y} />
                  <line x1={tele.projected.x} x2={tele.projected.x} y1={tele.projected.y - 9} y2={tele.projected.y + 9} />
                  <circle cx={tele.projected.x} cy={tele.projected.y} r="5" fill="none" />
                </g>
              )}
              {tele.phase === "dragging" && tele.speed > 20 && (() => {
                const pr = projectDecay2D(tele.pos, tele.vel, DECAY_RATE);
                return (
                  <g stroke="var(--trace-e)" strokeWidth="1.4">
                    <line x1={pr.x - 9} x2={pr.x + 9} y1={pr.y} y2={pr.y} />
                    <line x1={pr.x} x2={pr.x} y1={pr.y - 9} y2={pr.y + 9} />
                    <circle cx={pr.x} cy={pr.y} r="5" fill="none" />
                  </g>
                );
              })()}
              {showArrow && (
                <line x1={tele.pos.x} y1={tele.pos.y} x2={ax} y2={ay} stroke="var(--trace-v)" strokeWidth="2" markerEnd="url(#vel-head)" />
              )}
            </svg>
            <div
              className={`throw-puck${tele.phase === "dragging" ? " held" : ""}`}
              style={{
                left: `${(tele.pos.x / ARENA_W) * 100}%`,
                top: `${(tele.pos.y / ARENA_H) * 100}%`,
                width: `${(PUCK_W / ARENA_W) * 100}%`,
                height: `${(PUCK_H / ARENA_H) * 100}%`,
              }}
              aria-hidden="true"
            >
              <span className="throw-puck-label">drag</span>
            </div>
          </div>

          <div className="controls" style={{ marginTop: 12 }} role="group" aria-label="Flick impulses">
            <button className="btn" onClick={() => flick(1, -1)} aria-label="Flick north-east">↗ Flick NE</button>
            <button className="btn" onClick={() => flick(-1, -1)} aria-label="Flick north-west">↖ Flick NW</button>
            <button className="btn" onClick={() => flick(-1, 1)} aria-label="Flick south-west">↙ Flick SW</button>
            <button className="btn" onClick={() => flick(1, 1)} aria-label="Flick south-east">↘ Flick SE</button>
            <button className="btn primary" onClick={reset}>Reset</button>
          </div>
          <p className="preset-note">{MODE_INFO[mode].note}</p>
          {reducedMotion && (
            <p className="motion-note" role="note">Reduced motion is on: throws settle instantly at their target instead of springing.</p>
          )}

          <dl className="readouts five" aria-live="off">
            <div className="readout"><dt>|v|</dt><dd className="num">{tele.speed.toFixed(0)} px/s</dd></div>
            <div className="readout"><dt>kinetic</dt><dd className="num">{(tele.kinetic / 1000).toFixed(1)} k·px²/s²</dd></div>
            <div className="readout"><dt>target dist</dt><dd className="num">{tele.targetDist.toFixed(1)} px</dd></div>
            <div className="readout"><dt>position</dt><dd className="num">{tele.pos.x.toFixed(0)}, {tele.pos.y.toFixed(0)}</dd></div>
            <div className="readout"><dt>phase</dt><dd className="num">{tele.phase}{tele.phase === "spring" ? ` · ${regime}` : ""}</dd></div>
          </dl>
        </div>
      </section>
    </div>
  );
}
