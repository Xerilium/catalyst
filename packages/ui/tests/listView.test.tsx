import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PageState, QueueRow } from '@xerilium/catalyst-queue/schema';
import { mk, list, host, show, rowOf } from './queueRig';

/** A host that keeps the page state, so a test reads what the page saved. */
const kept = (rows: QueueRow[], start: PageState = {}) => {
  const saves: PageState[] = [];
  const hh = host(list(rows), { state: vi.fn(async (next?: PageState) => { if (next) { saves.push(structuredClone(next)); return next; } return start; }) });
  return { hh, saves };
};
const numbers = () => [...document.querySelectorAll<HTMLElement>('li.rx-row[data-key]')].map((e) => Number(e.dataset.key!.split('#')[1]));
const headers = () => screen.queryAllByRole('button').filter((b) => b.hasAttribute('data-group'));
const rows = [
  mk(1, 'approval', {}, { rank: 3, rankWhy: '3 min' }),
  mk(2, 'approval', {}, { rank: 1, rankWhy: 'v16 · unblocks 4' }),
  mk(3, 'decision', {}, { rank: 2, rankWhy: 'v16 · blocker' }),
  mk(4, 'waiting', {}, { rank: 4, rankWhy: 'waits on others' }),
];
const pick = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole('button', { name: /^List/ }));
  await user.click(await screen.findByRole('menuitemradio', { name }));
};

describe('the List choice', () => {
  // @req FR:reactor/board-page/open.list
  // @req FR:reactor/board-page/open.list.keep
  it('offers Layered, Flat, and Ranked in the command bar, Layered at first, and saves the pick', async () => {
    const user = userEvent.setup();
    const { hh, saves } = kept(rows);
    await show(hh);
    await user.click(within(screen.getByRole('toolbar', { name: 'List commands' })).getByRole('button', { name: /^List/ }));
    const items = await screen.findAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['Layered', 'Flat', 'Ranked']);
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
    await user.click(items[2]!);
    await waitFor(() => expect(saves.at(-1)?.layout).toBe('ranked'));
    await pick(user, 'Flat');
    await waitFor(() => expect(saves.at(-1)?.layout).toBe('flat'));
    expect(headers().length).toBeGreaterThan(0);
  });
  // @req FR:reactor/board-page/open.list.guide
  it('opens the groups guide from the menu', async () => {
    const user = userEvent.setup();
    await show(kept(rows).hh);
    await user.click(screen.getByRole('button', { name: /^List/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'What are the groups?' }));
    expect(await screen.findByRole('dialog', { name: 'PR groups' })).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.list
  // @req FR:reactor/queue/list.rank
  it('orders the rows inside each group by rank', async () => {
    await show(kept(rows, { open: { approval: true }, layout: 'flat' }).hh);
    expect(numbers().slice(0, 2)).toEqual([2, 1]);
  });
});

describe('the ranked list', () => {
  // @req FR:reactor/board-page/open.list.ranked
  // @req FR:reactor/board-page/open.list.ranked.why
  it('shows the PRs that need the owner in one list with no groups, in score order, each with why', async () => {
    await show(kept(rows, { layout: 'ranked' }).hh);
    expect(headers()).toEqual([]);
    expect(numbers()).toEqual([2, 3, 1]);
    expect(rowOf(2)).toHaveTextContent('v16 · unblocks 4');
    expect(rowOf(3)).toHaveTextContent('v16 · blocker');
  });
  // @req FR:reactor/board-page/open.list.ranked.counts
  it('counts what the list shows, and lists a search match outside it', async () => {
    const user = userEvent.setup();
    await show(kept(rows, { layout: 'ranked' }).hh);
    expect(screen.getByText('3 of 4 open')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox'), '4');
    const outside = await screen.findByTestId('other-matches');
    expect(within(outside).getByText(/Subject 4|Title 4/)).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.list.ranked.pinned
  it('shows the pinned PRs by rank while Pinned is selected, and not in the list otherwise', async () => {
    const pinned = [...rows, mk(5, 'pinned', {}, { pinned: true, rank: 6, rankWhy: 'ready' }), mk(6, 'pinned', {}, { pinned: true, rank: 5, rankWhy: 'ready' })];
    await show(kept(pinned, { layout: 'ranked', pinnedOnly: true }).hh);
    expect(headers()).toEqual([]);
    expect(numbers()).toEqual([6, 5]);
  });
  // @req FR:reactor/board-page/open.list.ranked.empty
  it('says nothing needs the owner when no PR does', async () => {
    await show(kept([mk(4, 'waiting', {}, { rank: 1 })], { layout: 'ranked' }).hh);
    expect(screen.getByText('Nothing needs you now.')).toBeInTheDocument();
    expect(numbers()).toEqual([]);
  });
});
