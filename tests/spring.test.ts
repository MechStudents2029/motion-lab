import { describe, expect, it } from "vitest";
import {
  computeOvershoot,
  computeSettlingTime,
  derive,
  evaluateSpring,
  perceptualToPhysical,
  physicalToPerceptual,
  sampleTrajectory,
  stepSpringRK4,
  stepSpringSemiImplicit,
  type SpringParams,
} from "../src/engine/spring";

const regimes: Record<string, SpringParams> = {
  under: { stiffness: 200, damping: 8, mass: 1 },
  critical: { stiffness: 100, damping: 20, mass: 1 },
  over: { stiffness: 100, damping: 40, mass: 1 },
  undamped: { stiffness: 100, damping: 0, mass: 1 },
};

describe("derived parameters and regimes", () => {
  it("computes omega0 and zeta", () => {
    const d = derive({ stiffness: 100, damping: 20, mass: 1 });
    expect(d.omega0).toBeCloseTo(10, 12);
    expect(d.zeta).toBeCloseTo(1, 12);
  });
  it("classifies the three regimes plus undamped", () => {
    expect(derive(regimes.under!).regime).toBe("underdamped");
    expect(derive(regimes.critical!).regime).toBe("critically-damped");
    expect(derive(regimes.over!).regime).toBe("overdamped");
    expect(derive(regimes.undamped!).regime).toBe("undamped");
  });
  it("uses the epsilon guard around zeta = 1", () => {
    expect(derive({ stiffness: 100, damping: 20 * (1 + 5e-7), mass: 1 }).regime).toBe("critically-damped");
    expect(derive({ stiffness: 100, damping: 20 * (1 - 5e-7), mass: 1 }).regime).toBe("critically-damped");
    expect(derive({ stiffness: 100, damping: 20 * (1 + 1e-4), mass: 1 }).regime).toBe("overdamped");
  });
  it("rejects invalid parameters", () => {
    expect(() => derive({ stiffness: 0, damping: 1, mass: 1 })).toThrow(RangeError);
    expect(() => derive({ stiffness: 1, damping: -1, mass: 1 })).toThrow(RangeError);
    expect(() => derive({ stiffness: 1, damping: 1, mass: 0 })).toThrow(RangeError);
  });
});

describe("initial conditions", () => {
  for (const [name, p] of Object.entries(regimes)) {
    it(`reproduces x0 and v0 at t = 0 (${name})`, () => {
      const s = evaluateSpring(p, { x: 0.3, v: -1.2 }, 1, 0);
      expect(s.x).toBeCloseTo(0.3, 12);
      expect(s.v).toBeCloseTo(-1.2, 12);
      const y = 0.3 - 1;
      expect(s.a).toBeCloseTo((-p.damping * -1.2 - p.stiffness * y) / p.mass, 12);
    });
  }
});

describe("ODE residual", () => {
  // Finite-difference check that the analytic solution satisfies m x'' + c x' + k (x - target) = 0.
  for (const [name, p] of Object.entries(regimes)) {
    it(`satisfies the ODE (${name})`, () => {
      const init = { x: 0, v: 0.7 };
      const target = 1;
      for (const t of [0.05, 0.2, 0.5, 1.1]) {
        const h = 1e-5;
        const a = evaluateSpring(p, init, target, t - h);
        const b = evaluateSpring(p, init, target, t);
        const c = evaluateSpring(p, init, target, t + h);
        const xdd = (a.x - 2 * b.x + c.x) / (h * h);
        const residual = p.mass * xdd + p.damping * b.v + p.stiffness * (b.x - target);
        expect(Math.abs(residual)).toBeLessThan(1e-3);
        expect(b.a).toBeCloseTo((-p.damping * b.v - p.stiffness * (b.x - target)) / p.mass, 12);
      }
    });
  }
});

describe("continuity across the critical boundary", () => {
  it("is C0/C1 continuous in zeta around 1", () => {
    const below = { stiffness: 100, damping: 20 * (1 - 1e-6), mass: 1 };
    const at = { stiffness: 100, damping: 20, mass: 1 };
    const above = { stiffness: 100, damping: 20 * (1 + 1e-6), mass: 1 };
    for (const t of [0.01, 0.1, 0.3, 0.8, 1.5]) {
      const b = evaluateSpring(below, { x: 0, v: 0.4 }, 1, t);
      const m = evaluateSpring(at, { x: 0, v: 0.4 }, 1, t);
      const a = evaluateSpring(above, { x: 0, v: 0.4 }, 1, t);
      expect(Math.abs(b.x - m.x)).toBeLessThan(1e-6);
      expect(Math.abs(a.x - m.x)).toBeLessThan(1e-6);
      expect(Math.abs(b.v - m.v)).toBeLessThan(1e-5);
      expect(Math.abs(a.v - m.v)).toBeLessThan(1e-5);
    }
  });
});

describe("energy", () => {
  it("dissipates monotonically when damped", () => {
    for (const p of [regimes.under!, regimes.critical!, regimes.over!]) {
      let prev = Infinity;
      for (let i = 0; i <= 500; i++) {
        const e = evaluateSpring(p, { x: 0, v: 0 }, 1, i * 0.005).energy;
        expect(e).toBeLessThanOrEqual(prev + 1e-12);
        prev = e;
      }
    }
  });
  it("equals kinetic plus potential", () => {
    const s = evaluateSpring(regimes.under!, { x: 0.2, v: 1 }, 1, 0.33);
    expect(s.energy).toBeCloseTo(s.kinetic + s.potential, 14);
  });
  it("converges asymptotically to the target", () => {
    for (const p of [regimes.under!, regimes.critical!, regimes.over!]) {
      const s = evaluateSpring(p, { x: 0, v: 2 }, 1, 30);
      expect(Math.abs(s.x - 1)).toBeLessThan(1e-6);
      expect(Math.abs(s.v)).toBeLessThan(1e-6);
    }
  });
});

describe("perceptual conversion", () => {
  it("round-trips physical -> perceptual -> physical", () => {
    for (const p of Object.values(regimes)) {
      const back = perceptualToPhysical(physicalToPerceptual(p));
      expect(back.stiffness).toBeCloseTo(p.stiffness, 9);
      expect(back.damping).toBeCloseTo(p.damping, 9);
      expect(back.mass).toBeCloseTo(p.mass, 12);
    }
  });
  it("maps response to the natural period", () => {
    const p = perceptualToPhysical({ response: 0.5, dampingFraction: 0.8 });
    expect(physicalToPerceptual(p).response).toBeCloseTo(0.5, 12);
    expect(derive(p).omega0).toBeCloseTo(2 * Math.PI / 0.5, 10);
  });
});

describe("settling and overshoot", () => {
  it("matches the textbook overshoot exp(-pi zeta / sqrt(1 - zeta^2))", () => {
    const p = { stiffness: 300, damping: 12, mass: 1 };
    const z = derive(p).zeta;
    const expected = Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z));
    const o = computeOvershoot(p, { x: 0, v: 0 }, 1);
    expect(o.relative).toBeCloseTo(expected, 4);
    expect(o.time).not.toBeNull();
  });
  it("has zero overshoot from rest when critically or over damped", () => {
    expect(computeOvershoot(regimes.critical!, { x: 0, v: 0 }, 1).absolute).toBeLessThan(1e-9);
    expect(computeOvershoot(regimes.over!, { x: 0, v: 0 }, 1).absolute).toBeLessThan(1e-9);
  });
  it("returns a settling time after which the motion stays within tolerance", () => {
    for (const p of [regimes.under!, regimes.critical!, regimes.over!]) {
      const ts = computeSettlingTime(p, { x: 0, v: 0 }, 1);
      expect(ts).toBeGreaterThan(0);
      expect(ts).toBeLessThan(60);
      for (let i = 0; i <= 200; i++) {
        const s = evaluateSpring(p, { x: 0, v: 0 }, 1, ts + i * 0.01);
        expect(Math.abs(s.x - 1)).toBeLessThanOrEqual(1.001e-3);
      }
      const before = evaluateSpring(p, { x: 0, v: 0 }, 1, ts * 0.5);
      expect(Math.abs(before.x - 1)).toBeGreaterThan(1e-3);
    }
  });
  it("returns Infinity for an undamped spring", () => {
    expect(computeSettlingTime(regimes.undamped!, { x: 0, v: 0 }, 1)).toBe(Infinity);
  });
});

describe("numerical steppers", () => {
  function integrate(step: typeof stepSpringRK4, p: SpringParams, hz: number, duration: number) {
    let s = { x: 0, v: 0 };
    const n = Math.round(duration * hz);
    let maxErr = 0;
    for (let i = 1; i <= n; i++) {
      s = step(p, s, 1, 1 / hz);
      const ref = evaluateSpring(p, { x: 0, v: 0 }, 1, i / hz);
      maxErr = Math.max(maxErr, Math.abs(s.x - ref.x));
    }
    return maxErr;
  }
  it("RK4 tracks the analytic solution closely at 60 Hz", () => {
    for (const p of [regimes.under!, regimes.critical!, regimes.over!]) {
      expect(integrate(stepSpringRK4, p, 60, 2)).toBeLessThan(1e-4);
    }
  });
  it("RK4 is more accurate than semi-implicit Euler", () => {
    const p = regimes.under!;
    expect(integrate(stepSpringRK4, p, 60, 2)).toBeLessThan(integrate(stepSpringSemiImplicit, p, 60, 2));
  });
  it("both steppers converge as the step shrinks", () => {
    const p = regimes.under!;
    expect(integrate(stepSpringRK4, p, 240, 2)).toBeLessThan(integrate(stepSpringRK4, p, 60, 2));
    expect(integrate(stepSpringSemiImplicit, p, 240, 2)).toBeLessThan(integrate(stepSpringSemiImplicit, p, 60, 2));
  });
  it("samples trajectories with endpoints", () => {
    const tr = sampleTrajectory(regimes.under!, { x: 0, v: 0 }, 1, 1, 60);
    expect(tr.length).toBe(61);
    expect(tr[0]!.x).toBe(0);
    expect(tr[60]!.t).toBeCloseTo(1, 12);
  });
});
