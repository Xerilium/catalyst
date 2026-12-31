import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PageState } from '@xerilium/catalyst-queue/schema';
import { mk, list, host, show, rowOf } from './queueRig';

const pin = (n: number, over: Record<string, unknown> = {}) => mk(n, 'pinned', {}, { pinned: true, pinnedFrom: 'approval', ...over });
const rows = () => list([mk(1, 'approval'), mk(2, 'approval'), pin(3), pin(4)]);
const tile = (name: RegExp) => screen.getByRole('button', { name });

describe('Pinned in the nav', () => {
  /** @req FR:reactor/board-page/filter.pinned */
  it('puts Pinned with its count just under Needs me, and no chevron', async () => {
    await show(host(rows(), { state: async (n) => n ?? {} }));
    const tiles = [...document.querySelectorAll<HTMLElement>('.rx-rail [data-tile]')].map((t) => t.getAttribute('aria-label'));
    expect(tiles.slice(0, 2)).toEqual(['Needs me 2', 'Pinned 2']);
    expect(document.querySelector('.rx-rail [data-tile][aria-label^="Pinned"]')!.closest('.rx-cw')).toBeNull();
  });
  /** @req FR:reactor/board-page/filter.pinned.add */
  it('shows pinned PRs on top of the board and of the Needs me filter', async () => {
    const user = userEvent.setup();
    await show(host(rows(), { state: async (n) => n ?? {} }));
    expect(rowOf(3)).toBeTruthy();
    expect(rowOf(1)).toBeTruthy();
    await user.click(tile(/^Needs me/));
    await waitFor(() => expect(tile(/^Needs me/)).toHaveAttribute('aria-pressed', 'true'));
    expect([1, 2, 3, 4].map((n) => !!rowOf(n))).toEqual([true, true, true, true]);
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(tile(/^Pinned/)).toHaveAttribute('aria-pressed', 'true'));
    expect([1, 2, 3, 4].map((n) => !!rowOf(n))).toEqual([true, true, true, true]);
  });
  /** @req FR:reactor/board-page/filter.pinned */
  it('shows only the Pinned group when selected, titles the page Pinned, and leaves on a second click or another item', async () => {
    const user = userEvent.setup();
    await show(host(rows(), { state: async (n) => n ?? {} }));
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(tile(/^Pinned/)).toHaveAttribute('aria-pressed', 'true'));
    expect(rowOf(3)).toBeTruthy();
    expect(rowOf(4)).toBeTruthy();
    expect(screen.queryByRole('link', { name: '1' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Pinned');
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(tile(/^Pinned/)).toHaveAttribute('aria-pressed', 'false'));
    expect(rowOf(1)).toBeTruthy();
    // Needs me is a lens: it adds to Pinned and leaves it on. @req FR:reactor/board-page/filter.scope.lens
    await user.click(tile(/^Pinned/));
    await user.click(tile(/^Needs me/));
    expect(tile(/^Pinned/)).toHaveAttribute('aria-pressed', 'true');
    expect(tile(/^Needs me/)).toHaveAttribute('aria-pressed', 'true');
  });
  /** @req FR:reactor/board-page/filter.pinned.keep */
  it('saves the Pinned selection', async () => {
    const user = userEvent.setup();
    const state = vi.fn(async (n?: PageState) => n ?? {});
    await show(host(rows(), { state }));
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(state).toHaveBeenCalledWith(expect.objectContaining({ pinnedOnly: true })));
  });
});
