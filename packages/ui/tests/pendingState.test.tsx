import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { host, list, mk, rowOf, show } from './queueRig';

afterEach(() => { cleanup(); });

/**
 * The page answers a click at once: while the host works, the row shows its waiting state or the page shows a note, a dialog, or the changed control.
 * @req FR:reactor/board-page/act.progress
 */
describe('the answer to a click', () => {
  const ITEMS = ['Refresh', 'Pin', 'Approve', 'Live test', 'Assist', 'Snooze', 'Assign…', 'Review', 'Message agent…', 'Importance'];
  it.each(ITEMS)('shows %s as answered right after the click, before the host does', async (name) => {
    const user = userEvent.setup();
    const never = () => new Promise<undefined>(() => undefined);
    const spies = { setAction: vi.fn(never), setComment: vi.fn(never), post: vi.fn(never), act: vi.fn(never), open: vi.fn() };
    const rows = list([mk(1, 'approval', { autopilotAvailable: true, mine: true } as never, { author: 'me' })]);
    const h = host(rows, { actions: vi.fn(async () => ({ actions: [], comments: [] })), ...spies } as never);
    await show(h);
    const before = document.body.innerHTML;
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    const item = screen.getAllByRole('menuitem').find((m) => (m.textContent ?? '').trim().startsWith(name));
    expect(item, `${name} is in the menu`).toBeDefined();
    await user.click(item!);
    // A dialog that asks first is answered by its main button.
    const dlg = screen.queryByRole('alertdialog');
    if (dlg) await user.click(within(dlg).getAllByRole('button').at(-1)!);
    const called = Object.values(spies).some((s) => s.mock.calls.length > 0);
    const waits = !!document.querySelector('[aria-busy=true], [data-busy], [role=status], [role=alert], [role=dialog], [role=alertdialog]');
    const changed = !!document.querySelector('[aria-pressed=true], [data-pinned]');
    expect(called || waits || changed, `${name}: the click shows nothing`).toBe(true);
    if (called && name !== 'Review' && name !== 'Refresh') expect(waits || changed, `${name}: the host works, and the page shows no waiting state`).toBe(true);
  });
});
