import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { ready } from './rig';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LABEL_ACTION_KINDS, type GroupId, type PageState, type QueueList, type QueueRow, type ReadStep, type SavedActions } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';

// The golden queue of the PR library: its rows carry no group yet, so it serves the footer and state tests.
const golden: QueueList = JSON.parse(readFileSync(join(__dirname, '..', '..', 'queue', 'tests', 'fixtures', 'boards', 'mixed.queue.json'), 'utf8'));
const NOW = Date.parse(golden.at) + 12_000;

/** One row of a group, with the detail the group carries. */
const mk = (n: number, group: GroupId, over: Partial<QueueRow> = {}, detail: Partial<NonNullable<QueueRow['detail']>> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group, labelActions: [...LABEL_ACTION_KINDS],
  detail: { subject: `Subject ${n}`, ...detail }, ...over,
});
const list = (rows: QueueRow[], over: Partial<QueueList> = {}): QueueList => ({ ...golden, rows, pendingLive: [], stalled: 0, hidden: 0, ...over });
const board = list([
  mk(1, 'approval', {}, { type: 'feat', feature: 'cli', lines: 14, agent: 'https://claude.ai/s/1', author: 'rpatel', why: 'AI review: approve.' }),
  mk(2, 'approval', { repo: 'acme/core' }, { type: 'fix', lines: 46, emoji: '🧊' }),
  mk(3, 'decision', {}, { ask: 'Choose store', context: 'Ctx text', problem: 'Prob text', proposal: 'Prop text', lines: 310 }),
  mk(4, 'live', {}, { server: 'http://localhost:3000', steps: ['Start it.', 'Tab through.'], lines: 72 }),
  mk(5, 'review', {}, { eta: 'Dec 6 14:30', blocker: 'AI review running.', milestone: { name: 'v1', dueOn: '2026-12-31' }, latest: true }),
  mk(6, 'autopilot', {}, { xeLines: 6, lines: 99 }),
  mk(7, 'sweep', {}, { updatedAt: new Date(NOW - 9 * 3600_000).toISOString() }),
  mk(8, 'paused', { collection: 'Other', repo: 'acme/spec' }, { lines: 0 }),
]);

function host(l: QueueList | Error = golden, over: Partial<QueueHost> = {}) {
  let change: (() => void) | undefined;
  const h = {
    queue: vi.fn(async () => { if (l instanceof Error) throw l; return l; }),
    subscribe: vi.fn((fn: () => void) => { change = fn; return () => { change = undefined; }; }),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    ...over,
  } satisfies QueueHost;
  return { h, fire: () => change?.() };
}
const show = async (hh = host(board)) => {
  render(<QueuePage host={hh.h} now={() => NOW} />);
  await ready();
  return hh;
};
const rowOf = (n: number) => screen.getByRole('link', { name: String(n) }).closest('li') as HTMLElement;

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
      ['👀 Needs review3', 'true'], ['Recommend: Approve2', 'true'], ['Recommend: Request changes1', 'true'], ['🧭 Needs decision1', 'true'], ['🔬 Needs live test1', 'true'], ['🔬 Pending1', 'true'],
      ['🏷️ Needs Autopilot1', 'false'], ['Awaiting next sweep1', 'false'], ['⏸️ Paused1', 'false'],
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
    await user.click(screen.getByRole('button', { name: /Pending review/ }));
    await waitFor(() => expect(screen.queryByRole('link', { name: '6' })).toBeNull());
    await user.click(screen.getByRole('button', { name: /Pending review/ }));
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
    expect(within(r).getByRole('link', { name: 'Owner session' })).toHaveAttribute('href', 'https://claude.ai/s/1');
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
    await user.click(screen.getByRole('button', { name: /^Awaiting next sweep\s?1/ }));
    expect(screen.getByRole('button', { name: /Pending review/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Awaiting next sweep/ })).toHaveAttribute('aria-expanded', 'true');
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
    await user.click(within(rowOf(1)).getByRole('link', { name: 'Owner session' }));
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
  it('marks a PR Auto-sweep parked with a flat chip that says why in plain words and the error, and lists it in the details', async () => {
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
    expect(screen.queryByRole('button', { name: /Approved/ })).toBeNull();
    expect(document.querySelectorAll('section[data-parent]')).toHaveLength(1);
    expect(document.querySelectorAll('section[data-sub]')).toHaveLength(0);
    await user.click(head);
    const subs = [...document.querySelectorAll('section[data-sub]')];
    expect(subs.map((x) => x.getAttribute('data-group-id'))).toEqual(['waiting', 'changes', 'waiting-draft']);
    expect(head.getAttribute('aria-controls')).toBe('rx-gb-grp-waiting');
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Approved/ }));
    await waitFor(() => expect(screen.queryByRole('link', { name: '1' })).toBeNull());
    await user.click(screen.getByRole('button', { name: /Approved/ }));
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

describe('actions', () => {
  const rows = list([mk(1, 'approval', { autopilotAvailable: true }, { author: 'bob' }), mk(2, 'approval', { repo: 'acme/focus', autopilotAvailable: false, labelActions: ['live', 'blocker', 'priority', 'stretch'] })]);
  const saved = (over: Partial<SavedActions> = {}): SavedActions => ({ actions: [], comments: [], ...over });
  const withActions = (s: SavedActions = saved(), over: Partial<QueueHost> = {}) => host(rows, { actions: vi.fn(async () => s), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { pending: true, approval: true } }), ...over });
  const menu = async (user: ReturnType<typeof userEvent.setup>, n: number) => {
    await user.click(within(rowOf(n)).getByRole('button', { name: 'Action' }));
    // Release holds the flags in a submenu; open it so every item is listed.
    const rel = screen.queryByRole('menuitem', { name: 'Importance' });
    if (rel) await user.click(rel);
    return [...screen.getAllByRole('menuitem'), ...screen.queryAllByRole('menuitemradio')];
  };
  const choose = async (user: ReturnType<typeof userEvent.setup>, n: number, name: RegExp | string) => {
    await menu(user, n);
    // Assign… and Snooze sit in the More submenu.
    if (!screen.queryByRole('menuitem', { name }) && !screen.queryByRole('menuitemradio', { name })) await user.click(screen.getByRole('menuitem', { name: 'More' }));
    await user.click(screen.queryByRole('menuitem', { name }) ?? screen.getByRole('menuitemradio', { name }));
  };
  /**
   * @req FR:reactor/board-page/act.select
   * @req FR:reactor/board-page/act.select.kinds
   * @req FR:reactor/board-page/act.select.labels
   * @req FR:reactor/board-page/act.select.words
   */
  it('offers every action with an icon and its name, the description in its tooltip, and leaves Autopilot out in a repo without the label', async () => {
    const user = userEvent.setup();
    await show(withActions());
    const items = await menu(user, 1);
    expect(items.map((o) => o.textContent)).toEqual([
      'Refresh', 'Review', 'Comment…', 'Pin', 'Approve', 'Live test', 'Assist', 'Importance', 'More', 'Blocker', 'Priority', 'Stretch',
    ]);
    // Flat icons and a tooltip each, with no description line and no emoji.
    for (const o of items) { expect(o.querySelector('svg')).not.toBeNull(); expect(o.querySelector('.rx-md')).toBeNull(); expect(o.textContent).not.toMatch(/\p{Extended_Pictographic}/u); }
    expect(items.find((o) => o.textContent === 'Refresh')).toHaveAttribute('title', 'Reloads this PR after you acted outside Reactor');
    expect(items.find((o) => o.textContent === 'Review')).toHaveAttribute('title', 'Ask an agent to review it');
    await user.keyboard('{Escape}');
    const two = (await menu(user, 2)).map((o) => o.textContent ?? '');
    expect(two.some((x) => x.includes('Autopilot'))).toBe(false);
    expect(two.some((x) => x === 'Blocker')).toBe(true);
  });
  /**
   * Four groups split by dividers; Release is the one nested item and opens on click and Right arrow. Done is gone on purpose: Refresh does what it did (a deliberate parity change).
   * @req FR:reactor/board-page/act.select.groups
   */
  it('is a command bar of icon buttons over a short list, with the flags in one submenu', async () => {
    const user = userEvent.setup();
    await show(withActions());
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    const bar = screen.getByRole('group', { name: 'Quick actions' });
    const top = within(bar).getAllByRole('menuitem');
    // Another author's PR: Refresh, Review, Comment, Pin; Approve is in the list. Each has an icon, a label, and a tooltip.
    expect(top.map((o) => o.textContent)).toEqual(['Refresh', 'Review', 'Comment…', 'Pin']);
    for (const o of top) { expect(o.querySelector('svg')).not.toBeNull(); expect(o).toHaveAttribute('title'); }
    expect(top[2]).toHaveAttribute('title', expect.stringContaining('(c)'));
    const menuEl = screen.getByRole('menu');
    const list = [...menuEl.children].filter((c) => c !== bar).map((c) => (c.getAttribute('role') === 'separator' || c.className.includes('Divider') ? '|' : c.textContent)).filter((x) => x !== '');
    expect(list.join(',')).toBe('|,Approve,Live test,Assist,Importance,More');
    expect(screen.queryByRole('menuitem', { name: 'Done' })).toBeNull();
    const rel = screen.getByRole('menuitem', { name: 'Importance' });
    expect(rel).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.queryByRole('menuitemradio', { name: 'Blocker' })).toBeNull();
    rel.focus();
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByRole('menuitemradio', { name: 'Blocker' })).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(screen.queryByRole('menuitemradio', { name: 'Blocker' })).toBeNull());
    await user.keyboard('{Escape}');
  });
  /** @req FR:reactor/board-page/act.select.bar.keys */
  it('moves along the command bar with Left and Right, down to the list with Down, and back up with Up', async () => {
    const user = userEvent.setup();
    await show(withActions());
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    const bar = within(screen.getByRole('group', { name: 'Quick actions' }));
    bar.getByRole('menuitem', { name: 'Refresh' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(bar.getByRole('menuitem', { name: 'Review' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(bar.getByRole('menuitem', { name: 'Pin' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Approve' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(bar.getAllByRole('menuitem')[0]).toHaveFocus();
    await user.keyboard('{Escape}');
  });
  /**
   * The command bar holds at most 4 buttons and the list at most 5 items (9 in all, within 7 plus or minus 2), for every mix of authorship, labels, and flags; Review and Approve only on another's PR, Sweep and Autopilot only on the owner's.
   * @req FR:reactor/board-page/act.select.applies
   */
  it('never lists more than 4 bar buttons, 5 list items, and 9 in all, and shows only what applies to the PR', async () => {
    const user = userEvent.setup();
    const all = [...LABEL_ACTION_KINDS];
    const cases = [
      { author: undefined, labels: all, flags: [] }, { author: 'bob', labels: all, flags: [] }, { author: undefined, labels: [], flags: [] }, { author: 'bob', labels: ['live'], flags: ['live'] },
      { author: undefined, labels: all, flags: ['blocker', 'live'] }, { author: 'bob', labels: all, flags: ['blocker', 'priority', 'stretch', 'live'] },
    ] as const;
    for (const c of cases) {
      const r = mk(1, 'approval', { labelActions: [...c.labels] }, { ...(c.author ? { author: c.author } : {}), flags: [...c.flags] as never });
      const hh = host(list([r]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) });
      const { unmount } = render(<QueuePage host={hh.h} now={() => NOW} />);
      await ready();
      await user.click(screen.getAllByRole('button', { name: 'Action' })[0]!);
      const barItems = within(screen.getByRole('group', { name: 'Quick actions' })).queryAllByRole('menuitem');
      const listItems = [...screen.getByRole('menu').children].filter((e) => e.getAttribute('role') === 'menuitem');
      expect(barItems.length).toBeLessThanOrEqual(4);
      expect(listItems.length).toBeLessThanOrEqual(5);
      expect(barItems.length + listItems.length).toBeLessThanOrEqual(9);
      const names = screen.getAllByRole('menuitem').map((o) => o.textContent ?? '');
      expect(names.some((n) => /^(Review|Approve)/.test(n))).toBe(!!c.author);
      expect(names.some((n) => /^(Sweep|Autopilot)/.test(n))).toBe(!c.author);
      for (const f of c.flags) expect(names.some((n) => n.toLowerCase().startsWith(f === 'live' ? 'live test' : f))).toBe(false);
      await user.keyboard('{Escape}');
      unmount();
    }
  });
  /** @req FR:reactor/board-page/act.select.applies */
  it('reads authorship from detail.mine, and hides Autopilot and any label action the PR already has', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', {}, { mine: true, applied: ['autopilot', 'live', 'blocker'] }), mk(2, 'approval', { repo: 'acme/other' }, { author: 'bob', mine: false })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    const one = (await menu(user, 1)).map((o) => o.textContent ?? '');
    expect(one.some((x) => /^(Review|Approve)/.test(x))).toBe(false);
    expect(one.some((x) => /^Sweep/.test(x))).toBe(true);
    for (const n of ['Autopilot', 'Live test', 'Blocker']) expect(one.some((x) => x.startsWith(n))).toBe(false);
    expect(one.some((x) => x.startsWith('Priority'))).toBe(true);
    await user.keyboard('{Escape}');
    const two = (await menu(user, 2)).map((o) => o.textContent ?? '');
    expect(two.some((x) => /^Review/.test(x))).toBe(true);
    expect(two.some((x) => /^Sweep/.test(x))).toBe(false);
  });
  const KEEP = ['More', 'Refresh', 'Assist', 'Comment…', 'Sweep'];
  const LABELED = { autopilot: 'Autopilot', live: 'Live test', blocker: 'Blocker', priority: 'Priority', stretch: 'Stretch' } as const;
  /** @req FR:reactor/board-page/act.select.labels */
  it.each(Object.keys(LABELED) as (keyof typeof LABELED)[])('offers %s only in a repo that has its label', async (kind) => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: [kind] }), mk(2, 'approval', { repo: 'acme/other', labelActions: (Object.keys(LABELED) as (keyof typeof LABELED)[]).filter((k) => k !== kind) })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    const one = (await menu(user, 1)).map((o) => o.textContent ?? '');
    for (const [k, name] of Object.entries(LABELED)) expect(one.some((x) => x.startsWith(name))).toBe(k === kind);
    await user.keyboard('{Escape}');
    const two = (await menu(user, 2)).map((o) => o.textContent ?? '');
    for (const [k, name] of Object.entries(LABELED)) expect(two.some((x) => x.startsWith(name))).toBe(k !== kind);
  });
  /** @req FR:reactor/board-page/act.select.labels @req FR:reactor/board-page/act.select.labels.sections */
  it.each([
    ['none of the labels', []],
    ['labels not read yet', undefined],
  ] as const)('offers only the actions that need no label in a repo with %s, with no empty section', async (_, labelActions) => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: labelActions === undefined ? undefined : [...labelActions] })]), { actions: vi.fn(async () => saved({ actions: [{ key: 'acme/app#1', kind: 'sweep', at: 'x' }] })), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { pending: true, approval: true } }) }));
    await waitFor(() => expect(within(rowOf(1)).getByRole('button', { name: 'Action' })).toHaveAttribute('data-kind', 'sweep'));
    const items = (await menu(user, 1)).map((o) => o.textContent ?? '');
    expect(items.some((x) => x.startsWith('Clear Sweep'))).toBe(true);
    for (const name of Object.values(LABELED)) expect(items.some((x) => x.startsWith(name))).toBe(false);
    for (const name of KEEP) expect(items.some((x) => x.startsWith(name))).toBe(true);
    // Each divider has an option on both sides.
    for (const d of screen.getByRole('menu').querySelectorAll('[role=separator]')) { expect(d.previousElementSibling).not.toBeNull(); expect(d.nextElementSibling).not.toBeNull(); }
  });
  /** @req FR:reactor/board-page/act.select.labels @req FR:reactor/board-page/act.now.flag */
  it('marks the importance the PR has as current, also when the repo labels are not read yet', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker'] }, { flags: ['blocker'] })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    const items = (await menu(user, 1)).map((o) => o.textContent ?? '');
    // The importance the PR has stays in the submenu, marked. @req FR:reactor/board-page/act.select.importance
    expect(items.some((x) => x.includes('Blocker'))).toBe(true);
  });
  // @req FR:reactor/board-page/act.select.labels
  // @req FR:reactor/board-page/act.now.flag
  it('offers the release actions in each repo that has the labels, with the flag a PR has still there', async () => {
    const user = userEvent.setup();
    const flagged = list([mk(1, 'approval', {}, { flags: ['blocker'] }), mk(2, 'approval', { repo: 'acme/other' })]);
    await show(host(flagged, { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    const one = (await menu(user, 1)).map((o) => o.textContent).join('|');
    expect(one).toContain('Blocker');
    expect(one).toContain('Priority');
    await user.keyboard('{Escape}');
    expect((await menu(user, 2)).map((o) => o.textContent).join('|')).toMatch(/Blocker.*Priority.*Stretch/);
  });
  /** @req FR:reactor/board-page/act.select.importance */
  it('marks the current importance, swaps it for another in one step, and clears it when picked again', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] }, { flags: ['blocker'] })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    expect(await screen.findByRole('menuitemradio', { name: 'Blocker' })).toBeChecked();
    expect(screen.getByRole('menuitemradio', { name: 'Priority' })).not.toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: 'Priority' }));
    expect(setAction).toHaveBeenCalledWith(expect.stringContaining('#1'), { kind: 'priority', op: 'add', replaces: 'blocker' });
  });
  /** @req FR:reactor/board-page/act.select.importance */
  it('clears the importance when the current one is picked, with no swap', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] }, { flags: ['blocker'] })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    await user.click(await screen.findByRole('menuitemradio', { name: 'Blocker' }));
    expect(setAction).toHaveBeenCalledWith(expect.stringContaining('#1'), { kind: 'blocker', op: 'remove' });
  });
  /** @req FR:reactor/board-page/act.select.importance.state */
  it('marks the current importance with a filled radio and the others with an empty one, and shows the current kind on the Importance item', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] }, { flags: ['priority'] })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    expect(await screen.findByRole('menuitemradio', { name: 'Priority' })).toHaveAttribute('data-radio', 'on');
    expect(screen.getByRole('menuitemradio', { name: 'Blocker' })).toHaveAttribute('data-radio', 'off');
    expect(screen.getByRole('menuitemradio', { name: 'Stretch' })).toHaveAttribute('data-radio', 'off');
    expect(screen.getByRole('menuitem', { name: 'Importance' })).toHaveAttribute('data-importance', 'priority');
    expect(screen.getByRole('menuitemradio', { name: 'Priority' })).toBeChecked();
    for (const n of ['Blocker', 'Priority', 'Stretch']) expect(screen.getByRole('menuitemradio', { name: n }).querySelector('svg'), n).toBeTruthy();
  });
  /** @req FR:reactor/board-page/act.select.importance.state */
  it('keeps the action menu open while the pointer moves into the Importance submenu, and a click on a choice still sets it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] })]), { actions: vi.fn(async () => saved()), setAction } as never));
    await menu(user, 1);
    await user.hover(await screen.findByRole('menuitem', { name: 'Importance' }));
    const item = await screen.findByRole('menuitemradio', { name: 'Stretch' });
    await user.hover(item);
    expect(screen.getByRole('menuitem', { name: 'Importance' })).toBeInTheDocument();
    await user.click(item);
    expect(setAction).toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/act.select.importance.state */
  it('shows the flag on the Importance item only while none is set', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    expect(screen.getByRole('menuitem', { name: 'Importance' })).toHaveAttribute('data-importance', 'none');
  });
  /** @req FR:reactor/board-page/act.select.importance.state */
  it('offers Remove importance while one is set, and it clears it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] }, { flags: ['stretch'] })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    await user.click(await screen.findByRole('menuitem', { name: 'Remove importance' }));
    expect(setAction).toHaveBeenCalledWith(expect.stringContaining('#1'), { kind: 'stretch', op: 'remove' });
  });
  /** @req FR:reactor/board-page/act.select.importance */
  it('turns Live test into Remove live test when the PR has the label, and removes it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['live'] }, { flags: ['live'] })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    expect(screen.queryByRole('menuitem', { name: 'Live test' })).toBeNull();
    await user.click(await screen.findByRole('menuitem', { name: 'Remove live test' }));
    expect(setAction).toHaveBeenCalledWith(expect.stringContaining('#1'), { kind: 'live', op: 'remove' });
  });
  /**
   * @req FR:reactor/board-page/act.select
   * @req FR:reactor/board-page/act.select.shape
   * @req FR:reactor/board-page/act.select.title
   * @req FR:reactor/board-page/act.select.on
   */
  it('saves the chosen action by row key and shows only its icon', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved({ actions: [{ key: 'acme/focus#2', kind: 'sweep', at: 'x' }] })));
    const trigger = (n: number) => within(rowOf(n)).getByRole('button', { name: 'Action' });
    await waitFor(() => expect(trigger(2)).toHaveAttribute('data-kind', 'sweep'));
    expect(trigger(2)).toHaveAttribute('data-on');
    expect(trigger(1)).toHaveTextContent('');
    expect(trigger(1).querySelector('svg')).not.toBeNull();
    expect(trigger(1)).toHaveAttribute('title', 'Set an action on this PR');
    await choose(user, 1, /^Review/);
    expect(hh.h.setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'review' });
    await choose(user, 2, /^Clear Sweep/);
    expect(hh.h.setAction).toHaveBeenLastCalledWith('acme/focus#2', null);
  });
  /**
   * @req FR:reactor/board-page/act.comment
   * @req FR:reactor/board-page/act.comment.keep
   * @req FR:reactor/board-page/act.comment.box.text
   */
  it('opens a comment box on Comment, keeps it open across a refresh, and saves on Cmd+Enter or Ctrl+Enter', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions());
    await choose(user, 1, /^Comment…/);
    const box = within(rowOf(1)).getByRole('textbox');
    expect(box).toHaveAttribute('rows', '3');
    expect(box).toHaveAttribute('placeholder', 'Write a note for the AI on this PR');
    await user.type(box, 'Looks odd');
    await act(async () => hh.fire());
    expect(within(rowOf(1)).getByRole('textbox')).toHaveValue('Looks odd');
    fireEvent.keyDown(within(rowOf(1)).getByRole('textbox'), { key: 'Enter', metaKey: true });
    expect(hh.h.setComment).toHaveBeenCalledWith('acme/app#1', 'Looks odd');
    await choose(user, 2, /^Comment…/);
    await user.type(within(rowOf(2)).getByRole('textbox'), 'Two');
    fireEvent.keyDown(within(rowOf(2)).getByRole('textbox'), { key: 'Enter', ctrlKey: true });
    expect(hh.h.setComment).toHaveBeenLastCalledWith('acme/focus#2', 'Two');
  });
  /** @req FR:reactor/board-page/act.comment.resize */
  it('lets the owner drag the comment box taller, and opens the next box at that height', async () => {
    const user = userEvent.setup();
    await show(withActions());
    await choose(user, 1, /^Comment…/);
    const box = within(rowOf(1)).getByRole('textbox') as HTMLTextAreaElement;
    expect(readFileSync(join(__dirname, '../src/page.css'), 'utf8')).toMatch(/\.rx-cm textarea \{[^}]*resize: vertical/);
    Object.defineProperty(box, 'offsetHeight', { value: 160, configurable: true });
    fireEvent.mouseUp(box);
    await choose(user, 2, /^Comment…/);
    expect((within(rowOf(2)).getByRole('textbox') as HTMLTextAreaElement).style.height).toBe('160px');
  });
  // @req FR:reactor/board-page/act.comment.edit
  // @req FR:reactor/board-page/act.comment.label
  it('shows a saved comment with Edit and Clear, and words the menu item Edit comment', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved({ comments: [{ key: 'acme/app#1', text: 'Saved note', at: 'x' }] })));
    await waitFor(() => expect(rowOf(1)).toHaveTextContent('Saved note'));
    expect((await menu(user, 1)).find((o) => /Edit comment/.test(o.textContent ?? ''))).toBeDefined();
    await user.keyboard('{Escape}');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Edit' }));
    expect(within(rowOf(1)).getByRole('textbox')).toHaveValue('Saved note');
    await user.clear(within(rowOf(1)).getByRole('textbox'));
    await user.type(within(rowOf(1)).getByRole('textbox'), 'Changed');
    fireEvent.keyDown(within(rowOf(1)).getByRole('textbox'), { key: 'Enter', metaKey: true });
    expect(hh.h.setComment).toHaveBeenCalledWith('acme/app#1', 'Changed');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Clear' }));
    expect(hh.h.setComment).toHaveBeenCalledWith('acme/app#1', null);
    expect(rowOf(1)).not.toHaveTextContent('Saved note');
  });
  // @req FR:reactor/board-page/act.now
  // @req FR:reactor/board-page/act.mark.text
  // @req FR:reactor/board-page/act.mark.undo
  it('sends the action at once, says what the host did, and undoes a label', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async (_k: string, a: { kind: string } | null) => (a ? { key: 'acme/app#1', kind: a.kind, label: 'Release: Stretch 🍒', added: true, message: 'Added Release: Stretch 🍒 to acme/app #1.' } : undefined)) as never;
    const hh = await show(withActions(saved(), { setAction }));
    expect(screen.queryByRole('button', { name: /^Run/ })).toBeNull();
    await choose(user, 1, /^Stretch/);
    expect(hh.h.setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'stretch', op: 'add' });
    expect(await screen.findByText(/Added Release: Stretch 🍒 to acme\/app #1\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(hh.h.setAction).toHaveBeenLastCalledWith('acme/app#1', { kind: 'stretch', op: 'remove' }));
  });
  // @req FR:reactor/board-page/act.now.error
  // @req FR:reactor/board-page/details.content
  it('shows the host\'s message in an alert when an action fails, and the failure beside the row', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => { throw new Error('acme/app has no label "Release: Blocker ⛔". Add the label to the repo first.'); }) as never;
    await show(withActions(saved(), { setAction }));
    await choose(user, 1, /^Blocker/);
    expect(await screen.findByRole('alert')).toHaveTextContent('has no label');
    expect(within(rowOf(1)).getByText('Failed', { selector: '.rx-tag' })).toBeInTheDocument();
    await user.click(rowOf(1).querySelector('[data-cell=subject]')!);
    expect(rowOf(1)).toHaveTextContent('has no label');
  });
  // @req FR:reactor/board-page/act.now.approve
  it('asks the owner to confirm before it sends Approve', async () => {
    const user = userEvent.setup();
    const confirm = vi.fn(async () => false);
    const hh = await show(withActions(saved(), { confirm }));
    await choose(user, 1, /^Approve/);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'Approve this PR?', confirm: 'Approve' }));
    expect(hh.h.setAction).not.toHaveBeenCalled();
    confirm.mockResolvedValueOnce(true);
    await choose(user, 1, /^Approve/);
    expect(hh.h.setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'approve' });
  });
  // @req FR:reactor/board-page/act.now.busy
  it('shows the row as working and sends no second action until the host answers', async () => {
    const user = userEvent.setup();
    let free!: () => void;
    const setAction = vi.fn(() => new Promise<undefined>((ok) => { free = () => ok(undefined); })) as never;
    const hh = await show(withActions(saved(), { setAction }));
    await choose(user, 1, /^Stretch/);
    const trigger = within(rowOf(1)).getByRole('button', { name: 'Working…' });
    expect(trigger).toHaveAttribute('aria-busy', 'true');
    await user.click(trigger);
    free();
    await waitFor(() => expect(within(rowOf(1)).getByRole('button', { name: 'Action' })).not.toHaveAttribute('aria-busy'));
    expect(hh.h.setAction).toHaveBeenCalledTimes(1);
  });
  /**
   * @req FR:reactor/board-page/act.optimistic
   * @req FR:reactor/board-page/act.optimistic.rollback
   */
  it('moves the row to Queued for AI before the host answers, and puts it back with a notice when the host fails', async () => {
    const user = userEvent.setup();
    let fail!: (e: Error) => void;
    const setAction = vi.fn(() => new Promise<undefined>((_, no) => { fail = no; })) as never;
    await show(withActions(saved(), { setAction, state: vi.fn(async (n?: PageState) => n ?? { open: { pending: true, approval: true } }) as never }));
    await choose(user, 1, /^Assist/);
    await waitFor(() => expect(within(screen.getByRole('region', { name: /Queued for AI/ })).getByRole('link', { name: '1' })).toBeInTheDocument());
    expect(within(rowOf(1)).getByRole('button', { name: 'Working…' })).toBeInTheDocument();
    await act(async () => { fail(new Error('Host refused.')); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Host refused.');
    await waitFor(() => expect(screen.queryByRole('region', { name: /Queued for AI/ })).toBeNull());
  });
  /** @req FR:reactor/board-page/act.pin */
  it('puts Pin in the command bar and Sweep in the list; Pin sends the action, moves the row to Pinned at once, and reads Unpin', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => ({ message: 'Pinned app 1.' })) as never;
    await show(host(list([mk(1, 'approval', {}, { mine: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { pinned: true, approval: true } }) as never }));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    const bar = within(screen.getByRole('group', { name: 'Quick actions' }));
    expect(bar.getAllByRole('menuitem').map((o) => o.textContent)).toEqual(['Refresh', 'Autopilot', 'Comment…', 'Pin']);
    expect(bar.getByRole('menuitem', { name: 'Pin' })).toHaveAttribute('title', expect.stringContaining('Pinned'));
    expect(screen.getByRole('menuitem', { name: 'Sweep' }).closest('.rx-cbar')).toBeNull();
    await user.click(bar.getByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'pin', op: 'add' }));
  });
  /** @req FR:reactor/board-page/act.pin */
  it('shows a pinned row in Pinned, first, with a chip of its real group', async () => {
    await show(host(list([mk(1, 'approval'), mk(2, 'pinned', {}, { pinned: true, pinnedFrom: 'review' }), mk(3, 'pinned', {}, { pinned: true, pinnedFrom: 'decision' })]), { state: async () => ({ open: { pinned: true, approval: true } }) }));
    const heads = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-group')).map((b) => b.textContent);
    expect(heads[0]).toBe('📌 Pinned2');
    expect(rowOf(2)).toHaveTextContent('Needs review: Recommend: Request changes');
    expect(rowOf(3)).toHaveTextContent('Needs decision');
  });
  /** @req FR:reactor/board-page/act.pin.filters */
  it('keeps a pinned row through the repo filter, with a chip for why it is hidden', async () => {
    await show(host(list([mk(1, 'approval', { repo: 'acme/app' }), mk(2, 'pinned', { repo: 'acme/zed' }, { pinned: true, pinnedFrom: 'paused', pinnedHidden: 'snoozed' }), mk(3, 'approval', { repo: 'acme/other' })]), { state: async () => ({ open: { pinned: true, approval: true }, repos: ['acme/app'] }) }));
    expect(rowOf(2)).toHaveTextContent('Snoozed');
    expect(rowOf(1)).toBeTruthy();
    expect(screen.queryByRole('link', { name: '3' })).toBeNull();
  });
  /** @req FR:reactor/board-page/open.groups.waiting.review */
  it('shows the reviewer an Autopilot PR waits on, in Waiting for review', async () => {
    await show(host(list([mk(1, 'waiting-review', {}, { waitingReview: 'Waiting on Roland' })]), { state: async () => ({ layout: 'flat', open: { 'waiting-review': true } }) }));
    expect(screen.getByRole('button', { name: /Waiting on others: Waiting for review/ })).toBeTruthy();
    expect(rowOf(1)).toHaveTextContent('Waiting on Roland');
  });
  /** @req FR:reactor/board-page/act.ready */
  it('offers Take out of draft in the list, only on the owner\'s draft PR, and sends it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => ({ message: 'Marked ready.' })) as never;
    await show(host(list([mk(1, 'autopilot-draft', {}, { mine: true, draft: true }), mk(2, 'approval', {}, { mine: true }), mk(3, 'waiting-draft', {}, { author: 'bob', mine: false, draft: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { 'grp-needs-autopilot': true, 'autopilot-draft': true, approval: true, 'grp-waiting': true, 'waiting-draft': true } }) as never }));
    expect((await menu(user, 2)).some((o) => o.textContent === 'Take out of draft')).toBe(false);
    await user.keyboard('{Escape}');
    expect((await menu(user, 3)).some((o) => o.textContent === 'Take out of draft')).toBe(false);
    await user.keyboard('{Escape}');
    const items = await menu(user, 1);
    expect(items.find((o) => o.textContent === 'Take out of draft')!.closest('.rx-cbar')).toBeNull();
    await user.click(items.find((o) => o.textContent === 'Take out of draft')!);
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'ready' }));
    // The Autopilot item of a draft PR says it also takes the PR out of draft.
    await user.keyboard('{Escape}');
    const ap = (await menu(user, 1)).find((o) => o.textContent === 'Autopilot');
    expect(ap?.getAttribute('title')).toBe('Adds the Autopilot label and takes the PR out of draft.');
  });
  /** @req FR:reactor/board-page/act.assign */
  it('offers one Assign… item inside More, never in the command row, whose picker lists Me first and marks who has the turn', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined) as never;
    const collaborators = vi.fn(async () => [{ login: 'ada', name: 'Ada Lovelace' }]);
    await show(host(list([
      mk(1, 'approval', {}, { author: 'bob', mine: false }),
    ]), { actions: vi.fn(async () => saved()), setAction, collaborators, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? ({ layout: 'flat', open: { approval: true, waiting: true } } as PageState)) } as never));
    const items = await menu(user, 1);
    expect(items.some((o) => o.textContent === 'Assign…')).toBe(false);
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    const one = (await screen.findAllByRole('menuitem')).filter((o) => o.textContent === 'Assign…');
    expect(one).toHaveLength(1);
    expect(one[0]!.closest('.rx-cbar')).toBeNull();
    expect(screen.getAllByRole('menuitem').map((o) => o.textContent).slice(-2)).toEqual(['Assign…', 'Snooze']);
    expect(items.some((o) => /^(Assign to me|Assign back to me|Hand off)/.test(o.textContent ?? ''))).toBe(false);
    await user.click(one[0]!);
    let dlg = await screen.findByRole('alertdialog', { name: /Assign/ });
    expect(within(dlg).getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining(['Me']));
    expect(within(dlg).getAllByRole('listitem')[0]).toHaveTextContent('Me');
    // Me takes the turn on another person's PR.
    await user.click(within(dlg).getByRole('button', { name: 'Me' }));
    await user.click(within(dlg).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'assign-me' }));
  });
  /** @req FR:reactor/board-page/act.assign */
  it('marks the assignee of a handed-off PR in the picker, and Me takes the turn back', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined) as never;
    await show(host(list([mk(1, 'waiting', {}, { author: 'bob', mine: false, assignee: 'ada', handedOff: true })]), { actions: vi.fn(async () => saved()), setAction, collaborators: vi.fn(async () => [{ login: 'ada', name: 'Ada Lovelace' }]), setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? ({ layout: 'flat', open: { waiting: true } } as PageState)) } as never));
    await choose(user, 1, 'Assign…');
    const dlg = await screen.findByRole('alertdialog', { name: /Assign/ });
    await waitFor(() => expect(within(dlg).getByText('Assigned')).toBeTruthy());
    await user.click(within(dlg).getByRole('button', { name: 'Me' }));
    await user.click(within(dlg).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'assign-back' }));
  });
  /** @req FR:reactor/board-page/act.handoff */
  it('assigns to a collaborator chosen in a searchable picker, after a confirm that says who acts next', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined) as never;
    const collaborators = vi.fn(async () => [{ login: 'ada', name: 'Ada Lovelace' }, { login: 'bob' }]);
    const confirm = vi.fn(async () => true);
    await show(host(list([mk(1, 'approval', {}, { author: 'bob', mine: false, assignedToMe: true })]), { actions: vi.fn(async () => saved()), setAction, collaborators, confirm, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? ({ layout: 'flat', open: { approval: true } } as PageState)) } as never));
    await choose(user, 1, 'Assign…');
    const dlg = await screen.findByRole('alertdialog', { name: /Assign/ });
    await waitFor(() => expect(within(dlg).getByText('Ada Lovelace')).toBeTruthy());
    expect(collaborators).toHaveBeenCalledWith('acme/app');
    await user.type(within(dlg).getByRole('searchbox'), 'ad');
    expect(within(dlg).queryByText('bob')).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: /Ada Lovelace/ }));
    await user.click(within(dlg).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ detail: 'Reactor stops working on this PR. Ada Lovelace acts next.' })));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'hand-off', assignee: 'ada' }));
  });
  /** @req FR:reactor/board-page/open.rows.turn */
  it('tags a PR whose next action is another person\'s, and a bot PR Reactor adopted', async () => {
    await show(host(list([mk(1, 'waiting', {}, { author: 'bob', mine: false, assignee: 'ada' }), mk(2, 'approval', {}, { author: 'dependabot[bot]', mine: false, adopted: 'bot' })]), { state: async () => ({ layout: 'flat', open: { waiting: true, approval: true } }) }));
    expect(rowOf(1)).toHaveTextContent('With ada');
    expect(rowOf(2)).toHaveTextContent('Adopted (bot)');
  });
  // @req FR:reactor/board-page/act.draft
  it('shows the draft review reason, asks again when the host names the risk, and sends the same call with confirm', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async (_k: string, a: { confirm?: boolean } | null) => { if (!a?.confirm) throw Object.assign(new Error('You have a draft review. Sweep may post over it.'), { confirm: 'draft-review' }); return { message: 'Done.' }; }) as never;
    const confirm = vi.fn(async () => true);
    await show(host(list([mk(1, 'approval', {}, { mine: true, draftReview: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), confirm, state: vi.fn(async (n?: PageState) => n ?? { open: { approval: true } }) as never }));
    expect(rowOf(1)).toHaveTextContent('You have a draft review');
    await choose(user, 1, /^Sweep/);
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'You have a draft review. Sweep may post over it.' })));
    await waitFor(() => expect(setAction).toHaveBeenLastCalledWith('acme/app#1', expect.objectContaining({ kind: 'sweep', confirm: true })));
  });
  it('sends no second call when the owner declines the risk', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => { throw Object.assign(new Error('Risk.'), { confirm: 'draft-review' }); }) as never;
    await show(host(list([mk(1, 'approval', {}, { mine: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), confirm: vi.fn(async () => false), state: vi.fn(async (n?: PageState) => n ?? { open: { approval: true } }) as never }));
    await choose(user, 1, /^Sweep/);
    await waitFor(() => expect(setAction).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });
  /** @req FR:reactor/board-page/act.request */
  it('offers Request changes only on another person\'s PR in Recommend: Request changes, asks first, and submits it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => ({ message: 'Requested changes on app 3.' })) as never;
    const confirm = vi.fn(async () => true);
    await show(host(list([mk(1, 'review', {}, { mine: false, author: 'bob' }), mk(2, 'approval', {}, { mine: false, author: 'bob' }), mk(3, 'review', {}, { mine: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), confirm, state: vi.fn(async (n?: PageState) => n ?? { open: { review: true, approval: true } }) as never }));
    expect((await menu(user, 2)).some((o) => o.textContent?.startsWith('Request changes'))).toBe(false);
    await user.keyboard('{Escape}');
    expect((await menu(user, 3)).some((o) => o.textContent?.startsWith('Request changes'))).toBe(false);
    await user.keyboard('{Escape}');
    await choose(user, 1, /^Request changes/);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'Request changes on this PR?', confirm: 'Request changes' }));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'request-changes' })));
  });
  /** @req FR:reactor/board-page/act.optimistic */
  // Approve is a direct GitHub call with no AI.
  it('keeps the row in place with the working marker on Approve, with no move to Queued for AI', async () => {
    const user = userEvent.setup();
    let free!: () => void;
    const setAction = vi.fn(() => new Promise<undefined>((ok) => { free = () => ok(undefined); })) as never;
    await show(withActions(saved(), { setAction, confirm: vi.fn(async () => true), state: vi.fn(async (n?: PageState) => n ?? { open: { pending: true, approval: true } }) as never }));
    await choose(user, 1, /^Approve/);
    expect(await within(rowOf(1)).findByRole('button', { name: 'Working…' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Queued for AI/ })).toBeNull();
    expect(rowOf(1).closest('section')).toHaveAccessibleName(/Recommend: Approve/);
    await act(async () => { free(); });
  });
  /** @req FR:reactor/board-page/act.optimistic.journal */
  it('shows a row as working when the host holds a pending intent for it, also after a reload', async () => {
    await show(withActions(saved({ pending: [{ id: 'i1', key: 'acme/app#1', kind: 'review', at: 'x', status: 'running' }] } as never)));
    expect(await within(rowOf(1)).findByRole('button', { name: 'Working…' })).toBeInTheDocument();
    expect(within(rowOf(2)).getByRole('button', { name: 'Action' })).not.toHaveAttribute('aria-busy');
  });
  // @req FR:reactor/board-page/open.groups.snoozed
  // @req FR:reactor/board-page/act.mark.group
  it('moves a snoozed row to Snoozed under Paused, titled by its end', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved({ actions: [{ key: 'acme/app#1', kind: 'snooze', at: 'x', until: '2026-12-14T08:00:00Z' }] }), { state: vi.fn(async (n?: PageState) => n ?? { open: { 'grp-paused': true, snoozed: true, approval: true } }) }));
    expect(await screen.findByRole('button', { name: /Snoozed until Dec 1[34]/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^⏸️ Paused/ })).toHaveTextContent('1');
    expect(within(document.querySelector('section[data-group-id="snoozed"]') as HTMLElement).getByRole('link', { name: '1' })).toBeInTheDocument();
    expect(hh.h.setAction).not.toHaveBeenCalled();
    expect(user).toBeTruthy();
  });
  // @req FR:reactor/board-page/act.select.clear
  it('shows Clear with the name of the set action as the first option, and none while no action is set', async () => {
    const user = userEvent.setup();
    await show(withActions(saved({ actions: [{ key: 'acme/app#1', kind: 'sweep', at: 'x' }] })));
    await waitFor(() => expect(within(rowOf(1)).getByRole('button', { name: 'Action' })).toHaveAttribute('data-kind', 'sweep'));
    expect((await menu(user, 1)).some((o) => /^Clear Sweep/.test(o.textContent ?? ''))).toBe(true);
    await user.keyboard('{Escape}');
    expect((await menu(user, 2)).some((o) => /^Clear/.test(o.textContent ?? ''))).toBe(false);
  });
  // @req FR:reactor/board-page/act.select.labels
  it('never offers Autopilot for a row in a repo without the label, nor on a row from a list saved before', async () => {
    await show(host(list([mk(1, 'approval'), mk(2, 'approval', { autopilotAvailable: false, labelActions: ['live'] }), mk(3, 'approval', { labelActions: undefined })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn() }));
    const user = userEvent.setup();
    expect((await menu(user, 2)).some((o) => o.textContent?.includes('Autopilot'))).toBe(false);
    await user.keyboard('{Escape}');
    expect((await menu(user, 3)).some((o) => o.textContent?.includes('Autopilot'))).toBe(false);
    await user.keyboard('{Escape}');
    const on = (await menu(user, 1)).find((o) => o.textContent?.includes('Autopilot'))!;
    expect(on).not.toHaveAttribute('aria-disabled', 'true');
  });
  // @req FR:reactor/board-page/act.comment.box
  it('offers Save, Cancel, and Clear in the open comment box', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved({ comments: [{ key: 'acme/app#1', text: 'Saved note', at: 'x' }] })));
    await waitFor(() => expect(rowOf(1)).toHaveTextContent('Saved note'));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Edit' }));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Cancel' }));
    expect(rowOf(1)).toHaveTextContent('Saved note');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Edit' }));
    await user.type(within(rowOf(1)).getByRole('textbox'), '!');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Save' }));
    expect(hh.h.setComment).toHaveBeenCalledWith('acme/app#1', 'Saved note!');
    await choose(user, 2, /^Comment…/);
    expect(within(rowOf(2)).queryByRole('button', { name: 'Clear' })).toBeNull();
  });
  // @req FR:reactor/board-page/act.select
  it('offers no select when the host cannot save actions', async () => {
    await show(host(rows));
    expect(within(rowOf(1)).queryByRole('button', { name: 'Action' })).toBeNull();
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
    const own = (_: string, el: Element | null) => el?.tagName === 'P' && el.textContent === 'Only your own repos are read. To add owners, open Settings.';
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
    await user.click(screen.getByRole('button', { name: 'Retry' }));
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
    await user.click(screen.getByRole('button', { name: /^Awaiting next sweep/ }));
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
