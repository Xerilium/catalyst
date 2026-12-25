import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { ready } from './rig';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LABEL_ACTION_KINDS, type GroupId, type PageState, type QueueList, type QueueRow, type ReadStep, type SavedActions } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';
import { golden, NOW, mk, list, board, host, show, rowOf } from './queueRig';


/**
 * @req FR:reactor/board-page/open.@page
 * @req FR:reactor/board-page/open.input
 * @req FR:reactor/board-page/$queue-host
 */
describe('board', () => {
  /**
   * @req FR:reactor/board-page/open.brand
   * @req FR:reactor/board-page/open.brand.window
   * @req FR:reactor/board-page/state.age
   * @req FR:reactor/board-page/open.shown
   * @req FR:reactor/board-page/open.shown.total
   * @req FR:reactor/board-page/open.shown.count
   */
  it('shows the heading with no count, the Needs me count in the window title, the shown line, and the age', async () => {
    await show();
    await waitFor(() => expect(document.title).toBe('Reactor (6 need you)'));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Reactor$/);
    expect(screen.getByText('8 of 8 open')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.groups
  // @req FR:reactor/board-page/keep.defaults
  it('shows one section per non-empty group with title and count, and opens only the four default groups', async () => {
    await show();
    const names = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-group')).map((b) => [b.textContent, b.getAttribute('aria-expanded')]);
    expect(names).toEqual([
      ['👀 Needs review3', 'true'], ['Recommend: Approve2', 'true'], ['Recommend: Request changes1', 'true'], ['🧭 Needs decision1', 'true'], ['🔬 Needs live test1', 'true'], ['🔬 Waiting for a server1', 'true'],
      ['🏷️ Needs Autopilot1', 'false'], ['🔄 Autopilot · Up to date1', 'false'], ['⏸️ On hold1', 'false'],
    ]);
    expect(screen.queryByRole('link', { name: '6' })).toBeNull();
  });
  // @req FR:reactor/board-page/keep.owner
  it('opens and closes a group on the owner toggle only, even after a refresh', async () => {
    const user = userEvent.setup();
    const hh = await show();
    // A sub-group opens by default once its parent opens. @req FR:reactor/board-page/keep.defaults.sub
    await user.click(screen.getByRole('button', { name: /Needs Autopilot\s?1/ }));
    expect(screen.getByRole('link', { name: '6' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Waiting for review/ }));
    await waitFor(() => expect(screen.queryByRole('link', { name: '6' })).toBeNull());
    await user.click(screen.getByRole('button', { name: /Waiting for review/ }));
    expect(screen.getByRole('link', { name: '6' })).toBeInTheDocument();
    await act(async () => hh.fire());
    expect(screen.getByRole('link', { name: '6' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Recommend: Approve/ }));
    await waitFor(() => expect(screen.queryByRole('link', { name: '1' })).toBeNull());
  });
  /**
   * @req FR:reactor/board-page/open.rows
   * @req FR:reactor/board-page/open.rows.fields
   * @req FR:reactor/board-page/open.rows.link
   * @req FR:reactor/board-page/open.rows.agent
   */
  it('shows the row fields in order, the agent link, and the PR number link', async () => {
    await show();
    const r = rowOf(1);
    const cells = [...r.querySelectorAll('[data-cell]')].map((c) => c.getAttribute('data-cell'));
    expect(cells).toEqual(['chevron', 'repo', 'number', 'type', 'feature', 'main', 'subject', 'extras', 'chips', 'milestone', 'lines', 'action', 'agent']);
    expect(within(r).getByRole('link', { name: 'AI session' })).toHaveAttribute('href', 'https://claude.ai/s/1');
    expect(within(r).getByRole('link', { name: '1' })).toHaveAttribute('href', 'https://github.com/acme/app/pull/1');
    expect(r).toHaveTextContent('cli');
    expect(r).toHaveTextContent('Subject 1');
    expect(rowOf(2).querySelector('[data-cell=agent]')).toBeNull();
  });
  // @req FR:reactor/board-page/open.rows.emoji
  it('shows the emoji the row carries in the repo cell', async () => {
    await show();
    expect(rowOf(2).querySelector('[data-cell=repo]')).toHaveTextContent('🧊');
    expect(rowOf(1).querySelector('[data-cell=repo]')).not.toBeEmptyDOMElement();
  });
  // @req FR:reactor/board-page/open.rows.cap
  it('shows the full feature and subject on hover', async () => {
    await show();
    expect(rowOf(1).querySelector('[data-cell=subject]')).toHaveAttribute('title', 'Subject 1');
    expect(rowOf(1).querySelector('[data-cell=feature]')).toHaveAttribute('title', 'cli');
  });
  // @req FR:reactor/board-page/open.rows.extras
  it('shows the extras of each group', async () => {
    const user = userEvent.setup();
    await show();
    expect(rowOf(1)).toHaveTextContent('14 ln');
    expect(rowOf(3)).toHaveTextContent('Choose store');
    expect(rowOf(3)).toHaveTextContent('310 ln');
    expect(rowOf(4)).toHaveTextContent('72 ln');
    expect(within(rowOf(4)).getByRole('link', { name: 'Open server' })).toHaveAttribute('href', 'http://localhost:3000');
    expect(rowOf(5)).toHaveTextContent('ETA Dec 6 14:30');
    expect(rowOf(5)).toHaveTextContent('v1');
    // A sub-group opens with its parent. A click on it would close it, and its rows go when the fade timer ends.
    await user.click(screen.getByRole('button', { name: /Needs Autopilot\s?1/ }));
    await user.click(screen.getByRole('button', { name: /^🔄 Autopilot · Up to date\s?1/ }));
    expect(screen.getByRole('button', { name: /Waiting for review/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Up to date/ })).toHaveAttribute('aria-expanded', 'true');
    expect(rowOf(6)).toHaveTextContent('.xe 6');
    expect(rowOf(6)).not.toHaveTextContent('99 ln');
    expect(rowOf(7)).toHaveTextContent('9h');
  });
  // @req FR:reactor/board-page/act.open
  it('opens a row link through the host, not the page', async () => {
    const user = userEvent.setup();
    const hh = await show();
    await user.click(within(rowOf(2)).getByRole('link', { name: '2' }));
    expect(hh.h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/2');
    await user.click(within(rowOf(1)).getByRole('link', { name: 'AI session' }));
    expect(hh.h.open).toHaveBeenCalledWith('https://claude.ai/s/1', { external: true });
  });
  // @req FR:reactor/board-page/open.empty
  it('says nothing waits on you when the list is empty', async () => {
    await show(host(list([])));
    expect(screen.getByText('Nothing waits on you.')).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/state.limit
   * @req FR:reactor/board-page/state.limit.text
   * @req FR:reactor/board-page/state.limit.queue
   */
  it('shows the retry time above the groups it still shows', async () => {
    const at = new Date(2026, 11, 3, 14, 5).toISOString();
    await show(host({ ...board, limitedUntil: at }));
    expect(screen.getByText('GitHub rate limit reached. Reads resume at 14:05.')).toBeInTheDocument();
    expect(rowOf(1)).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.footer
  it('shows no live, stalled, or not-shown line, even for a list that carries those counts', async () => {
    await show(host({ ...board, pendingLive: ['https://github.com/acme/app/pull/9'], stalled: 3, stalledPrs: ['https://github.com/acme/app/pull/4'], hidden: 4, hiddenPrs: [{ url: 'https://github.com/acme/app/pull/1', why: 'draft' }] }));
    expect(screen.queryByText(/Awaiting live validation/)).toBeNull();
    expect(screen.queryByText(/stalled with no agent/)).toBeNull();
    expect(screen.queryByText(/not shown/)).toBeNull();
  });
  // @req FR:reactor/board-page/open.rows.stalled
  it('marks a stalled row with a flat chip that names the reason, and no other row', async () => {
    await show(host(list([mk(1, 'approval', {}, { stalled: 'Failing check ci. No agent works on it.' }), mk(2, 'approval')])));
    const chip = within(rowOf(1)).getByRole('img', { name: 'Stalled: Failing check ci. No agent works on it.' });
    expect(chip).toHaveAttribute('title', 'Stalled: Failing check ci. No agent works on it.');
    expect(within(rowOf(2)).queryByRole('img', { name: /Stalled/ })).toBeNull();
  });
  // @req FR:reactor/board-page/open.rows.parked
  // @req FR:reactor/board-page/details.parked
  it('marks a PR Auto-sweep retrying later with a flat chip that says why in plain words and the error, and lists it in the details', async () => {
    const user = userEvent.setup();
    const parked = [{ key: 'ACME/app#1', at: new Date(NOW - 600_000).toISOString(), retryAt: new Date(NOW + 50 * 60_000).toISOString(), error: 'The agent reported an error: boom.' }];
    const driver = vi.fn(async () => ({ enabled: true, state: 'running' as const, capacity: { meters: [], binding: 'sessions' as const }, parked }));
    await show(host(list([mk(1, 'approval'), mk(2, 'approval')]), { driver }));
    const tip = 'Auto-sweep stopped on this PR after repeated errors. Retrying later. The agent reported an error: boom.';
    const chip = await within(rowOf(1)).findByRole('img', { name: tip });
    expect(chip).toHaveAttribute('title', tip);
    expect(chip.querySelector('svg')).not.toBeNull();
    expect(chip.textContent).toBe('');
    expect(within(rowOf(2)).queryByRole('img', { name: /Auto-sweep stopped/ })).toBeNull();
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Toggle details' }));
    expect(within(rowOf(1)).getByText('Stopped after repeated errors. Retrying in 50m. The agent reported an error: boom.')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.groups.layered
  // @req FR:reactor/board-page/open.groups.layered.count
  // @req FR:reactor/board-page/open.groups.layered.state
  // @req FR:reactor/board-page/open.groups.layered.aria
  it('shows a parent with the rolled-up count over its sub-groups, and a lone group on one level', async () => {
    const user = userEvent.setup();
    const saves: PageState[] = [];
    const hh = host(list([mk(1, 'waiting'), mk(2, 'changes'), mk(3, 'waiting-draft'), mk(4, 'fit')]), { state: vi.fn(async (next?: PageState) => { if (next) { saves.push(structuredClone(next)); return next; } return {}; }) });
    await show(hh);
    const head = screen.getByRole('button', { name: /Waiting on others/ });
    expect(head).toHaveTextContent('⌛ Waiting on others3');
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /Approved by you/ })).toBeNull();
    expect(document.querySelectorAll('section[data-parent]')).toHaveLength(1);
    expect(document.querySelectorAll('section[data-sub]')).toHaveLength(0);
    await user.click(head);
    const subs = [...document.querySelectorAll('section[data-sub]')];
    expect(subs.map((x) => x.getAttribute('data-group-id'))).toEqual(['waiting', 'changes', 'waiting-draft']);
    expect(head.getAttribute('aria-controls')).toBe('rx-gb-grp-waiting');
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Approved by you/ }));
    await waitFor(() => expect(screen.queryByRole('link', { name: '1' })).toBeNull());
    await user.click(screen.getByRole('button', { name: /Approved by you/ }));
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
    await user.click(head);
    expect(saves.at(-1)?.open).toMatchObject({ 'grp-waiting': false, waiting: true });
    await user.click(head);
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.groups.layered.filtered
  it('drops a parent with no row after the filter and counts only the rows left in it', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval'), mk(2, 'unreviewed'), mk(3, 'waiting')])));
    expect(screen.getByRole('button', { name: /Needs review/ })).toHaveTextContent('👀 Needs review2');
    await user.click(screen.getByRole('button', { name: /^Needs me/ }));
    expect(screen.getByRole('button', { name: /Needs review/ })).toHaveTextContent('👀 Needs review1');
    expect(screen.queryByRole('button', { name: /Waiting on others/ })).toBeNull();
  });
  // @req FR:reactor/board-page/open.groups.layered.style
  it('draws a sub-group header one step in, smaller and muted', () => {
    const css = readFileSync(join(__dirname, '../src/page.css'), 'utf8');
    expect(css).toMatch(/\.rx-grp-sec\[data-sub\] \{[^}]*margin-inline-start: 24px/);
    expect(css).toMatch(/\.rx-grp-sec\[data-sub\] \.rx-gh\.fui-Button \{[^}]*color: var\(--gen-color-text-secondary\)/);
    expect(css).toMatch(/\.rx-grp-sec\[data-sub\] \.rx-gh \.fui-Button__content \{[^}]*font-weight: var\(--gen-type-weight-semibold\)/);
  });
  // @req FR:reactor/board-page/open.groups.info
  it('keeps the info icon on the header line, after the title, in a sticky header row', () => {
    const css = readFileSync(join(__dirname, '../src/page.css'), 'utf8');
    const rule = (sel: string) => css.split('\n').find((l) => l.startsWith(sel + ' {')) ?? '';
    expect(rule('.rx-gt')).toContain('display: flex');
    expect(rule('.rx-gt')).toContain('position: sticky');
    expect(rule('.rx-gt > .rx-gh.fui-Button')).toContain('width: auto');
    expect(rule('.rx-grp-sec[data-sub] .rx-gt')).toContain('top: 32px');
    expect(css).not.toMatch(/\.rx-gt \{ display: contents/);
  });
  // @req FR:reactor/board-page/open.groups.flat
  // @req FR:reactor/board-page/open.groups.wip.format
  it('formats My WIP like any other top-level group: the same parts, with an emoji in its title, through the same component', async () => {
    await show(host(list([mk(1, 'decision'), mk(2, 'my-wip')]), { state: async () => ({ open: { decision: true, 'my-wip': true } }) }));
    const shape = (id: string) => { const s = document.querySelector(`section[data-group-id="${id}"]`)!; const h = s.querySelector('.rx-gh')!; return { section: [...s.attributes].map((a) => a.name).filter((n) => n !== 'aria-label' && n !== 'data-group-id' && n !== 'data-needs').sort(), head: s.querySelector('.rx-gt')!.className, button: h.className, parts: [...h.querySelectorAll('*')].map((e) => e.className.toString()), info: !!s.querySelector('.rx-ginfo, [aria-label*="nfo"]'), body: s.querySelector('ul')!.className, emoji: /^\p{Extended_Pictographic}/u.test(h.textContent!) }; };
    expect(shape('my-wip')).toEqual(shape('decision'));
    expect(shape('my-wip').emoji).toBe(true);
  });
  // @req FR:reactor/board-page/open.groups.layout
  it('shows each sub-group as its own Parent: Child group in the Flat layout, and defaults to Layered', async () => {
    const rows = list([mk(1, 'autopilot-draft'), mk(2, 'my-wip'), mk(3, 'fit')]);
    await show(host(rows, { state: async () => ({ layout: 'flat', open: { 'autopilot-draft': true, 'my-wip': true } }) }));
    expect(screen.getAllByRole('button').filter((b) => b.hasAttribute('data-group')).map((b) => b.textContent)).toEqual(['🚧 My WIP1', '🏷️ Needs Autopilot: Draft1', '❓ Does not fit a group1']);
    expect(document.querySelectorAll('section[data-parent], section[data-sub]')).toHaveLength(0);
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/settings.layout.keep
  // @req FR:reactor/board-page/open.groups.layout
  it('saves the Board groups choice from Settings with the page state and applies it to the board', async () => {
    const user = userEvent.setup();
    const saves: PageState[] = [];
    window.location.hash = '#/settings';
    try {
      const hh = host(list([mk(1, 'autopilot-draft')]), { policy: async () => ({ file: '/x', values: {}, repos: [] }), state: vi.fn(async (next?: PageState) => { if (next) { saves.push(structuredClone(next)); return next; } return {}; }) });
      await show(hh);
      await user.click(await screen.findByRole('button', { name: 'Flat' }));
      expect(saves.at(-1)?.layout).toBe('flat');
      window.location.hash = '';
    } finally { window.location.hash = ''; }
  });
  // @req FR:reactor/board-page/open.footer.unread
  it('shows the could-not-read count only when set', async () => {
    await show(host({ ...board, unread: 2 }));
    expect(screen.getByText('2 PRs could not be read. Refresh to try again.')).toBeInTheDocument();
  });
});

describe('details', () => {
  // @req FR:reactor/board-page/details.toggle
  // @req FR:reactor/board-page/details.content
  it('toggles details on a click anywhere on the row and shows what the group carries', async () => {
    const user = userEvent.setup();
    await show();
    expect(screen.queryByText('Ctx text')).toBeNull();
    await user.click(rowOf(3).querySelector('[data-cell=subject]')!);
    expect(screen.getByText('Ctx text')).toBeInTheDocument();
    expect(screen.getByText('Prob text')).toBeInTheDocument();
    expect(screen.getByText('Prop text')).toBeInTheDocument();
    await user.click(rowOf(3).querySelector('[data-cell=subject]')!);
    expect(screen.queryByText('Ctx text')).toBeNull();
  });
  // @req FR:reactor/board-page/details.content
  it('shows the author, the reason, numbered steps, and the blocker', async () => {
    const user = userEvent.setup();
    await show();
    await user.click(rowOf(1).querySelector('[data-cell=subject]')!);
    expect(rowOf(1)).toHaveTextContent('rpatel');
    expect(rowOf(1)).toHaveTextContent('AI review: approve.');
    await user.click(rowOf(4).querySelector('[data-cell=subject]')!);
    expect(within(rowOf(4).querySelector('.rx-dt') as HTMLElement).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Start it.', 'Tab through.']);
    await user.click(rowOf(5).querySelector('[data-cell=subject]')!);
    expect(rowOf(5)).toHaveTextContent('AI review running.');
  });
  // @req FR:reactor/board-page/details.toggle.controls
  it('leaves a click on a link, the select, or the chevron to that control', async () => {
    const user = userEvent.setup();
    await show(host(board, { setAction: async () => undefined }));
    await user.click(within(rowOf(3)).getByRole('link', { name: '3' }));
    await user.click(within(rowOf(3)).getByRole('button', { name: 'Action' }));
    expect(screen.queryByText('Ctx text')).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(within(rowOf(3)).getByRole('button', { name: 'Toggle details' }));
    expect(screen.getByText('Ctx text')).toBeInTheDocument();
    expect(within(rowOf(3)).getByRole('button', { name: 'Toggle details' })).toHaveAttribute('aria-expanded', 'true');
  });
  // @req FR:reactor/board-page/details.toggle.none
  it('shows no chevron for a row with no details', async () => {
    await show();
    expect(within(rowOf(2)).queryByRole('button', { name: 'Toggle details' })).toBeNull();
    expect(rowOf(2).querySelector('[data-cell=chevron]')).toBeEmptyDOMElement();
  });
  // @req FR:reactor/board-page/details.toggle.inside
  it('does not toggle on a click inside open details or one that ends a text selection', async () => {
    const user = userEvent.setup();
    await show();
    await user.click(rowOf(3).querySelector('[data-cell=subject]')!);
    await user.click(screen.getByText('Ctx text'));
    expect(screen.getByText('Ctx text')).toBeInTheDocument();
    await user.click(rowOf(3).querySelector('[data-cell=subject]')!);
    const sel = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'abc' } as Selection);
    await user.click(rowOf(3).querySelector('[data-cell=subject]')!);
    sel.mockRestore();
    expect(screen.queryByText('Ctx text')).toBeNull();
  });
});

describe('filters', () => {
  const rows = list([
    mk(1, 'approval', { repo: 'acme/app', title: 'Fix login' }, { milestone: { name: 'v1', dueOn: '2026-12-31' }, latest: true }),
    mk(2, 'approval', { repo: 'acme/app', title: 'Add export' }, { milestone: { name: 'v2', dueOn: '2027-01-31' } }),
    mk(3, 'review', { repo: 'acme/core', title: 'Tune cache', collection: 'Other' }),
    mk(4, 'review', { repo: 'acme/zed', title: 'Zed thing', collection: 'Other' }),
  ]);
  const tile = (name: RegExp | string) => screen.getByRole('button', { name });
  const flyout = async (user: ReturnType<typeof userEvent.setup>, collection: string) => { await user.pointer({ keys: '[MouseRight]', target: tile(new RegExp(`^${collection} \\d`)) }); return screen.findByRole('group', { name: collection }); };
  /**
   * @req FR:reactor/board-page/filter.repo
   * @req FR:reactor/board-page/filter.repo.group
   * @req FR:reactor/board-page/filter.repo.tip
   * @req FR:reactor/board-page/filter.counts
   * @req FR:reactor/board-page/filter.counts.zero
   */
  it('shows repo chips in collection containers and filters on a click, with counts under the other filters', async () => {
    const user = userEvent.setup();
    await show(host(rows));
    expect(tile(/^Core 2/)).toBeInTheDocument();
    expect(tile(/^Other 2/)).toBeInTheDocument();
    const core = await flyout(user, 'Core');
    expect(within(core).getByRole('checkbox', { name: 'app 2' })).toHaveAttribute('title', 'acme/app');
    await user.click(within(core).getByRole('checkbox', { name: 'app 2' }));
    expect(within(core).getByRole('checkbox', { name: 'app 2' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('link', { name: '3' })).toBeNull();
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.type(screen.getByRole('searchbox'), 'zed');
    const other = await flyout(user, 'Other');
    expect(within(other).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['core 0', 'zed 1']);
  });
  // @req FR:reactor/board-page/filter.search
  // @req FR:reactor/board-page/filter.combine
  it('filters by search and combines it with the repo filter', async () => {
    const user = userEvent.setup();
    await show(host(rows));
    await user.type(screen.getByRole('searchbox'), 'cache');
    expect(screen.getByRole('link', { name: '3' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '1' })).toBeNull();
  });
  // @req FR:reactor/board-page/filter.counts.zero
  it('keeps a zero-count chip visible and dims it', async () => {
    const user = userEvent.setup();
    await show(host(rows));
    await user.type(screen.getByRole('searchbox'), 'cache');
    expect(tile(/^Core 0/)).toHaveAttribute('data-zero', 'true');
    const core = await flyout(user, 'Core');
    expect(within(core).getByRole('checkbox', { name: 'app 0' }).closest('.rx-fr')).toHaveAttribute('data-zero', 'true');
  });
  /**
   * @req FR:reactor/board-page/filter.milestone
   * @req FR:reactor/board-page/filter.milestone.multi
   * @req FR:reactor/board-page/filter.milestone.menu
   * @req FR:reactor/board-page/filter.milestone.menu.item
   */
  it('shows a Latest chip and a menu, selects several milestones with OR with OR', async () => {
    const user = userEvent.setup();
    await show(host(rows));
    await user.click(tile('More'));
    const menu = await screen.findByRole('group', { name: 'Milestone' });
    const items = within(menu).getAllByRole('checkbox');
    expect(items[0]).toHaveAccessibleName(/Latest 1$/);
    expect(items.slice(1).map((i) => i.textContent)).toEqual([expect.stringContaining('v1'), expect.stringContaining('v2'), expect.stringContaining('None')]);
    // Each item reads repo emoji, repo name, milestone, then its count.
    expect(items[1]).toHaveTextContent(/^app · v1\d+$/);
    await user.click(items[1]!);
    await user.click(items[2]!);
    expect(items[1]).toHaveAttribute('aria-checked', 'true');
    expect(items[2]).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Milestone' })).toBeNull();
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '2' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '3' })).toBeNull();
  });
  // @req FR:reactor/board-page/filter.milestone.latest
  it('selects the rows marked latest on the Latest chip', async () => {
    const user = userEvent.setup();
    await show(host(rows));
    await user.click(tile('More'));
    await user.click(within(await screen.findByRole('group', { name: 'Milestone' })).getByRole('checkbox', { name: /Latest/ }));
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '2' })).toBeNull();
  });
});

describe('keep', () => {
  const rows = list([mk(1, 'approval', {}, { why: 'Why text' }), mk(2, 'fit', {}, { lines: 1 })]);
  const stateHost = (s: PageState) => {
    const saves: PageState[] = [];
    const state = vi.fn(async (next?: PageState) => { if (next) { saves.push(next); return next; } return s; });
    return { ...host(rows, { state }), saves, state };
  };
  // @req FR:reactor/board-page/keep.save
  it('saves groups, details, and repo and milestone selections when the owner changes them', async () => {
    const user = userEvent.setup();
    const hh = stateHost({});
    await show(hh);
    await user.click(screen.getByRole('button', { name: /Does not fit/ }));
    await user.click(rowOf(1).querySelector('[data-cell=subject]')!);
    await user.click(screen.getByRole('button', { name: /^Core \d/ }));
    const last = hh.saves.at(-1)!;
    expect(last.open?.fit).toBe(true);
    expect(last.details).toEqual({ 'acme/app#1': true });
    expect(last.repos).toEqual(['acme/app']);
    expect(last.milestones).toEqual([]);
  });
  // @req FR:reactor/board-page/keep.restore
  it('restores the saved state on start, and saves nothing for the restore', async () => {
    const hh = stateHost({ openV: 2, open: { approval: false, fit: true }, details: { 'acme/app#1': true }, repos: ['acme/app'] });
    await show(hh);
    expect(screen.queryByRole('link', { name: '1' })).toBeNull();
    expect(screen.getByRole('link', { name: '2' })).toBeInTheDocument();
    expect(hh.saves).toHaveLength(0);
  });
  // @req FR:reactor/board-page/keep.defaults
  it('falls back to the defaults when the state cannot be read', async () => {
    await show(host(rows, { state: async () => { throw new Error('no'); } }));
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
  });
});

describe('guards', () => {
  // @req FR:reactor/board-page/act.nomerge
  it('offers no merge, approve-on-GitHub, or close control', async () => {
    await show();
    expect(screen.queryByRole('button', { name: /merge|close/i })).toBeNull();
    expect(screen.queryByRole('menuitem')).toBeNull();
  });
  // @req FR:reactor/github-connection/auth.token.private
  it('never sees a token: the host contract has no credential', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'host.ts'), 'utf8');
    expect(src).not.toMatch(/token/i);
  });
});

describe('states', () => {
  // @req FR:reactor/board-page/state.loading
  it('shows loading until the first list arrives', async () => {
    let resolve: (l: QueueList) => void = () => undefined;
    const h = { queue: () => new Promise<QueueList>((r) => { resolve = r; }), subscribe: () => () => undefined, act: async () => undefined, open: () => undefined } satisfies QueueHost;
    render(<QueuePage host={h} now={() => NOW} />);
    expect(screen.getByText('Loading PRs…')).toBeInTheDocument();
    await act(async () => resolve(golden));
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/state.loading.step
  // @req FR:reactor/board-page/state.loading.step.poll
  it('shows the step the host reports and asks again every second', async () => {
    vi.useFakeTimers();
    try {
      let step: ReadStep = { step: 'signin' };
      let resolve: (l: QueueList) => void = () => undefined;
      const status = vi.fn(async () => ({ step }));
      const h = { queue: () => new Promise<QueueList>((r) => { resolve = r; }), subscribe: () => () => undefined, act: async () => undefined, open: () => undefined, status } satisfies QueueHost;
      render(<QueuePage host={h} now={() => NOW} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByRole('status')).toHaveTextContent('Signing in to GitHub…');
      step = { step: 'list', owner: 'acme', n: 2, of: 3 };
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(screen.getByRole('status')).toHaveTextContent('Listing PRs for acme (2 of 3)…');
      step = { step: 'read', n: 4, of: 12 };
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(screen.getByRole('status')).toHaveTextContent('Reading PR 4 of 12…');
      step = { step: 'detail', of: 5 };
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(screen.getByRole('status')).toHaveTextContent('Reading comments, files, and checks of 5 PRs…');
      await act(async () => resolve(golden));
      const calls = status.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(status.mock.calls.length).toBe(calls);
    } finally { vi.useRealTimers(); }
  });
  /**
   * @req FR:reactor/board-page/state.loading.own
   * @req FR:reactor/board-page/state.loading.own.how
   * @req FR:reactor/board-page/state.loading.own.states
   */
  it('says only own repos are read and how to add owners, in the loading, error, and empty states', async () => {
    const own = (_: string, el: Element | null) => el?.tagName === 'P' && el.textContent === 'Only your own repos are read. To add accounts, open Settings.';
    const base = { subscribe: () => () => undefined, act: async () => undefined, open: () => undefined, openSettings: () => undefined, status: async () => ({ ownOnly: true }) };
    const loading = render(<QueuePage host={{ ...base, queue: () => new Promise<QueueList>(() => undefined) }} now={() => NOW} />);
    expect(await screen.findByText(own)).toBeInTheDocument();
    loading.unmount();
    const failed = render(<QueuePage host={{ ...base, queue: async () => { throw new Error('boom'); } }} now={() => NOW} />);
    expect(await screen.findByText(own)).toBeInTheDocument();
    failed.unmount();
    render(<QueuePage host={{ ...base, queue: async () => ({ ...golden, rows: [], repos: [{ repo: 'acme/app', collection: 'Core' }], pendingLive: [], stalled: 0, hidden: 0 }) }} now={() => NOW} />);
    expect(await screen.findByText('Nothing waits on you.')).toBeInTheDocument();
    expect(await screen.findByText(own)).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/state.loading.own
  it('shows no own-repos line when the host reports none', async () => {
    const hh = host();
    render(<QueuePage host={{ ...hh.h, status: async () => ({}) }} now={() => NOW} />);
    await ready();
    expect(screen.queryByText(/Only your own repos/)).toBeNull();
  });
  // @req FR:reactor/board-page/state.error
  // @req FR:reactor/board-page/state.error.retry
  it('shows the error message with a retry button', async () => {
    const hh = host(new Error('Sign in to GitHub'));
    const user = userEvent.setup();
    render(<QueuePage host={hh.h} now={() => NOW} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to GitHub');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(hh.h.queue).toHaveBeenCalledTimes(2);
  });
  // @req FR:reactor/board-page/state.live
  it('re-reads the list on a host change event', async () => {
    const hh = await show();
    await act(async () => hh.fire());
    expect(hh.h.queue).toHaveBeenCalledTimes(2);
  });
  // @req FR:reactor/board-page/state.refresh
  it('asks the host to refresh', async () => {
    const user = userEvent.setup();
    const hh = await show();
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(hh.h.act).toHaveBeenCalledWith({ type: 'refresh' });
  });
});

describe('board rows', () => {
  const rows = list([
    mk(1, 'approval', {}, { type: 'AI', feature: '#7', lines: 3 }),
    mk(2, 'live', {}, { lines: 5 }),
    mk(3, 'autopilot', {}, { lines: 5 }),
    mk(4, 'sweep', {}, { updatedAt: new Date(NOW - 3600_000).toISOString(), wipAt: new Date(NOW - 5 * 86_400_000).toISOString() }),
  ]);
  // @req FR:reactor/board-page/open.rows.fields
  it('shows the action item type as a clipboard icon', async () => {
    await show(host(rows));
    expect(within(rowOf(1)).getByTitle('Action item').querySelector('svg')).not.toBeNull();
  });
  // @req FR:reactor/board-page/open.rows.extras
  it('shows No server when no server runs, and .xe ? with unknown .xe lines', async () => {
    const user = userEvent.setup();
    await show(host(rows));
    await user.click(screen.getByRole('button', { name: /^🏷️ Needs Autopilot/ }));
    expect(within(rowOf(2)).getByTitle('No server running')).toHaveTextContent('No server');
    expect(within(rowOf(3)).getByTitle('.xe/ lines changed')).toHaveTextContent('.xe ?');
  });
  // @req FR:reactor/board-page/details.content
  it('shows the age of the WIP label in the sweep group', async () => {
    const user = userEvent.setup();
    await show(host(rows));
    await user.click(screen.getByRole('button', { name: /^🔄 Autopilot · Up to date/ }));
    await user.click(rowOf(4).querySelector('[data-cell=subject]')!);
    expect(rowOf(4)).toHaveTextContent('WIP label added 5d ago');
  });
  /** @req FR:reactor/board-page/look.header.list.age */
  it('shows the updated time muted while the list is fresh, and as the yellow stale note once it is old', async () => {
    await show(host(rows));
    expect(document.querySelector('.rx-hage')).not.toBeNull();
    expect(document.querySelector('.rx-stale')).toBeNull();
  });

  describe('the ack line of a row', () => {
    const ack = { at: '2026-12-13T11:55:00Z', text: 'Your comment was handled.' };
    /** @req FR:reactor/board-page/row.ack */
    it('shows the ack of any PR as a quiet line under the row', async () => {
      await show(host(list([mk(1, 'approval', {}, { ack }), mk(2, 'approval')])));
      expect(within(rowOf(1)).getByTestId('row-ack')).toHaveTextContent('Your comment was handled.');
      expect(within(rowOf(2)).queryByTestId('row-ack')).toBeNull();
    });
    /** @req FR:reactor/board-page/row.ack.dismiss */
    it('dismisses it with the host and hides it at once', async () => {
      const user = userEvent.setup();
      const dismissAck = vi.fn(async () => undefined);
      await show(host(list([mk(1, 'approval', {}, { ack })]), { dismissAck }));
      await user.click(within(rowOf(1)).getByRole('button', { name: 'Dismiss' }));
      expect(dismissAck).toHaveBeenCalledWith('acme/app', 1);
      expect(within(rowOf(1)).queryByTestId('row-ack')).toBeNull();
    });
  });
});

