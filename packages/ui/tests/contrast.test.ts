import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

/** The text and background pairs of the theme, read from the Genesis values, in light and dark. */
const CSS = readFileSync(createRequire(import.meta.url).resolve('@xerilium/genesis-ui/values.css'), 'utf8');

function tokens(mode: 'light' | 'dark'): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of CSS.matchAll(/(\[data-gen-theme=genesis\]:where\(\[data-gen-mode=(light|dark)\]\)|\[data-gen-mode=(light|dark)\])\s*\{([^}]*)\}/g)) {
    if ((m[2] ?? m[3]) !== mode) continue;
    for (const d of m[4]!.matchAll(/(--gen-[a-z0-9-]+):\s*([^;]+);/g)) map.set(d[1]!, d[2]!.trim());
  }
  return map;
}
function resolve(map: Map<string, string>, name: string, depth = 0): string | undefined {
  const v = map.get(name);
  if (!v || depth > 8) return undefined;
  const ref = v.match(/^var\((--gen-[a-z0-9-]+)\)$/);
  return ref ? resolve(map, ref[1]!, depth + 1) : v;
}
function rgb(c: string): [number, number, number, number] | undefined {
  let m = c.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (m) return [parseInt(m[1]!.slice(0, 2), 16), parseInt(m[1]!.slice(2, 4), 16), parseInt(m[1]!.slice(4, 6), 16), m[2] ? parseInt(m[2], 16) / 255 : 1];
  m = c.match(/^#([0-9a-f]{3})$/i);
  if (m) return [...m[1]!].map((x) => parseInt(x + x, 16)) as unknown as [number, number, number, number];
  m = c.match(/^rgba?\(([^)]+)\)$/);
  if (m) { const p = m[1]!.split(/[ ,/]+/).map(Number); return [p[0]!, p[1]!, p[2]!, p[3] ?? 1]; }
  return undefined;
}
const lum = ([r, g, b]: number[]) => { const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!); };
function ratio(fg: string, bg: string, under: [number, number, number, number]): number | undefined {
  const f = rgb(fg), b = rgb(bg);
  if (!f || !b) return undefined;
  const mix = (top: number[], base: number[]) => top.slice(0, 3).map((v, i) => v * top[3]! + base[i]! * (1 - top[3]!));
  const back = mix(b, under), front = mix(f, back);
  const [a, c] = [lum(front), lum(back)];
  return (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05);
}

const SURFACES = ['surface-1', 'surface-2', 'surface-raised'];
const BODY_TEXT = ['text-primary', 'text-secondary'];
const STATUS = ['info', 'success', 'warning', 'error'];

/** @req FR:reactor/board-page/look.contrast */
describe('the contrast of the theme', () => {
  for (const mode of ['light', 'dark'] as const) {
    it(`gives body text 4.5:1 and status text 4.5:1 on its own background, and a focus ring 3:1, in ${mode}`, () => {
      const t = tokens(mode);
      const get = (n: string) => resolve(t, `--gen-color-${n}`) ?? '';
      const page = rgb(get('surface-1')) ?? [255, 255, 255, 1];
      const low: string[] = [];
      const check = (fg: string, bg: string, min: number) => { const r = ratio(get(fg), get(bg), page); if (r === undefined) low.push(`${fg} on ${bg}: unreadable (${get(fg)} / ${get(bg)})`); else if (r < min) low.push(`${fg} on ${bg}: ${r.toFixed(2)} < ${min}`); };
      for (const f of BODY_TEXT) for (const s of SURFACES) check(f, s, 4.5);
      for (const s of STATUS) { check(`status-${s}-fg`, `status-${s}-bg`, 4.5); check(`status-${s}-fg`, 'surface-1', 4.5); }
      // Text on the brand color: white in light mode, the dark surface in dark mode (`--rx-on-brand` in page.css).
      check(mode === 'light' ? 'text-on-brand' : 'surface-1', 'brand-50', 4.5);
      for (const s of SURFACES) check('brand-50', s, 3);
      expect(low).toEqual([]);
    });
  }
});
