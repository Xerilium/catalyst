/** A search finds the PRs that the view hides. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { PageState, QueueList } from '@xerilium/catalyst-queue/schema';
import { mk, rig, show } from './rig';

const rows = [
  mk(1, 'approval', { subject: 'alpha one', milestone: { name: 'v1' } }),
  mk(2, 'approval', { subject: 'alpha two', milestone: { name: 'v2' } }, { repo: 'acme/core', url: 'https://github.com/acme/core/pull/2' }),
  mk(3, 'snoozed', { subject: 'alpha three', milestone: { name: 'v1' } }),
  mk(4, 'pinned', { subject: 'alpha four', pinned: true }),
  mk(5, 'pending', { subject: 'alpha five' }),
  mk(6, 'approval', { subject: 'alpha six', milestone: { name: 'v2' } }),
];
const run = async (state: PageState, q: string, over: Partial<QueueList> = {}, set = rows) => {
  const user = userEvent.setup();
  const r = await show(rig(set, state, over));
  await user.type(screen.getByRole('searchbox'), q);
  return { user, ...r };
};
const others = () => screen.getByTestId('other-matches');
const found = () => [...others().querySelectorAll<HTMLElement>('ul.rx-rows > li')];
// Each row as `repo number`, from its PR link.
const names = () => found().map((li) => li.querySelector('a[href*="/pull/"]')!.getAttribute('href')!.replace(/^.*\/([^/]+)\/pull\/(\d+)$/, '$1 $2'));

describe('a search outside the view', () => {
  // @req FR:reactor/board-page/filter.search.outside
  // @req FR:reactor/board-page/filter.search.outside.order
  it('lists snoozed, pinned, collapsed, and filtered matches, the closest first', async () => {
    await run({ repos: ['acme/app'], milestones: ['v1'] }, 'alpha');
    expect(screen.getByText('alpha one')).toBeInTheDocument();
    // app 3 (snoozed, collapsed) matches both filters; 5 and 6 match one; core 2 matches none. Pinned app 4 is in view.
    const got = names().map((x) => x!.split(' ').slice(0, 2).join(' '));
    expect([got[0], got.at(-1)]).toEqual(['app 3', 'core 2']);
    expect([...got].sort()).toEqual(['app 3', 'app 5', 'app 6', 'core 2']);
  });
  // @req FR:reactor/board-page/filter.search.outside.none
  it('says nothing is in this view, never No PRs match', async () => {
    await run({ repos: ['acme/core'] }, 'alpha one');
    expect(screen.getByText('Nothing in this view.')).toBeInTheDocument();
    expect(screen.queryByText('No PRs match.')).toBeNull();
    expect(names()).toHaveLength(1);
  });
  // @req FR:reactor/board-page/filter.search.outside
  it('covers the Needs me lens', async () => {
    await run({ act: true }, 'alpha three');
    expect(within(others()).getByText('alpha three')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/filter.search.outside
  it('lists a hidden pinned PR with the rest', async () => {
    await run({ hidePinned: true }, 'alpha');
    expect(within(others()).getByText('alpha four')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/filter.search.outside.open
  it('opens the PR on a click and keeps the filters', async () => {
    const { user, h, saves } = await run({ repos: ['acme/core'] }, 'alpha one');
    const before = saves.length;
    await user.click(within(others()).getByRole('link', { name: '1' }));
    expect(h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/1');
    expect(saves.slice(before).every((s) => JSON.stringify(s.repos) === '["acme/core"]')).toBe(true);
    expect(screen.getByRole('searchbox')).toHaveValue('alpha one');
  });
  // @req FR:reactor/board-page/filter.search.outside.hidden
  it('offers a PR that the queue keeps off the list, by its number', async () => {
    const hidden = { hiddenPrs: [{ url: 'https://github.com/acme/app/pull/90', why: 'others' as const }, { url: 'https://github.com/acme/core/pull/90', why: 'others' as const }, { url: 'https://github.com/acme/app/pull/900', why: 'others' as const }] };
    const { user, h } = await run({ repos: ['acme/app'] }, '#90', hidden);
    expect(screen.queryByText('No PRs match.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open app 90 on GitHub' }));
    expect(h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/90', { external: true });
    expect(screen.queryByRole('button', { name: 'Open core 90 on GitHub' })).toBeNull();
  });
  // @req FR:reactor/board-page/open.none
  it('says No PRs match when nothing matches anywhere', async () => {
    await run({}, 'zzz');
    expect(screen.getByText('No PRs match.')).toBeInTheDocument();
    expect(screen.queryByTestId('other-matches')).toBeNull();
  });
});
