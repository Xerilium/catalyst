import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mk, list, host, show } from './queueRig';

const A = (n: number, over: Record<string, unknown> = {}) => mk(n, 'approval', { repo: 'acme/a', collection: 'A', ...over });
const B = (n: number) => mk(n, 'approval', { repo: 'acme/b', collection: 'B' });
const C = (n: number) => mk(n, 'approval', { repo: 'acme/c', collection: 'C' });
const rows = () => list([A(1), B(2), C(3), mk(4, 'pinned', { repo: 'acme/a', collection: 'A' }, { pinned: true, pinnedFrom: 'approval' } as never), mk(5, 'pinned', { repo: 'acme/c', collection: 'C' }, { pinned: true, pinnedFrom: 'approval' } as never)], { collections: ['A', 'B', 'C'] });
const tile = (name: RegExp) => screen.getByRole('button', { name });
const go = () => show(host(rows(), { state: async (n) => n ?? {} }));
const shown = () => [1, 2, 3, 4, 5].filter((n) => screen.queryByRole('link', { name: String(n) }));

// Pinned PRs 4 and 5 show on top of every selection. @req FR:reactor/board-page/filter.pinned.add
describe('one selection model for every nav item', () => {
  /** @req FR:reactor/board-page/filter.scope.select */
  it('multi-select regression: a plain click on a collection adds it, and a second click removes it', async () => {
    const user = userEvent.setup();
    await go();
    await user.click(tile(/^A /));
    await user.click(tile(/^B /));
    await waitFor(() => expect(shown()).toEqual([1, 2, 4, 5]));
    await user.click(tile(/^A /));
    await waitFor(() => expect(shown()).toEqual([2, 4, 5]));
  });
  /** @req FR:reactor/board-page/filter.scope.lens */
  it('keeps the selection when Pinned or Needs me toggles, and intersects with it', async () => {
    const user = userEvent.setup();
    await go();
    await user.click(tile(/^A /));
    await user.click(tile(/^B /));
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(shown()).toEqual([4]));
    expect(tile(/^A /)).toHaveAttribute('aria-pressed', 'true');
    expect(tile(/^B /)).toHaveAttribute('aria-pressed', 'true');
    expect(tile(/^Pinned/)).toHaveAccessibleName('Pinned 1');
    await user.click(tile(/^Pinned/));
    await waitFor(() => expect(shown()).toEqual([1, 2, 4, 5]));
    expect(tile(/^A /)).toHaveAttribute('aria-pressed', 'true');
  });
  /** @req FR:reactor/board-page/filter.scope.only */
  it('selects only this item on Alt-click and on double-click', async () => {
    const user = userEvent.setup();
    await go();
    await user.click(tile(/^A /));
    await user.click(tile(/^B /));
    fireEvent.click(tile(/^C /), { altKey: true });
    await waitFor(() => expect(shown()).toEqual([3, 4, 5]));
    await user.dblClick(tile(/^A /));
    await waitFor(() => expect(shown()).toEqual([1, 4, 5]));
    expect(tile(/^C /)).toHaveAttribute('aria-pressed', 'false');
  });
  /** @req FR:reactor/board-page/filter.scope.only */
  it('offers Show only this in the context menu of an item, and no tooltip text for the gestures', async () => {
    const user = userEvent.setup();
    await go();
    await user.click(tile(/^A /));
    await user.click(tile(/^B /));
    fireEvent.contextMenu(tile(/^C /));
    await user.click(await screen.findByRole('menuitem', { name: 'Show only this' }));
    await waitFor(() => expect(shown()).toEqual([3, 4, 5]));
    expect(document.body.textContent).not.toMatch(/Option-click|Alt-click|Double-click/);
  });
});
