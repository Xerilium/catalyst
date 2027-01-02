import { readFileSync } from 'node:fs';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { host, list, mk, rowOf, show } from './queueRig';

const css = readFileSync('src/page.css', 'utf8');

/**
 * Owner rules of the left nav and the row menu: Pinned leads the PR tiles, a milestone chip ellipsizes, and the commands bar leads the menu.
 * @req FR:reactor/board-page/filter.pinned
 */
describe('the left nav and the row menu', () => {
  it('lists Needs me, then Pinned, then the collections', async () => {
    await show(host(list([mk(1, 'approval'), mk(2, 'approval', {}, { pinned: true, pinnedFrom: 'approval' })])));
    const rail = document.querySelector('.rx-rail')!;
    const names = [...rail.querySelectorAll<HTMLElement>('[data-tile]')].map((t) => t.getAttribute('aria-label') ?? t.textContent ?? '');
    const need = names.findIndex((n) => /^Needs me/.test(n));
    const pinned = names.findIndex((n) => /^Pinned/.test(n));
    expect(need).toBe(0);
    expect(pinned).toBe(1);
  });
  it('cuts a milestone chip with an ellipsis, so a long one cannot widen the row', () => {
    const rule = css.split('\n').find((l) => l.startsWith('.rx-ms {')) ?? '';
    expect(rule).toMatch(/text-overflow: ellipsis/);
    expect(rule).toMatch(/overflow: hidden/);
    expect(rule).toMatch(/max-width/);
  });
  it('opens the row menu with its commands bar first, and no item above it', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', {}, { author: 'bob' })]), { actions: vi.fn(async () => ({ actions: [], comments: [] })), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined), post: vi.fn(async () => ({})) } as never));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    const menu = screen.getAllByRole('menuitem')[0]!.closest('[role=menu]') as HTMLElement;
    const first = menu.querySelector('[role=menuitem]') as HTMLElement;
    const bar = menu.querySelector('.rx-cbar, [role=group]');
    expect(bar, 'a commands bar in the menu').not.toBeNull();
    expect(bar!.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING || bar!.contains(first), 'the first item is in the bar or after it').toBeTruthy();
    const items = [...menu.querySelectorAll('[role=menuitem]')];
    for (const it of items.filter((x) => !bar!.contains(x))) expect(bar!.compareDocumentPosition(it) & Node.DOCUMENT_POSITION_FOLLOWING, `${it.textContent} sits above the bar`).toBeTruthy();
  });
});
