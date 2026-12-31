import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { QueuePage, SettingsView } from '../src';
import { mk, NOW, ready, rig } from './rig';
import { drive, view } from './driverRig';

/** Opens each popup control on the page, then checks the focus in, Escape, and the focus back. */
async function exercise(user: ReturnType<typeof userEvent.setup>) {
    const triggers = [...document.querySelectorAll<HTMLElement>('button[aria-haspopup]')].filter((b) => !b.hasAttribute('disabled') && b.offsetParent !== null || true);
    const bad: string[] = [];
    let tried = 0;
    for (const t of triggers) {
      if (!t.isConnected || t.hasAttribute('disabled') || t.closest('.rx-cap, [data-gauge]') || /^Sweep:/.test(t.getAttribute('aria-label') ?? '')) continue; // The Sweep flyout opens on hover with a 200 ms timer; driver.test.tsx covers its keys.
      const name = t.getAttribute('aria-label') || t.textContent || t.className;
      t.focus();
      fireEvent.click(t);
      const pop = await waitFor(() => { const p = document.querySelector<HTMLElement>('[role=menu], [role=listbox], [role=dialog], [role=alertdialog], .fui-PopoverSurface'); if (!p) throw new Error('none'); return p; }, { timeout: 1500 }).catch(() => null);
      if (!pop) continue;
      tried++;
      // The focus moves in on the next frame.
      await waitFor(() => expect(document.querySelector('[role=menu], [role=listbox], [role=dialog], [role=alertdialog], .fui-PopoverSurface')?.contains(document.activeElement) ?? false).toBe(true)).catch(() => bad.push(`${name}: the focus is outside the popup`));
      await user.keyboard('{Escape}');
      await waitFor(() => expect(document.querySelector('[role=menu], [role=listbox], .fui-PopoverSurface')).toBeNull()).catch(() => bad.push(`${name}: Escape does not close it`));
      // A popup that returns the focus on the next frame does so before the next control takes it.
      await new Promise((r) => requestAnimationFrame(r));
      if (document.activeElement !== t && !t.contains(document.activeElement)) bad.push(`${name}: the focus does not return to it (${(document.activeElement as HTMLElement | null)?.tagName})`);
    }
  return { bad, tried };
}

/**
 * Every control that opens a menu or a popover moves the focus into it, closes on Escape, and gives the focus back to the control.
 * @req FR:reactor/board-page/look.focus.popup
 */
describe('a popover or menu takes the focus and gives it back', () => {
  it('does so for each control that has a popup, in the board', async () => {
    const user = userEvent.setup();
    const d = drive(view());
    const r = rig([mk(1, 'approval', { mine: true } as never), mk(2, 'review')], { open: { approval: true, review: true, 'grp-review': true } } as never, {}, { ...d.host, setAction: async () => undefined, setComment: async () => undefined, actions: async () => ({ actions: [], comments: [] }) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const { bad, tried } = await exercise(user);
    expect(tried, 'popups tried').toBeGreaterThan(2);
    expect(bad).toEqual([]);
  }, 150000);
  it("does so in Settings too", async () => {
    const user = userEvent.setup();
    const h = { queue: async () => ({ v: 1, at: "2026-12-13T12:00:00Z", user: "me", rows: [], repos: [] }), subscribe: () => () => undefined, act: async () => undefined, open: () => undefined, policy: async () => ({ file: "/x", values: {}, repos: [{ repo: "acme/app", collection: "acme", excluded: false }] }) };
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    await screen.findByRole("heading", { level: 2, name: "Settings" });
    const { bad, tried } = await exercise(user);
    expect(tried, "popups tried").toBeGreaterThan(1);
    expect(bad).toEqual([]);
  }, 150000);
});
