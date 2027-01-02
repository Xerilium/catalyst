import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Ribbons } from '../src/mark';
import { FRAME_MS, MAX_GAIN, RIBBONS, STRIDE, startRibbons, strip } from '../src/ribbons';

const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/about.css'), 'utf8') as string;
const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/ribbons.ts'), 'utf8') as string;
const ASPECT = 1776 / 732;
const TIMES = [0, 7.3, 21, 64, 150];

/** The vertices of one strip as records. */
const verts = (i: number, t: number) => {
  const d = strip(RIBBONS[i]!, t, ASPECT, 450);
  return Array.from({ length: d.length / STRIDE }, (_, k) => {
    const [x, y, u, v, gain, alpha, , , wpx, facing] = d.slice(k * STRIDE, (k + 1) * STRIDE);
    return { x: x!, y: y!, u: u!, v: v!, gain: gain!, alpha: alpha!, wpx: wpx!, facing: facing! };
  });
};

/** A WebGL context that records each call. A constant reads as its own name. */
function fakeGl() {
  const calls: Record<string, unknown[][]> = {};
  const gl = new Proxy({}, {
    get: (_, k: string) => /^[A-Z_0-9]+$/.test(k) ? k : (...a: unknown[]) => { (calls[k] ??= []).push(a); return k.startsWith('get') || k.startsWith('create') ? {} : undefined; },
  }) as WebGLRenderingContext;
  return { gl, calls, draws: () => (calls.clear ?? []).length };
}

const stops: (() => void)[] = [];
/** Starts the ribbons, and stops them when the test ends. */
const start = (canvas: HTMLCanvasElement) => { const stop = startRibbons(canvas); stops.push(stop); return stop; };

/** The browser around one canvas: frames, the clock, the viewport, the tab, and the motion setting. */
function world(o: { reduced?: boolean; gl?: boolean; mode?: string } = {}) {
  const w = { now: 0, frames: [] as FrameRequestCallback[], io: null as null | ((e: { isIntersecting: boolean }[]) => void), reduced: o.reduced ?? false, onReduced: null as null | (() => void), hidden: false };
  const f = fakeGl();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => w.frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { delete w.frames[id - 1]; });
  vi.stubGlobal('IntersectionObserver', class { constructor(cb: never) { w.io = cb; } observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (q: string) => ({ get matches() { return q.includes('reduced-motion') && w.reduced; }, addEventListener: (_: string, cb: () => void) => { w.onReduced = cb; }, removeEventListener: () => undefined }));
  vi.spyOn(performance, 'now').mockImplementation(() => w.now);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => w.hidden);
  const canvas = document.createElement('canvas');
  if (o.mode) canvas.style.setProperty('--rx-rib-mode', o.mode);
  vi.spyOn(canvas, 'getContext').mockImplementation((() => (o.gl === false ? null : f.gl)) as never);
  Object.defineProperty(canvas, 'clientWidth', { value: 1000 });
  Object.defineProperty(canvas, 'clientHeight', { value: 412 });
  document.body.append(canvas);
  /** Runs the pending frames `n` times, `ms` apart. */
  const run = (n: number, ms: number) => { for (let i = 0; i < n; i++) { w.now += ms; const q = w.frames.filter(Boolean); w.frames.length = 0; q.forEach((cb) => cb(w.now)); } };
  const pending = () => w.frames.filter(Boolean).length;
  const see = (on: boolean) => w.io!([{ isIntersecting: on }]);
  const tab = (hidden: boolean) => { w.hidden = hidden; document.dispatchEvent(new Event('visibilitychange')); };
  return { ...f, w, canvas, run, pending, see, tab };
}

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => { stops.splice(0).forEach((stop) => stop()); vi.restoreAllMocks(); });

describe('ribbon shape', () => {
  /** @req FR:reactor/board-page/settings.about.ribbons.silk */
  it('twists each ribbon, and makes it brightest, within a limit, where it turns edge-on', () => {
    RIBBONS.forEach((_, i) => {
      const all = verts(i, 21).filter((p) => p.alpha > 0.6 * RIBBONS[i]!.power);
      const narrow = all.reduce((a, b) => (b.wpx < a.wpx ? b : a));
      const wide = all.reduce((a, b) => (b.wpx > a.wpx ? b : a));
      expect(wide.wpx, `ribbon ${i} width`).toBeGreaterThan(narrow.wpx * 4);
      expect(narrow.gain, `ribbon ${i} gain`).toBeGreaterThan(wide.gain * 1.5);
      for (const p of all) expect(p.gain).toBeLessThanOrEqual(MAX_GAIN);
    });
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.silk */
  it('shades across the ribbon in the shader: a crisp lit edge, a soft translucent fall-off, and fine strands', () => {
    expect(src).toMatch(/float line *=/);
    expect(src).toMatch(/float fill *=/);
    expect(src).toMatch(/float strands *=/);
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.span */
  it('runs every ribbon across the whole card, from the left edge to the right edge, at any time', () => {
    for (const t of TIMES) RIBBONS.forEach((r, i) => {
      const v = verts(i, t), xs = v.map((p) => (p.x + 1) / 2);
      expect(Math.min(...xs), `ribbon ${i} left at ${t}s`).toBeLessThanOrEqual(0);
      expect(Math.max(...xs), `ribbon ${i} right at ${t}s`).toBeGreaterThanOrEqual(1);
      const lit = v.filter((p) => p.alpha > 0.5 * r.power).map((p) => (p.x + 1) / 2);
      expect(Math.min(...lit), `ribbon ${i} lit left at ${t}s`).toBeLessThan(0.2);
      expect(Math.max(...lit), `ribbon ${i} lit right at ${t}s`).toBeGreaterThan(0.8);
      expect(v[0]!.alpha).toBe(0);
      expect(v.at(-1)!.alpha).toBe(0);
    });
    expect(src).not.toMatch(/CLEAR_X/);
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.count */
  it('draws two ribbons along the bottom of the card, and none along the top', () => {
    expect(RIBBONS).toHaveLength(2);
    expect(RIBBONS.every((r) => r.group === 0 && Math.min(r.from[1], r.to[1]) > 0.5)).toBe(true);
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.motion */
  it('moves with time, slowly', () => {
    const a = verts(0, 10), b = verts(0, 11), c = verts(0, 40);
    const shift = (p: typeof a, q: typeof a) => Math.max(...p.map((v, k) => Math.hypot(v.x - q[k]!.x, v.y - q[k]!.y)));
    expect(shift(a, b)).toBeGreaterThan(0);
    expect(shift(a, b)).toBeLessThan(0.03);
    expect(shift(a, c)).toBeGreaterThan(shift(a, b));
  });
});

describe('ribbon drawing', () => {
  /**
   * @req FR:reactor/board-page/settings.about.ribbons
   * @req FR:reactor/board-page/settings.about.ribbons.code
   */
  it('is one hidden canvas in the card, with no image and no image file in the code', () => {
    const { container } = render(<Ribbons />);
    const c = container.querySelectorAll('canvas[data-ribbons]');
    expect(c).toHaveLength(1);
    expect(c[0]).toHaveAttribute('aria-hidden', 'true');
    expect(c[0]).toHaveClass('rx-rib');
    expect(container.querySelector('img, svg, image')).toBeNull();
    expect(src).not.toMatch(/\.(png|jpe?g|webp|avif|svg)\b|data:image|texImage2D/);
    expect(css).not.toMatch(/url\(/);
    expect(css).toMatch(/\.rx-acard \{[^}]*overflow: *hidden/);
    expect(css).toMatch(/\.rx-rib \{[^}]*z-index: *-1/);
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.blend */
  it('adds light on the dark card and multiplies color into the light card', () => {
    const dark = world({ mode: 'add' });
    start(dark.canvas);
    expect(dark.calls.blendFunc!.at(-1)).toEqual(['ONE', 'ONE']);
    expect(dark.calls.clearColor!.at(-1)).toEqual([0, 0, 0, 1]);
    const light = world({ mode: 'multiply' });
    start(light.canvas);
    expect(light.calls.blendFunc!.at(-1)).toEqual(['DST_COLOR', 'ZERO']);
    expect(light.calls.clearColor!.at(-1)).toEqual([1, 1, 1, 1]);
    expect(css).toMatch(/\.rx-about \{[^}]*--rx-blend: *multiply/);
    expect(css).toMatch(/\[data-gen-mode=dark\]\) \.rx-about \{[^}]*--rx-blend: *screen/);
    expect(css).toMatch(/\.rx-rib \{[^}]*mix-blend-mode: *var\(--rx-blend\)/);
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.motion */
  it('draws on and on while in view, at no more than 30 frames a second', () => {
    const w = world();
    start(w.canvas);
    w.see(true);
    const first = w.draws();
    w.run(60, 1000 / 60);
    expect(w.draws() - first).toBeGreaterThanOrEqual(28);
    expect(w.draws() - first).toBeLessThanOrEqual(31);
    expect(FRAME_MS).toBeGreaterThanOrEqual(1000 / 30 - 1);
    expect(w.pending()).toBe(1);
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.pause */
  it('stops drawing off screen and in a hidden tab, and goes on when both end', () => {
    const w = world();
    const stop = start(w.canvas);
    w.see(true);
    w.run(4, 40);
    w.see(false);
    const n = w.draws();
    w.run(10, 40);
    expect(w.draws()).toBe(n);
    expect(w.pending()).toBe(0);
    w.see(true);
    w.run(3, 40);
    expect(w.draws()).toBeGreaterThan(n);
    w.tab(true);
    const m = w.draws();
    w.run(10, 40);
    expect(w.draws()).toBe(m);
    expect(w.pending()).toBe(0);
    w.tab(false);
    w.run(3, 40);
    expect(w.draws()).toBeGreaterThan(m);
    stop();
    expect(w.pending()).toBe(0);
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.still */
  it('shows one still frame and runs no loop under reduced motion', () => {
    const w = world({ reduced: true });
    start(w.canvas);
    w.see(true);
    w.run(10, 40);
    expect(w.draws()).toBeGreaterThanOrEqual(1);
    const n = w.draws();
    w.run(10, 40);
    expect(w.draws()).toBe(n);
    expect(w.pending()).toBe(0);
    w.w.reduced = false;
    w.w.onReduced!();
    w.run(3, 40);
    expect(w.draws()).toBeGreaterThan(n);
  });
  /** @req FR:reactor/board-page/settings.about.ribbons.none */
  it('leaves the card with no ribbons when there is no WebGL', () => {
    const w = world({ gl: false });
    expect(() => start(w.canvas)()).not.toThrow();
    expect(w.canvas.hidden).toBe(true);
    expect(w.pending()).toBe(0);
  });
});
