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
