import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GLYPHS, MARK_BOX, MarkFrame, ReactorMark, glyphBounds } from '../src/mark';
import { Avatar } from '../src/chatParts';
import './setup';

afterEach(cleanup);
const css = readFileSync('src/chat.css', 'utf8');

// @req FR:reactor/chat/tori.look
describe('the avatars of Reactor, Tori and Catalyst are one template', () => {
  it('draw the same frame, box and stroke, and differ only in the glyph in the center', () => {
    const shapes = (g: 'atom' | 'asterisk') => {
      const svg = render(<MarkFrame glyph={g} mono />).container.querySelector('svg')!;
      const frame = [...svg.querySelectorAll(':scope > path, :scope > g[stroke=none]')].map((e) => e.outerHTML).join('|');
      return { svg, frame, glyph: svg.querySelector('[data-glyph]')!.getAttribute('data-glyph'), box: svg.getAttribute('viewBox') };
    };
    const [a, b] = [shapes('atom'), shapes('asterisk')];
    expect(a.frame).toBe(b.frame);
    expect(a.box).toBe(b.box);
    expect(a.glyph).not.toBe(b.glyph);
    // The asterisk is a little heavier, so both weigh alike.
    const w = (s: Element) => Number(s.querySelector('[data-glyph]')!.getAttribute('stroke-width'));
    expect(Math.abs(w(a.svg) - w(b.svg))).toBeLessThanOrEqual(1.5);
  });
  it('center every glyph in the box of the circle within half a pixel at the avatar size', () => {
    const cx = MARK_BOX.x + MARK_BOX.w / 2;
    const cy = MARK_BOX.y + MARK_BOX.h / 2;
    const px = 24 / MARK_BOX.w;
    for (const g of Object.keys(GLYPHS) as (keyof typeof GLYPHS)[]) {
      const b = glyphBounds(g);
      expect(Math.abs((b.x0 + b.x1) / 2 - cx) * px).toBeLessThanOrEqual(0.5);
      expect(Math.abs((b.y0 + b.y1) / 2 - cy) * px).toBeLessThanOrEqual(0.5);
    }
  });
  it('give the asterisk and the atom a like visual size', () => {
    const [a, s] = [glyphBounds('atom'), glyphBounds('asterisk')];
    const ratio = (b: typeof a) => Math.max(b.x1 - b.x0, b.y1 - b.y0);
    expect(Math.abs(ratio(a) - ratio(s)) / ratio(a)).toBeLessThan(0.15);
  });
  it('draw the avatars and the About logo with the one component, with no nudge or per-avatar drawing', () => {
    const { container } = render(<><Avatar from="reactor" /><Avatar from="catalyst" /><ReactorMark /></>);
    const marks = [...container.querySelectorAll('svg[data-mark]')];
    expect(marks).toHaveLength(3);
    for (const m of marks) expect(m.getAttribute('viewBox')).toBe(`${MARK_BOX.x} ${MARK_BOX.y} ${MARK_BOX.w} ${MARK_BOX.h}`);
    expect(css).not.toMatch(/\.rx-avm svg[^{]*\{[^}]*translate/);
    expect(readFileSync('src/senders.tsx', 'utf8')).not.toMatch(/M4\.6 2C3\.3/);
  });
});

// @req FR:reactor/chat/tori.look
describe('the circle and the stroke of every mark keep their gradient', () => {
  it('gives each mark that is not mono a gradient of its own, defined inside it, so no reference breaks when another copy is hidden', () => {
    const { container } = render(<><MarkFrame /><MarkFrame glyph="asterisk" /><ReactorMark /></>);
    const ids = [...container.querySelectorAll('svg')].map((svg) => {
      const stroke = svg.getAttribute('stroke') ?? '';
      const id = /^url\(#(.+)\)$/.exec(stroke)?.[1];
      expect(id, 'stroke is a gradient reference').toBeTruthy();
      expect(svg.querySelector(`linearGradient[id="${id}"]`)).not.toBeNull();
      return id;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('fills the circle of each avatar with the cyan-to-violet gradient of the mark, on the Fluent avatar itself so its neutral grey never shows', () => {
    for (const from of ['reactor', 'catalyst', 'claude', 'agent']) {
      const sel = `.rx-av[data-agent='${from}'] .rx-avf`;
      expect(css, from).toMatch(new RegExp(`${sel.replace(/[[\]().']/g, '\\$&')}[^{]*\\{[^}]*background: var\\(--rx-avbg\\)[^}]*color: var\\(--gen-color-text-on-brand\\)`));
    }
    expect(css).toMatch(/--rx-avbg: linear-gradient\(135deg, var\(--gen-color-accent-50\), var\(--gen-color-brand-60\)\)/);
  });
  it('pins the light ramp on the avatar, so the circle is the same dark gradient in the light and the dark theme', () => {
    const { container } = render(<Avatar from="catalyst" size={24} />);
    const f = container.querySelector('.rx-avf')!;
    expect(f.getAttribute('data-gen-theme')).toBe('genesis');
    expect(f.getAttribute('data-gen-mode')).toBe('light');
  });
  it('keeps a white glyph at 4.5:1 or more against both stops of the gradient', () => {
    const values = readFileSync('node_modules/@xerilium/genesis-ui/dist/values.css', 'utf8');
    const block = /\[data-gen-theme=genesis\]:where\(\[data-gen-mode=light\]\) \{([^}]*)\}/.exec(values)![1]!;
    const hex = (n: string) => new RegExp(`--gen-color-${n}: (#[0-9a-f]{6})`).exec(block)![1]!;
    const lum = (h: string) => { const c = [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
    const white = hex('text-on-brand');
    expect(white).toBe('#ffffff');
    for (const stop of [hex('accent-50'), hex('brand-60')]) expect((lum(white) + 0.05) / (lum(stop) + 0.05), stop).toBeGreaterThanOrEqual(4.5);
  });
  it('draws a mono glyph in the text color on that circle', () => {
    const { container } = render(<Avatar from="catalyst" size={24} />);
    expect(container.querySelector('.rx-avm svg')?.getAttribute('stroke')).toBe('currentColor');
  });
});
