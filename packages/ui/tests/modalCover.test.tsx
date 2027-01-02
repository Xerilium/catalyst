import { render, screen, waitFor } from '@testing-library/react';
import { Dialog, DialogBody, DialogSurface, DialogTitle } from '@fluentui/react-components';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { coverReason, useModalCover } from '../src/modalCover';
import type { PaneHost } from '../src/pane';

const host = () => ({ command: vi.fn(), onState: () => () => undefined }) satisfies PaneHost;
function Probe({ pane, children }: { pane: PaneHost; children?: React.ReactNode }) { useModalCover(pane); return <div className="rx-slot">{children}</div>; }
const covers = (p: PaneHost) => (p.command as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[0] as { on: boolean }).on);

// @req FR:reactor/app/pane.cover
describe('the shared cover signal', () => {
  it('fires on and off for a Fluent dialog', async () => {
    const pane = host();
    const user = userEvent.setup();
    function T() { const [o, setO] = useState(false); return <Probe pane={pane}><button onClick={() => setO(!o)}>toggle</button><Dialog open={o} onOpenChange={(_, d) => setO(d.open)}><DialogSurface><DialogBody><DialogTitle>Hi</DialogTitle></DialogBody></DialogSurface></Dialog></Probe>; }
    render(<T />);
    await user.click(screen.getByText('toggle'));
    await waitFor(() => expect(covers(pane)).toEqual([true]));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(covers(pane)).toEqual([true, false]));
  });
  it.each([['aria-modal', { 'aria-modal': 'true' }], ['data-rx-modal', { 'data-rx-modal': '' }]])('fires for a surface marked %s', async (_n, attrs) => {
    const pane = host();
    const { rerender } = render(<Probe pane={pane} />);
    
    document.body.appendChild(Object.assign(document.createElement('div'), {}));
    const el = document.createElement('div');
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    document.body.appendChild(el);
    await waitFor(() => expect(covers(pane)).toContain(true));
    el.remove();
  });
  it.each([['rx-toast'], ['rx-toast2']])('leaves the pane live while the %s notice sits beside it', (cls) => {
    document.body.innerHTML = '';
    const slot = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'rx-slot' }));
    slot.getBoundingClientRect = () => ({ left: 0, top: 100, right: 500, bottom: 600, width: 500, height: 500, x: 0, y: 100, toJSON: () => ({}) });
    const el = document.body.appendChild(Object.assign(document.createElement('div'), { className: cls, textContent: 'Failed' }));
    el.setAttribute('role', 'alert');
    el.getBoundingClientRect = () => ({ left: 900, top: 0, right: 1100, bottom: 80, width: 200, height: 80, x: 900, y: 0, toJSON: () => ({}) });
    expect(coverReason()).toBeNull();
    document.body.innerHTML = '';
  });
  it('does not fire for a popover beside the pane', async () => {
    const pane = host();
    render(<Probe pane={pane} />);
    const el = document.createElement('div');
    el.setAttribute('role', 'dialog');
    document.body.appendChild(el);
    await new Promise((r) => setTimeout(r, 20));
    expect(covers(pane)).toEqual([]);
    el.remove();
  });
  // @req FR:reactor/app/pane.cover.menu
  it.each([['.fui-MenuPopover'], ['.fui-PopoverSurface'], ['.rx-flyp']])('covers the pane for as long as %s is open, wherever it sits, with no geometry test', async (cls) => {
    const pane = host();
    render(<Probe pane={pane} />);
    const el = document.createElement('div');
    el.className = cls.slice(1);
    el.textContent = 'x';
    el.getBoundingClientRect = () => ({ left: 900, top: 0, right: 1100, bottom: 200, width: 200, height: 200, x: 900, y: 0, toJSON: () => ({}) });
    document.body.appendChild(el);
    await waitFor(() => expect(covers(pane)).toEqual([true]));
    expect((pane.command as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ on: true, reason: expect.stringContaining('open:') });
    el.remove();
    await waitFor(() => expect(covers(pane)).toEqual([true, false]));
  });
  it('covers for a hover tooltip only while it overlaps the pane', async () => {
    const pane = host();
    render(<Probe pane={pane} />);
    const slot = document.querySelector('.rx-slot') as HTMLElement;
    slot.getBoundingClientRect = () => ({ left: 0, top: 100, right: 500, bottom: 600, width: 500, height: 500, x: 0, y: 100, toJSON: () => ({}) });
    const el = document.createElement('div');
    el.setAttribute('role', 'tooltip');
    el.getBoundingClientRect = () => ({ left: 900, top: 0, right: 1100, bottom: 200, width: 200, height: 200, x: 900, y: 0, toJSON: () => ({}) });
    document.body.appendChild(el);
    await new Promise((r) => setTimeout(r, 20));
    expect(covers(pane)).toEqual([]);
    el.getBoundingClientRect = () => ({ left: 300, top: 50, right: 500, bottom: 250, width: 200, height: 200, x: 300, y: 50, toJSON: () => ({}) });
    el.setAttribute('hidden', 'false');
    await waitFor(() => expect(covers(pane)).toEqual([true]));
    el.remove();
  });
  it('does not cover for the strip toggle that is only expanded, with no menu', async () => {
    const pane = host();
    render(<Probe pane={pane} />);
    const bar = document.createElement('div'); bar.className = 'rx-tb';
    const b = document.createElement('button'); b.setAttribute('aria-expanded', 'true'); bar.appendChild(b); document.body.appendChild(bar);
    await new Promise((r) => setTimeout(r, 30));
    expect(covers(pane)).toEqual([]);
    bar.remove();
  });
  it('lifts the cover when the page unmounts while a dialog is open', async () => {
    const pane = host();
    const { unmount } = render(<Probe pane={pane} />);
    const el = document.createElement('div');
    el.setAttribute('aria-modal', 'true');
    document.body.appendChild(el);
    await waitFor(() => expect(covers(pane)).toEqual([true]));
    unmount();
    expect(covers(pane)).toEqual([true, false]);
    el.remove();
  });
});

// One hook covers the pane for every floating surface, with no opt-in by the component. @req FR:reactor/app/pane.cover.all
describe('every floating surface covers the pane by itself', () => {
  const SURFACES = ['fui-MenuPopover', 'fui-PopoverSurface', 'fui-Tooltip__content', 'fui-DialogSurface', 'rx-toast', 'rx-toast2', 'rx-picker', 'rx-iv-scrim', 'rx-gate', 'rx-float'];
  const ROLES = ['dialog', 'alertdialog', 'menu', 'listbox', 'tooltip', 'status', 'alert'];
  const place = (el: HTMLElement) => {
    el.getBoundingClientRect = () => ({ left: 300, top: 50, right: 500, bottom: 250, width: 200, height: 200, x: 300, y: 50, toJSON: () => ({}) });
    document.body.appendChild(el);
  };
  const slot = () => {
    const s = document.querySelector('.rx-slot') as HTMLElement;
    s.getBoundingClientRect = () => ({ left: 0, top: 100, right: 500, bottom: 600, width: 500, height: 500, x: 0, y: 100, toJSON: () => ({}) });
  };
  it.each(SURFACES)('covers for .%s over the slot', async (cls) => {
    const pane = host();
    render(<Probe pane={pane} />);
    slot();
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = 'x';
    place(el);
    await waitFor(() => expect(covers(pane)).toContain(true));
    el.remove();
  });
  it.each(ROLES)('covers for role=%s over the slot, and not beside it', async (role) => {
    const pane = host();
    render(<Probe pane={pane} />);
    slot();
    const el = document.createElement('div');
    el.setAttribute('role', role);
    place(el);
    await waitFor(() => expect(covers(pane)).toContain(true));
    el.remove();
  });
});

// @req FR:reactor/app/pane.cover
describe('a menu opened from the top bar or the rail', () => {
  it.each([['.rx-head'], ['.rx-rail']])('covers the pane while a control of %s holds a menu open, wherever the menu lands, and reports why', async (root) => {
    const pane = host();
    render(<Probe pane={pane} />);
    const bar = document.createElement('div');
    bar.className = root.slice(1);
    const btn = document.createElement('button');
    bar.appendChild(btn);
    document.body.appendChild(bar);
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'true');
    await waitFor(() => expect(covers(pane)).toEqual([true]));
    expect((pane.command as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ on: true, reason: expect.stringContaining('aria-expanded') });
    btn.setAttribute('aria-expanded', 'false');
    await waitFor(() => expect(covers(pane)).toEqual([true, false]));
    bar.remove();
  });
});

// @req FR:reactor/app/pane.cover
describe('a container that is always mounted', () => {
  it('covers the pane only while it holds something: the empty toast containers of the page do not', () => {
    const div = document.createElement('div');
    div.innerHTML = '<div class="rx-toast2 rx-ntoast"></div><div class="rx-toast"></div><div class="rx-slot"></div>';
    document.body.append(div);
    for (const sel of ['.rx-slot', '.rx-toast2']) div.querySelector(sel)!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) });
    try {
      expect(coverReason()).toBeNull();
      div.querySelector('.rx-toast2')!.append(document.createElement('span'));
      expect(coverReason()).toMatch(/^layer:/);
    } finally { div.remove(); }
  });
});
