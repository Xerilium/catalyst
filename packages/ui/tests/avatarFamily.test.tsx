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
  it('fills the circle of each avatar with the cyan-to-violet gradient of the mark, on a plain div, so no component style can cover it', () => {
    for (const from of ['reactor', 'catalyst', 'claude', 'agent']) {
      const sel = `.rx-av[data-agent='${from}'] .rx-avf`;
      expect(css, from).toMatch(new RegExp(`${sel.replace(/[[\]().']/g, '\\$&')}[^{]*\\{[^}]*background: var\\(--rx-avbg\\)[^}]*color: var\\(--gen-color-text-on-brand\\)`));
    }
    expect(css).toMatch(/--rx-avbg: linear-gradient\(135deg, rgb\(0 102 112\), rgb\(92 50 166\)\)/);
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

// @req FR:reactor/chat/tori.look
describe('every avatar is the one component, a gradient circle', () => {
  it('keeps no Persona and no Fluent avatar outside the one component', () => {
    const { readdirSync } = require('node:fs') as typeof import('node:fs');
    const offenders = readdirSync('src').filter((f) => /\.tsx$/.test(f) && !['chatParts.tsx', 'genesis.tsx'].includes(f)).filter((f) => /<Persona\b|<FluentAvatar\b|<FluentA\b/.test(readFileSync(`src/${f}`, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('never squares an avatar: no rule sets the radius of a Fluent avatar to zero, and the circle keeps its radius', () => {
    expect(css).not.toMatch(/\.fui-Avatar \{[^}]*border-radius: 0/);
    expect(css).toMatch(/\.rx-av \.rx-avf \{[^}]*border-radius: 50%/);
  });
  it('draws the presence chip of the PR agent with the shared avatar, in the gradient circle', async () => {
    const { AgentChip } = await import('../src/AgentPresence');
    const src = readFileSync('src/AgentPresence.tsx', 'utf8');
    expect(src).toMatch(/<Avatar from=/);
    expect(AgentChip).toBeTypeOf('function');
  });
});

describe('the presence chip', () => {
  it('renders a gradient circle avatar with the name and the status beside it, with no Persona', async () => {
    const { AgentChip } = await import('../src/AgentPresence');
    const { container } = render(<AgentChip name="FTK 2505 agent" state="available" onOpen={() => undefined} />);
    expect(container.querySelector('.fui-Persona')).toBeNull();
    const av = container.querySelector('.rx-agentchip .rx-av .rx-avf');
    expect(av).not.toBeNull();
    expect(av!.getAttribute('data-gen-mode')).toBe('light');
    expect(container.querySelector('.rx-agentchip')).toHaveTextContent('FTK 2505 agent');
    expect(container.querySelector('.rx-agentchip')).toHaveTextContent('Available');
  });
});

// @req FR:reactor/chat/tori.look
describe('the avatar geometry rules', () => {
  it('sets the box of the Catalyst and Reactor mark to 50% of the circle and the presence dot to 25% plus its 2px ring, from one size variable, in the shared rules', () => {
    expect(readFileSync('src/settings.css', 'utf8')).toContain('.rx-sm-glyph { width: 50%; height: 50%; }');
    for (const k of ['reactor', 'catalyst', 'claude']) expect(css).toContain(`.rx-av[data-agent='${k}'] .rx-avm`);
    expect(css).toMatch(/\.rx-av\[data-agent='claude'\] \.rx-avm \{ width: calc\(var\(--rx-d\) \* 2 \/ 3\); height: calc\(var\(--rx-d\) \* 2 \/ 3\)/);
    expect(css).toMatch(/\.rx-avm \{[^}]*width: calc\(var\(--rx-d\) \* 0\.66\)[^}]*height: calc\(var\(--rx-d\) \* 0\.66\)/);
    expect(css).toMatch(/\.rx-av \.rx-avb \{[^}]*inset-block-end: 0[^}]*inset-inline-end: 0[^}]*width: calc\(var\(--rx-d\) \* 0\.25 \+ 4px\)/);
    expect(css).not.toMatch(/\.rx-hdav \.rx-avb \{[^}]*(width|inset)/);
  });
  it('gives each avatar its size as the one variable', () => {
    const { container } = render(<Avatar from="reactor" size={48} presence="available" />);
    expect((container.querySelector('.rx-av') as HTMLElement).style.getPropertyValue('--rx-d')).toBe('48px');
  });
});
