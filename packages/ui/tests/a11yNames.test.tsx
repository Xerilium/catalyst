import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QueuePage, SettingsView } from '../src';
import { mk, NOW, ready, rig } from './rig';
import { drive, view } from './driverRig';

/** The name a screen reader reads for a control: its label, its labelling element, its text, or its title. */
function nameOf(e: HTMLElement): string {
  const by = e.getAttribute('aria-labelledby');
  const labelled = by ? by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ') : '';
  return (e.getAttribute('aria-label') || labelled || e.textContent || e.getAttribute('title') || '').trim();
}
const unnamed = () => [...document.querySelectorAll<HTMLElement>('button, [role=button], [role=menuitem], [role=tab], [role=switch], [role=slider], a[href], input:not([type=hidden]), select, textarea')]
  .filter((e) => !nameOf(e) && !(e instanceof HTMLInputElement && e.labels?.length))
  .map((e) => e.outerHTML.slice(0, 120));

/**
 * Every control has an accessible name, also an icon-only one.
 * @req FR:reactor/board-page/look.a11y
 */
describe('a control has an accessible name', () => {
  it('on the board, with the chat, and in the rail', async () => {
    const d = drive(view());
    const r = rig([mk(1, 'approval', { mine: true } as never), mk(2, 'review')], { open: { approval: true, review: true, 'grp-review': true } } as never, {}, { ...d.host, setAction: async () => undefined, setComment: async () => undefined, actions: async () => ({ actions: [], comments: [] }) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    expect(unnamed()).toEqual([]);
    expect(screen.getAllByRole('button').length).toBeGreaterThan(5);
  });
  it('in Settings', async () => {
    const h = { queue: async () => ({ v: 1, at: "2026-12-13T12:00:00Z", user: "me", rows: [], repos: [] }), subscribe: () => () => undefined, act: async () => undefined, open: () => undefined, policy: async () => ({ file: "/x", values: {}, repos: [{ repo: "acme/app", collection: "acme", excluded: false }] }) };
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    await screen.findByRole('heading', { level: 2, name: 'Settings' });
    expect(unnamed()).toEqual([]);
  });
});
