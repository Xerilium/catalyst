import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PageState } from '@xerilium/catalyst-queue/schema';
import { mk, list, host, show } from './queueRig';

const rowOf = (n: number) => screen.queryByRole('link', { name: String(n) });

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
  /** @req FR:reactor/board-page/filter.pinned */
  it('is on at first: the group shows, and a click hides it and a second click brings it back', async () => {
    const user = userEvent.setup();
    await show(host(rows(), { state: async (n) => n ?? {} }));
    expect(tile(/^Pinned/)).toHaveAttribute('aria-pressed', 'true');
    expect([1, 2, 3, 4].map((n) => !!rowOf(n))).toEqual([true, true, true, true]);
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(tile(/^Pinned/)).toHaveAttribute('aria-pressed', 'false'));
    expect([1, 2, 3, 4].map((n) => !!rowOf(n))).toEqual([true, true, false, false]);
    expect(tile(/^Pinned/)).toHaveAccessibleName('Pinned 2');
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('Pinned');
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(rowOf(3)).toBeTruthy());
  });
  /** @req FR:reactor/board-page/filter.pinned.add */
  it('adds pinned PRs to any filter while on, and keeps them out while off', async () => {
    const user = userEvent.setup();
    const other = list([mk(1, 'approval'), pin(3), pin(4)].map((r, i) => (i ? { ...r, repo: 'acme/zed' } : r)));
    await show(host(other, { state: async (n) => n ?? { repos: ['acme/app'], milestones: ['none'], act: true } }));
    expect(rowOf(3)).toBeTruthy();
    expect(tile(/^Pinned/)).toHaveAccessibleName('Pinned 2');
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(rowOf(3)).toBeFalsy());
    expect(tile(/^Pinned/)).toHaveAccessibleName('Pinned 2');
  });
  /** @req FR:reactor/board-page/filter.pinned.count */
  it('counts every pinned PR, whatever the filters and the search', async () => {
    const user = userEvent.setup();
    await show(host(rows(), { state: async (n) => n ?? {} }));
    await user.type(screen.getByRole('searchbox'), 'no such title');
    await waitFor(() => expect(rowOf(3)).toBeFalsy());
    expect(tile(/^Pinned/)).toHaveAccessibleName('Pinned 2');
  });
  /** @req FR:reactor/board-page/filter.pinned.keep */
  it('saves that Pinned is hidden', async () => {
    const user = userEvent.setup();
    const state = vi.fn(async (n?: PageState) => n ?? {});
    await show(host(rows(), { state }));
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(state).toHaveBeenCalledWith(expect.objectContaining({ hidePinned: true })));
  });
});
