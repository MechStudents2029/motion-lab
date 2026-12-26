import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");
const split = css.indexOf(':root[data-theme="dark"]');
const themes = { light: css.slice(0, split), dark: css.slice(split) };

type Rgb = [number, number, number];

function hex(block: string, token: string): Rgb {
  const m = block.match(new RegExp(`--${token}: #([0-9a-f]{6});`));
  if (!m) throw new Error(`missing token ${token}`);
  return [0, 2, 4].map((i) => parseInt(m[1]!.slice(i, i + 2), 16)) as Rgb;
}

/** WCAG 2 contrast ratio. */
function contrast(a: Rgb, b: Rgb): number {
  const lum = (c: Rgb) => {
    const [r, g, bl] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("theme contrast (WCAG AA, 4.5:1)", () => {
  for (const [name, block] of Object.entries(themes)) {
    it(`${name}: text and trace colours are readable on every surface`, () => {
      for (const fg of ["ink", "ink-2", "ink-3", "accent", "trace-x", "trace-v", "trace-e"]) {
        for (const bg of ["bg", "surface", "surface-2"]) {
          expect(contrast(hex(block, fg), hex(block, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it(`${name}: accent text is readable on a selected preset pill`, () => {
      const alpha = Number(block.match(/--accent-soft: rgba\([^)]*, ([\d.]+)\)/)![1]);
      const accent = hex(block, "accent");
      const pill = hex(block, "surface").map((v, i) => v + (accent[i]! - v) * alpha) as Rgb;
      expect(contrast(accent, pill)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
