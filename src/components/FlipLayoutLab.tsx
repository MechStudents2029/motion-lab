import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createFlip, evaluateFlip, invertRect, retargetFlip, type FlipState, type Rect } from "../engine/flip";
import type { SpringParams } from "../engine/spring";

export type FlipLayout = "grid" | "list" | "bento" | "spotlight";

interface CardData {
  id: string;
  tag: string;
  title: string;
  metric: string;
  unit: string;
  note: string;
  accent: string;
}

const CARDS: readonly CardData[] = [
  { id: "release", tag: "Gesture", title: "Release velocity", metric: "1,840", unit: "px/s", note: "Weighted regression over the last 100 ms of pointer samples gives the velocity handed to the spring on release.", accent: "var(--trace-x)" },
  { id: "decay", tag: "Inertia", title: "Projected landing", metric: "4.2", unit: "λ /s", note: "Exponential decay carries a throw v₀/λ further, so a flick lands where momentum would have taken it.", accent: "var(--trace-v)" },
  { id: "band", tag: "Resistance", title: "Rubber band", metric: "0.55", unit: "c", note: "Hyperbolic resistance past the bounds: the pull gets harder the further you drag, yet never reaches the limit.", accent: "var(--trace-e)" },
  { id: "flip", tag: "Layout", title: "Shared element", metric: "C¹", unit: "handoff", note: "Interrupting a layout morph captures the visual rect and its velocity, so the next transition starts without a jump.", accent: "var(--accent)" },
];

const LAYOUTS: ReadonlyArray<[FlipLayout, string]> = [["grid", "Grid"], ["list", "List"], ["bento", "Bento"]];
const GAP = 12;
const PAD = 12;
const RADIUS = 10;
const STAGE_H = 460;

/** Compute the Last rect of every card for a layout, in stage coordinates. */
export function computeLayout(layout: FlipLayout, w: number, h: number, spotlight: number): Rect[] {
  const iw = w - PAD * 2;
  const ih = h - PAD * 2;
  const n = CARDS.length;
  if (layout === "grid") {
    const cw = (iw - GAP) / 2;
    const ch = (ih - GAP) / 2;
    return Array.from({ length: n }, (_, i) => ({ x: PAD + (i % 2) * (cw + GAP), y: PAD + Math.floor(i / 2) * (ch + GAP), width: cw, height: ch }));
  }
  if (layout === "list") {
    const ch = (ih - GAP * (n - 1)) / n;
    return Array.from({ length: n }, (_, i) => ({ x: PAD, y: PAD + i * (ch + GAP), width: iw, height: ch }));
  }
  if (layout === "bento") {
    const bigW = (iw - GAP) * 0.58;
    const smallW = iw - GAP - bigW;
    const ch = (ih - GAP * 2) / 3;
    return Array.from({ length: n }, (_, i) =>
      i === 0
        ? { x: PAD, y: PAD, width: bigW, height: ih }
        : { x: PAD + bigW + GAP, y: PAD + (i - 1) * (ch + GAP), width: smallW, height: ch },
    );
  }
  // Spotlight: hero on the left (wide screens) and siblings stacked beside it.
  const heroW = (iw - GAP) * 0.64;
  const sideW = iw - GAP - heroW;
  const ch = (ih - GAP * 2) / 3;
  let side = 0;
  return Array.from({ length: n }, (_, i) => {
    if (i === spotlight) return { x: PAD, y: PAD, width: heroW, height: ih };
    const r = { x: PAD + heroW + GAP, y: PAD + side * (ch + GAP), width: sideW, height: ch };
    side++;
    return r;
  });
}

interface Ghost {
  first: Rect;
  last: Rect;
}

export default function FlipLayoutLab({ params, reducedMotion }: { params: SpringParams; reducedMotion: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [layout, setLayout] = useState<FlipLayout>("grid");
  const [spotlight, setSpotlight] = useState<number | null>(null);
  const [prevLayout, setPrevLayout] = useState<FlipLayout>("grid");
  const [slow, setSlow] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [size, setSize] = useState({ w: 720, h: STAGE_H });
  const [interruptions, setInterruptions] = useState(0);
  const [running, setRunning] = useState(false);

  const flips = useRef<Array<FlipState | null>>(CARDS.map(() => null));
  const lasts = useRef<Rect[]>([]);
  const clock = useRef(0); // animation clock, seconds; advances at 0.25x in slow-mo
  const slowRef = useRef(slow);
  const reducedRef = useRef(reducedMotion);
  const paramsRef = useRef(params);
  slowRef.current = slow;
  reducedRef.current = reducedMotion;
  paramsRef.current = params;

  const effective: FlipLayout = spotlight !== null ? "spotlight" : layout;

  // Measure stage width.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    const r = el.getBoundingClientRect();
    setSize({ w: r.width, h: r.height });
    return () => ro.disconnect();
  }, []);

  /** Current visual rect of card i (from its running FLIP, or its resting Last rect). */
  const visualRect = (i: number): { rect: Rect; velocity: { vx: number; vy: number; vw: number; vh: number } } | null => {
    const f = flips.current[i];
    if (f) {
      const fr = evaluateFlip(f, clock.current);
      return { rect: fr.rect, velocity: fr.velocity };
    }
    const l = lasts.current[i];
    return l ? { rect: l, velocity: { vx: 0, vy: 0, vw: 0, vh: 0 } } : null;
  };

  const applyFrame = (i: number) => {
    const el = cardRefs.current[i];
    const last = lasts.current[i];
    if (!el || !last) return;
    el.style.left = `${last.x}px`;
    el.style.top = `${last.y}px`;
    el.style.width = `${last.width}px`;
    el.style.height = `${last.height}px`;
    const inner = el.firstElementChild as HTMLElement | null;
    const f = flips.current[i];
    if (!f) {
      el.style.transform = "";
      el.style.borderRadius = `${RADIUS}px`;
      el.dataset.flip = "idle";
      if (inner) {
        inner.style.width = "";
        inner.style.height = "";
        inner.style.transform = "";
      }
      return;
    }
    const fr = evaluateFlip(f, clock.current);
    el.style.transform = fr.transform;
    el.style.borderRadius = fr.borderRadiusCss;
    el.dataset.flip = "running";
    // Counter-scale the content so text is not stretched by the non-uniform FLIP scale:
    // the inner box is laid out at the visual size, then scaled back by (1/sx, 1/sy).
    if (inner) {
      inner.style.width = `${fr.rect.width}px`;
      inner.style.height = `${fr.rect.height}px`;
      inner.style.transform = `scale(${1 / fr.invert.sx}, ${1 / fr.invert.sy})`;
    }
  };

  // Layout change: read First (current visual rect), write Last, invert, play.
  const firstRun = useRef(true);
  useLayoutEffect(() => {
    const next = computeLayout(effective, size.w, size.h, spotlight ?? 0);
    const first = firstRun.current;
    firstRun.current = false;
    const anyRunning = flips.current.some((f) => f !== null);
    const ghostNext: Ghost[] = [];
    next.forEach((last, i) => {
      const cur = visualRect(i);
      lasts.current[i] = last;
      if (first || !cur || reducedRef.current) {
        flips.current[i] = null;
      } else {
        const same = Math.abs(cur.rect.x - last.x) < 0.01 && Math.abs(cur.rect.y - last.y) < 0.01 && Math.abs(cur.rect.width - last.width) < 0.01 && Math.abs(cur.rect.height - last.height) < 0.01
          && Math.hypot(cur.velocity.vx, cur.velocity.vy, cur.velocity.vw, cur.velocity.vh) < 0.5;
        if (same) flips.current[i] = null;
        else {
          const running = flips.current[i];
          flips.current[i] = running
            ? retargetFlip(running, clock.current, last, paramsRef.current)
            : createFlip(cur.rect, last, paramsRef.current, { t0: clock.current, radius: RADIUS });
        }
      }
      ghostNext.push({ first: cur?.rect ?? last, last });
      applyFrame(i);
    });
    if (!first) {
      setGhosts(ghostNext);
      if (anyRunning) setInterruptions((k) => k + 1);
    }
    setRunning(flips.current.some((f) => f !== null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effective, spotlight, size.w, size.h]);

  // Reduced motion switched on mid-flight: settle immediately.
  useEffect(() => {
    if (!reducedMotion) return;
    flips.current = flips.current.map(() => null);
    CARDS.forEach((_, i) => applyFrame(i));
    setRunning(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion]);

  // Parameter change mid-flight: continue from the current visual state with the new spring.
  useEffect(() => {
    flips.current = flips.current.map((f) => (f ? retargetFlip(f, clock.current, f.last, params) : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // Playback loop.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000) * (slowRef.current ? 0.25 : 1);
      last = now;
      if (flips.current.some((f) => f !== null)) {
        clock.current += dt;
        let active = false;
        flips.current.forEach((f, i) => {
          if (!f) return;
          const fr = evaluateFlip(f, clock.current);
          const err = Math.max(
            Math.abs(fr.rect.x - f.last.x), Math.abs(fr.rect.y - f.last.y),
            Math.abs(fr.rect.width - f.last.width), Math.abs(fr.rect.height - f.last.height),
          );
          const spd = Math.hypot(fr.velocity.vx, fr.velocity.vy, fr.velocity.vw, fr.velocity.vh);
          if (err < 0.15 && spd < 2) {
            flips.current[i] = null;
          } else active = true;
          applyFrame(i);
        });
        if (!active) setRunning(false);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chooseLayout = useCallback((l: FlipLayout) => {
    setSpotlight(null);
    setLayout(l);
  }, []);

  const toggleCard = (i: number) => {
    if (spotlight === i) {
      setSpotlight(null);
      setLayout(prevLayout);
    } else {
      if (spotlight === null) setPrevLayout(layout);
      setSpotlight(i);
    }
  };

  const onCardKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key === "Escape" && spotlight !== null) {
      e.preventDefault();
      setSpotlight(null);
      setLayout(prevLayout);
    }
    void i;
  };

  return (
    <div className="col">
      <section className="panel" aria-labelledby="flip-title">
        <div className="panel-head">
          <span className="panel-title" id="flip-title">Shared-element FLIP lab</span>
          <span className="badge">{running ? (slow ? "playing · 0.25×" : "playing") : "settled"}</span>
        </div>
        <div className="panel-body">
          <div className="flip-toolbar">
            <div className="seg" role="group" aria-label="Layout">
              {LAYOUTS.map(([id, label]) => (
                <button key={id} aria-pressed={spotlight === null && layout === id} onClick={() => chooseLayout(id)}>{label}</button>
              ))}
              <button aria-pressed={spotlight !== null} onClick={() => (spotlight === null ? toggleCard(0) : toggleCard(spotlight))}>Spotlight</button>
            </div>
            <div className="controls">
              <button className="btn" aria-pressed={slow} onClick={() => setSlow((s) => !s)}>{slow ? "Slow-mo 0.25× on" : "0.25× Slow-mo"}</button>
              <button className="btn" aria-pressed={overlay} onClick={() => setOverlay((o) => !o)}>{overlay ? "Hide FLIP geometry" : "FLIP geometry overlay"}</button>
            </div>
          </div>

          <div ref={stageRef} className={`flip-stage${effective === "list" ? " is-list" : ""}`} style={{ height: STAGE_H }} data-layout={effective}>
            {CARDS.map((c, i) => {
              const isHero = spotlight === i;
              return (
                <button
                  key={c.id}
                  ref={(el) => { cardRefs.current[i] = el; }}
                  className={`flip-card${isHero ? " hero" : ""}`}
                  style={{ ["--card-accent" as string]: c.accent }}
                  onClick={() => toggleCard(i)}
                  onKeyDown={(e) => onCardKey(e, i)}
                  aria-pressed={isHero}
                  aria-label={`${c.title}. ${isHero ? "Collapse" : "Expand into spotlight"}`}
                >
                  <span className="flip-card-inner">
                    <span className="flip-tag">{c.tag}</span>
                    <span className="flip-card-title">{c.title}</span>
                    <span className="flip-metric"><b className="num">{c.metric}</b> <span>{c.unit}</span></span>
                    <span className="flip-note">{c.note}</span>
                  </span>
                </button>
              );
            })}
            {overlay && (
              <svg className="flip-overlay" viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
                <defs>
                  <marker id="flip-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M0,0 L10,5 L0,10 z" fill="var(--accent)" />
                  </marker>
                </defs>
                {ghosts.map((g, i) => {
                  const inv = invertRect(g.first, g.last);
                  const fx = g.first.x + g.first.width / 2;
                  const fy = g.first.y + g.first.height / 2;
                  const lx = g.last.x + g.last.width / 2;
                  const ly = g.last.y + g.last.height / 2;
                  return (
                    <g key={i}>
                      <rect x={g.first.x} y={g.first.y} width={g.first.width} height={g.first.height} rx={RADIUS} fill="none" stroke="var(--trace-x)" strokeDasharray="4 4" strokeWidth="1.2" />
                      <line x1={fx} y1={fy} x2={lx} y2={ly} stroke="var(--accent)" strokeWidth="1.4" markerEnd="url(#flip-head)" />
                      <text className="flip-ghost-label" x={g.first.x + 6} y={g.first.y + g.first.height - 7} fontSize="10" fontFamily="var(--font-mono)" fill="var(--trace-x)">
                        Δ {inv.dx.toFixed(0)},{inv.dy.toFixed(0)} · s {inv.sx.toFixed(2)}×{inv.sy.toFixed(2)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          <p className="preset-note">
            Click a card to spotlight it; click it again (or press Escape) to return. Switching layouts or cards mid-flight retargets from the current visual rect and velocity.
            Transitions use the studio spring parameters.
          </p>
          {reducedMotion && (
            <p className="motion-note" role="note">Reduced motion is on: layout changes settle instantly without animation.</p>
          )}
          <dl className="readouts">
            <div className="readout"><dt>layout</dt><dd className="num">{effective}</dd></div>
            <div className="readout"><dt>cards</dt><dd className="num">{CARDS.length}</dd></div>
            <div className="readout"><dt>mid-flight retargets</dt><dd className="num">{interruptions}</dd></div>
            <div className="readout"><dt>time scale</dt><dd className="num">{slow ? "0.25×" : "1×"}</dd></div>
          </dl>
        </div>
      </section>
    </div>
  );
}
