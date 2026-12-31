/** One PR row and one group header, everywhere on the board: a second kind of list fails here. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { PageState } from '@xerilium/catalyst-queue/schema';
import { mk, rig, show } from './rig';

describe('the board has one row and one header', () => {
  /** @req FR:reactor/board-page/look.consistent */
  it('draws every PR link in the one row, and every heading as the group header, search results included', async () => {
    const user = userEvent.setup();
    const rows = [mk(1, 'approval', { subject: 'alpha one' }), mk(2, 'snoozed', { subject: 'alpha two' }), mk(3, 'pinned', { subject: 'alpha three', pinned: true }), mk(4, 'approval', { subject: 'beta', milestone: { name: 'v2' } })];
    await show(rig(rows, { milestones: ['v2'] } as PageState));
    await user.type(screen.getByRole('searchbox'), 'alpha');
    const board = document.querySelector('.rx-groups')!;
    const links = [...board.querySelectorAll('a')].filter((a) => /^\d+$/.test(a.textContent ?? ''));
    expect(links.length).toBeGreaterThan(1);
    for (const a of links) expect(a.closest('li')?.querySelector('.rx-rl'), `PR ${a.textContent} is not the PR row`).not.toBeNull();
    for (const h of board.querySelectorAll('h2, h3')) expect(h.classList.contains('rx-gt'), `heading "${h.textContent}" is not the group header`).toBe(true);
  });
});
