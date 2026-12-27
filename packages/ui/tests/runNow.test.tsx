import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { mk, rig, show } from './rig';

const rowOf = (n: number) => document.querySelector(`li.rx-row[data-key="acme/app#${n}"]`) as HTMLElement;

// @req FR:reactor/board-page/act.run-now
describe('Run now on a queued row', () => {
  it('shows a primary icon button and the first menu item for a PR that waits in the queue, and sends run-now', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => ({ ok: true }));
    await show(rig([mk(1, 'pending', { queued: { sub: 'review' } }), mk(2, 'pending', { queued: { sub: 'running' } })], { open: { pending: true, 'pending:review': true, 'pending:running': true } } as never, {}, { setAction } as never));
    const btn = within(rowOf(1)).getByRole('button', { name: 'Run now' });
    expect(btn.className).toContain('rx-runnow');
    expect(within(rowOf(2)).queryByRole('button', { name: 'Run now' })).toBeNull();
    await user.click(within(rowOf(1)).getByRole('button', { name: /^Action/ }));
    const items = await screen.findAllByRole('menuitem');
    // The row of icons is first; Run now opens the list below it.
    expect(items[0]!.closest('.rx-cbar')).not.toBeNull();
    expect(items.filter((i) => !i.closest('.rx-cbar'))[0]).toHaveTextContent('Run now');
    await user.keyboard('{Escape}');
    await user.click(btn);
    expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'run-now' }));
  });
});

// @req FR:reactor/board-page/open.rows.queued.meta
describe('the meta line of a queued row', () => {
  it('keeps the cause that every row of the group shares in a tooltip, shows only what differs, and stays on one line', async () => {
    await show(rig([mk(1, 'pending', { queued: { sub: 'update', why: '3 status updates run at once', origin: 'auto', autopilot: true, approved: false } })], { open: { pending: true, 'pending:update': true } } as never));
    const row = rowOf(1);
    expect(within(row).queryByText('3 status updates run at once')).toBeNull();
    const tags = [...row.querySelectorAll('[data-cell=extras] .rx-qtag')].map((e) => e.textContent);
    expect(tags).toEqual(['Found by Auto-sweep', 'Waiting for approval']);
    expect((row.querySelector('[data-cell=extras] .rx-qtag') as HTMLElement).title).toBe('3 status updates run at once');
    expect(row.getAttribute('data-group')).toBe('pending');
  });
  it('lets the extras of a queued row truncate on one line, and never clips the milestone chip', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(__dirname, '../src/page.css'), 'utf8');
    expect(css).toMatch(/\.rx-row\[data-group=pending\] \[data-cell=extras\]\.rx-ex \{[^}]*flex-wrap: nowrap[^}]*overflow: hidden/);
    expect(css).toMatch(/\.rx-row\[data-group=pending\] \.rx-qtag \{[^}]*text-overflow: ellipsis/);
  });
});

// @req FR:reactor/board-page/open.rows.queued.reason
describe('the reason a queued row is next', () => {
  it('says your request, or the importance label, as the one reason of the row', async () => {
    await show(rig([mk(1, 'pending', { queued: { sub: 'review', origin: 'asked', rank: 1 } }), mk(2, 'pending', { queued: { sub: 'review', origin: 'auto' }, flags: ['blocker'] }), mk(3, 'pending', { queued: { sub: 'review', origin: 'asked', rank: 2 } })], { open: { pending: true, 'pending:review': true } } as never));
    expect(rowOf(1).querySelector('.rx-qreason')).toHaveTextContent('Running next');
    expect(rowOf(2).querySelector('.rx-qreason')).toHaveTextContent('Release blocker');
    expect(rowOf(3).querySelector('.rx-qreason')).toHaveTextContent('Next: Your request');
  });
  it('uses the reason of the host, with the wait of a PR that waited too long', async () => {
    const since = new Date(Date.now() - 5 * 3_600_000).toISOString();
    await show(rig([mk(1, 'pending', { queued: { sub: 'update', origin: 'auto', nextReason: 'waited', since } }), mk(2, 'pending', { queued: { sub: 'update', origin: 'auto', nextReason: 'pinned' } })], { open: { pending: true, 'pending:update': true } } as never));
    expect(rowOf(1).querySelector('.rx-qreason')?.textContent).toMatch(/^Waited /);
    expect(rowOf(2).querySelector('.rx-qreason')).toHaveTextContent('Pinned');
  });
});
