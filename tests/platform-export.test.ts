import { describe, expect, it } from "vitest";
import {
  buildExport,
  dampingRatioToBounce,
  EXPORT_FORMATS,
  exportCompose,
  exportCssKeyframes,
  exportMotionJs,
  exportSwiftUI,
} from "../src/engine/export";
import { PRESETS } from "../src/engine/presets";
import { computeSettlingTime, evaluateSpring, type SpringParams } from "../src/engine/spring";

const underdamped: SpringParams = { stiffness: 100, damping: 10, mass: 1 }; // ζ = 0.5
const critical: SpringParams = { stiffness: 100, damping: 20, mass: 1 }; // ζ = 1
const overdamped: SpringParams = { stiffness: 100, damping: 40, mass: 1 }; // ζ = 2
const heavy: SpringParams = { stiffness: 200, damping: 20, mass: 2 }; // ω0 = 10, ζ = 0.5

/** Read the keyframes back out of the CSS text. */
function parseKeyframes(css: string): Array<{ percent: number; value: number }> {
  return [...css.matchAll(/^ {2}([\d.]+)% \{ [^}]*?(-?[\d.]+)(?:px)?\)?; \}$/gm)].map((m) => ({ percent: Number(m[1]), value: Number(m[2]) }));
}

describe("CSS @keyframes export", () => {
  for (const preset of PRESETS) {
    it(`${preset.id}: well-formed, 0% to 100%, strictly increasing, and within tolerance`, () => {
      const e = exportCssKeyframes(preset.params);
      expect(e.css).toMatch(/^@keyframes spring \{\n( {2}[\d.]+% \{ transform: translateX\(-?[\d.]+px\); \}\n)+\}\n\n\.spring \{\n {2}animation: spring \d+ms linear both;\n\}$/);

      const frames = parseKeyframes(e.css);
      expect(frames).toEqual(e.stops);
      expect(frames[0]).toEqual({ percent: 0, value: 0 });
      expect(frames[frames.length - 1]).toEqual({ percent: 100, value: 240 });
      for (let i = 1; i < frames.length; i++) expect(frames[i]!.percent).toBeGreaterThan(frames[i - 1]!.percent);

      // Replay the emitted CSS against the closed form, independently of the reported error.
      const duration = computeSettlingTime(preset.params, { x: 0, v: 0 }, 1, { tolerance: 1e-3 });
      let worst = 0;
      let seg = 0;
      for (let i = 0; i <= 5000; i++) {
        const percent = i / 50;
        while (frames[seg + 1]!.percent < percent) seg++;
        const a = frames[seg]!;
        const b = frames[seg + 1]!;
        const value = a.value + ((b.value - a.value) * (percent - a.percent)) / (b.percent - a.percent);
        const exact = evaluateSpring(preset.params, { x: 0, v: 0 }, 1, (duration * percent) / 100).x;
        worst = Math.max(worst, Math.abs(value / 240 - exact));
      }
      expect(e.maxError).toBeLessThanOrEqual(0.002);
      expect(worst).toBeLessThan(0.0021); // between the 480 Hz samples the curve can drift slightly further
    });
  }

  it("honours other tolerances and spends fewer stops on looser ones", () => {
    for (const preset of PRESETS) {
      const counts = [0.0005, 0.002, 0.01].map((tolerance) => {
        const e = exportCssKeyframes(preset.params, { tolerance });
        expect(e.maxError).toBeLessThanOrEqual(tolerance);
        return e.stops.length;
      });
      expect(counts[0]).toBeGreaterThan(counts[1]!);
      expect(counts[1]).toBeGreaterThan(counts[2]!);
    }
  });

  it("animates scale between custom endpoints", () => {
    const e = exportCssKeyframes(underdamped, { name: "pop", target: "scale", from: 0.8, to: 1 });
    expect(e.css).toContain("  0% { transform: scale(0.8); }");
    expect(e.css).toContain("  100% { transform: scale(1); }");
    expect(e.css).toContain("animation: pop ");
    expect(Math.max(...e.stops.map((s) => s.value))).toBeGreaterThan(1); // overshoot survives
  });

  it("registers a custom property so that it interpolates", () => {
    const e = exportCssKeyframes(underdamped, { target: "--progress" });
    expect(e.css).toMatch(/^@property --progress \{\n {2}syntax: "<number>";\n {2}inherits: true;\n {2}initial-value: 0;\n\}/);
    expect(e.css).toContain("  100% { --progress: 1; }");
  });

  it("keeps its accuracy for tiny, large and reversed distances", () => {
    for (const [from, to] of [[0, 0.001], [0, 1], [240, 0], [-5000, 90000]] as const) {
      const e = exportCssKeyframes(underdamped, { from, to });
      expect(e.maxError).toBeLessThanOrEqual(0.002);
      expect(e.stops[0]!.value).toBe(from);
      expect(e.stops[e.stops.length - 1]!.value).toBe(to);
      expect(e.css).not.toMatch(/\de[-+]\d/);
    }
  });

  it("stays strictly increasing at extreme sampling rates", () => {
    const e = exportCssKeyframes(underdamped, { sampleHz: 1e6 });
    for (let i = 1; i < e.stops.length; i++) expect(e.stops[i]!.percent).toBeGreaterThan(e.stops[i - 1]!.percent);
  });

  it("does not pretend an undamped or truncated spring has settled", () => {
    const undamped = exportCssKeyframes({ stiffness: 100, damping: 0, mass: 1 });
    expect(undamped.durationMs).toBe(1000);
    expect(undamped.stops[undamped.stops.length - 1]!.value).toBeCloseTo(240 * (1 - Math.cos(10)), 1);
    const cut = exportCssKeyframes(underdamped, { duration: 0.1 });
    expect(cut.stops[cut.stops.length - 1]!.value).toBeLessThan(200);
  });

  it("rejects invalid options and parameters", () => {
    expect(() => exportCssKeyframes(underdamped, { name: "2fast" })).toThrow(RangeError);
    expect(() => exportCssKeyframes(underdamped, { name: "none" })).toThrow(RangeError);
    expect(() => exportCssKeyframes(underdamped, { target: "--a: b" as `--${string}` })).toThrow(RangeError);
    expect(() => exportCssKeyframes(underdamped, { from: 1, to: 1 })).toThrow(RangeError);
    expect(() => exportCssKeyframes(underdamped, { tolerance: 0 })).toThrow(RangeError);
    expect(() => exportCssKeyframes(underdamped, { sampleHz: 0 })).toThrow(RangeError);
    expect(() => exportCssKeyframes(underdamped, { duration: 0 })).toThrow(RangeError);
    expect(() => exportCssKeyframes({ stiffness: 0, damping: 1, mass: 1 })).toThrow(RangeError);
  });
});

describe("SwiftUI export", () => {
  const cases: Array<[string, SpringParams, number]> = [
    ["underdamped", underdamped, 0.5],
    ["critically damped", critical, 0],
    ["overdamped", overdamped, -0.5],
    ["non-unit mass", heavy, 0.5],
    ["undamped", { stiffness: 100, damping: 0, mass: 1 }, 1],
  ];
  for (const [name, p, bounce] of cases) {
    it(`${name}: duration = 2π / ω0 and Apple's bounce`, () => {
      const e = exportSwiftUI(p);
      expect(e.duration).toBeCloseTo(Math.PI / 5, 12); // ω0 = 10 in every case
      expect(e.bounce).toBeCloseTo(bounce, 12);
      expect(e.code).toContain(`Animation.spring(duration: 0.628319, bounce: ${bounce})`);
    });
  }

  it("round-trips through Apple's bounce definition in every regime", () => {
    for (const zeta of [0, 0.2, 0.5, 0.999, 1, 1.2, 2, 10, 1000]) {
      const b = dampingRatioToBounce(zeta);
      expect(b).toBeGreaterThan(-1);
      expect(b).toBeLessThanOrEqual(1);
      expect(b >= 0 ? 1 - b : 1 / (1 + b)).toBeCloseTo(zeta, 9);
    }
    expect(() => dampingRatioToBounce(-0.1)).toThrow(RangeError);
  });

  it("the perceptual pair reproduces the motion of a non-unit-mass spring", () => {
    for (const p of [heavy, overdamped, ...PRESETS.map((x) => x.params)]) {
      const { duration, bounce } = exportSwiftUI(p);
      const zeta = bounce >= 0 ? 1 - bounce : 1 / (1 + bounce);
      const omega0 = (2 * Math.PI) / duration;
      const rebuilt = { stiffness: omega0 ** 2, damping: 2 * zeta * omega0, mass: 1 };
      for (const t of [0.05, 0.2, 0.6]) {
        expect(evaluateSpring(rebuilt, { x: 0, v: 0 }, 1, t).x).toBeCloseTo(evaluateSpring(p, { x: 0, v: 0 }, 1, t).x, 5);
      }
    }
  });

  it("passes the physical parameters and velocity straight to interpolatingSpring", () => {
    const { code } = exportSwiftUI(heavy, { initialVelocity: -2.5 });
    expect(code).toMatch(/interpolatingSpring\(\s*mass: 2,\s*stiffness: 200,\s*damping: 20,\s*initialVelocity: -2\.5\s*\)/);
  });
});

describe("Jetpack Compose export", () => {
  it("keeps stiffness and says so at unit mass", () => {
    const e = exportCompose(underdamped);
    expect(e).toMatchObject({ dampingRatio: 0.5, stiffness: 100 });
    expect(e.code).toContain("dampingRatio = 0.5f,");
    expect(e.code).toContain("stiffness = 100f,");
    expect(e.code).toContain("stiffness is k unchanged");
  });

  it("normalises stiffness by mass and leaves ζ alone", () => {
    const e = exportCompose(heavy);
    expect(e.dampingRatio).toBeCloseTo(0.5, 12);
    expect(e.stiffness).toBe(100);
    expect(e.code).toContain("k / m = 200 / 2");
  });

  it("the unit-mass spring moves exactly like the original for every preset", () => {
    for (const { params } of PRESETS) {
      const e = exportCompose(params);
      const unit = { stiffness: e.stiffness, damping: 2 * e.dampingRatio * Math.sqrt(e.stiffness), mass: 1 };
      for (const t of [0.05, 0.2, 0.6]) {
        expect(evaluateSpring(unit, { x: 0, v: 0 }, 1, t).x).toBeCloseTo(evaluateSpring(params, { x: 0, v: 0 }, 1, t).x, 5);
      }
    }
  });

  it("reports ζ = 1 and ζ > 1 directly", () => {
    expect(exportCompose(critical).dampingRatio).toBe(1);
    expect(exportCompose(overdamped).dampingRatio).toBe(2);
  });
});

describe("Motion export", () => {
  it("passes k, c, m through and scales velocity by the distance", () => {
    const e = exportMotionJs(heavy, { initialVelocity: 2, distance: 100 });
    expect(e.transition).toEqual({ type: "spring", stiffness: 200, damping: 20, mass: 2, velocity: 200 });
    expect(e.code).toContain('from "motion/react"');
    expect(e.code).toContain("animate={{ x: 100 }}");
  });

  it("prints an object literal equal to the transition", () => {
    for (const { params } of PRESETS) {
      const e = exportMotionJs(params);
      const body = e.code.slice(e.code.indexOf("{\n"), e.code.indexOf("};") + 1);
      expect(new Function(`return (${body})`)()).toEqual(e.transition);
    }
  });
});

describe("export panel formats", () => {
  it("builds a snippet and metadata for all six formats and every preset", () => {
    expect(EXPORT_FORMATS.map((f) => f.id)).toEqual(["linear", "keyframes", "waapi", "swiftui", "compose", "motion"]);
    for (const { params } of PRESETS) {
      for (const { id } of EXPORT_FORMATS) {
        const { code, meta } = buildExport(id, params, { initialVelocity: 3 });
        expect(code).not.toMatch(/NaN|Infinity|undefined/);
        expect(meta.length).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("never prints exponents or drops small values at the slider extremes", () => {
    for (const p of [{ stiffness: 10, damping: 0.5, mass: 5 }, { stiffness: 1200, damping: 120, mass: 0.2 }, { stiffness: 1e7, damping: 1e-7, mass: 1 }]) {
      for (const id of ["swiftui", "compose", "motion"] as const) expect(buildExport(id, p).code).not.toMatch(/\de[-+]?\d/);
    }
    expect(exportMotionJs({ stiffness: 1e7, damping: 1e-7, mass: 1 }).code).toContain("damping: 0.0000001,");
  });

  it("rejects a non-finite velocity", () => {
    expect(() => exportSwiftUI(heavy, { initialVelocity: Number.NaN })).toThrow(RangeError);
    expect(() => exportMotionJs(heavy, { initialVelocity: Infinity })).toThrow(RangeError);
  });
});
