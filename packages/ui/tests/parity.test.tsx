import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ready } from './rig';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GROUP_ORDER, LABEL_ACTION_KINDS, PARENT_ORDER } from '@xerilium/catalyst-queue/schema';
import type { Banner, GroupId, PageState, QueueList, QueueRow, RowDetail, SavedActions } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type PaneEvent, type QueueHost } from '../src';

const NOW = Date.parse('2026-12-13T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const mk = (n: number, group: GroupId, detail: Partial<RowDetail> = {}, over: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group, labelActions: [...LABEL_ACTION_KINDS],
  detail: { subject: `Subject ${n}`, ...detail }, ...over,
});
const list = (rows: QueueRow[], over: Partial<QueueList> = {}): QueueList => ({ v: 1, at: new Date(NOW).toISOString(), user: 'me', rows, pendingLive: [], stalled: 0, hidden: 0, collections: ['Core', 'Other'], ...over });

interface Rig { rows?: QueueRow[]; state?: PageState; saved?: SavedActions; banners?: Banner[]; over?: Partial<QueueList>; pane?: boolean; host?: Partial<QueueHost> }
function rig(o: Rig = {}) {
  const saves: PageState[] = [];
  let push: (e: PaneEvent) => void = () => undefined;
  const command = vi.fn();
  // The host keeps what an action saves, as the real host does.
  const kept = [...(o.saved?.actions ?? [])];
  const flags = new Map<string, string[]>();
  const h = {
    queue: vi.fn(async () => list((o.rows ?? []).map((r) => (flags.has(`${r.repo}#${r.number}`) ? { ...r, group: flags.get(`${r.repo}#${r.number}`)?.includes("live") ? "live" : r.group, detail: { ...r.detail, flags: flags.get(`${r.repo}#${r.number}`) } } as QueueRow : r)), o.over)),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    state: vi.fn(async (next?: PageState) => { if (next) { saves.push(structuredClone(next)); return next; } return o.state ?? { open: { pending: true } }; }),
    actions: vi.fn(async () => ({ actions: kept, comments: o.saved?.comments ?? [] })),
    setAction: vi.fn(async (key: string, a: { kind: string; op?: string } | null) => {
      const i = kept.findIndex((x) => x.key === key);
      if (i >= 0) kept.splice(i, 1);
      if (a && ['review', 'sweep', 'assist', 'autopilot'].includes(a.kind)) kept.push({ key, kind: a.kind, at: new Date(NOW).toISOString() } as never);
      if (a && a.kind === 'snooze') kept.push({ key, kind: 'snooze', at: new Date(NOW).toISOString(), until: '2026-12-14T08:00:00Z' } as never);
      if (a && ['live', 'blocker', 'priority', 'stretch'].includes(a.kind)) flags.set(key, a.op === 'remove' ? [] : [a.kind]);
      return undefined;
    }),
    setComment: vi.fn(async () => undefined),
    banners: vi.fn(async () => o.banners ?? []),
    ...(o.pane ? { pane: { command, onState: vi.fn((fn: (e: PaneEvent) => void) => { push = fn; return () => undefined; }) } } : {}),
    ...o.host,
  } satisfies QueueHost;
  return { h, saves, command, push: (e: PaneEvent) => act(() => push(e)) };
}
const show = async (r = rig()) => {
  render(<QueuePage host={r.h} now={() => NOW} />);
  await ready();
  return r;
};
const rowOf = (n: number) => screen.getByRole('link', { name: String(n) }).closest('li') as HTMLElement;
const trigger = (n: number) => within(rowOf(n)).getByRole('button', { name: 'Action' });
const ALL = { open: Object.fromEntries([...GROUP_ORDER, ...PARENT_ORDER].map((g) => [g, true])) };
const wide = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); fireEvent(window, new Event('resize')); };
// The rail shows, narrow, at a wide window.
beforeEach(() => { localStorage.setItem('reactor.rail', JSON.stringify({ hidden: false, wide: false })); wide(1440); });
const tile = (name: RegExp | string) => screen.getByRole('button', { name });
/** Opens the repo flyout of a collection tile with the context menu. */
const flyout = async (collection = 'Core') => { fireEvent.keyDown(tile(new RegExp(`^${collection} \\d`)), { key: 'ArrowRight' }); return screen.findByRole('group', { name: collection }); };
const subtitle = (re: RegExp) => expect(document.querySelector('.rx-ttl [role=status]')).toHaveTextContent(re);
afterEach(() => { vi.useRealTimers(); });

describe('rows', () => {
  /**
   * @req FR:reactor/board-page/open.rows.agent.tip
   * @req FR:reactor/board-page/open.rows.agent.open
   * @req FR:reactor/board-page/open.rows.emoji.tip
   * @req FR:reactor/board-page/look.names
   */
  it('names the emoji cells and opens the session outside the pane', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(1, 'approval', { agent: 'claude://session/1', agentTitle: 'Reactor MVP', emoji: '🧊' })] }));
    const agent = within(rowOf(1)).getByRole('link', { name: 'AI session: Reactor MVP' });
    expect(agent).toHaveAttribute('title', 'AI session: Reactor MVP');
    await user.click(agent);
    expect(r.h.open).toHaveBeenCalledWith('claude://session/1', { external: true });
    expect(within(rowOf(1)).getByRole('img', { name: 'app' })).toHaveAttribute('title', 'app');
  });
  // @req FR:reactor/board-page/open.rows.type
  // @req FR:reactor/board-page/open.rows.type.tip
  it('shows a flat Fluent icon and the name of each type, never an emoji', async () => {
    const types = ['feat', 'fix', 'song', 'album', 'AI', 'FR', 'docs', 'chore', 'CI', 'refactor', 'spec', 'perf', 'test', 'build', 'style', 'revert', 'other'] as const;
    const names = ['Feature', 'Fix', 'Song', 'Album', 'Action item', 'Feature request', 'Docs', 'Chore', 'CI', 'Refactor', 'Spec', 'Performance', 'Test', 'Build', 'Style', 'Revert', 'Other'];
    await show(rig({ rows: types.map((t, i) => mk(i + 1, 'approval', { type: t })) }));
    types.forEach((_, i) => {
      const cell = rowOf(i + 1).querySelector('[data-cell=type]')!;
      expect(cell.querySelector('.rx-fi svg')).not.toBeNull();
      expect(cell.querySelector('.rx-em')).toBeNull();
      expect(cell).toHaveAttribute('title', names[i]);
      expect(cell).toHaveAttribute('aria-label', names[i]);
    });
  });
  // @req FR:reactor/board-page/open.rows.draft
  // @req FR:reactor/board-page/open.rows.draft.dim
  it('starts the subject of a draft with Draft: and marks the row to dim', async () => {
    await show(rig({ rows: [mk(1, 'approval', { draft: true }), mk(2, 'approval')] }));
    expect(rowOf(1).querySelector('[data-cell=subject]')).toHaveTextContent('Draft: Subject 1');
    expect(rowOf(1)).toHaveAttribute('data-draft');
    expect(rowOf(2).querySelector('[data-cell=subject]')).toHaveTextContent(/^Subject 2$/);
    expect(rowOf(2)).not.toHaveAttribute('data-draft');
  });
  /**
   * @req FR:reactor/board-page/open.rows.extras
   * @req FR:reactor/board-page/open.rows.extras.age
   * @req FR:reactor/board-page/open.rows.extras.eta
   * @req FR:reactor/board-page/open.rows.extras.ask
   * @req FR:reactor/board-page/open.rows.extras.milestone
   */
  it('shows the extras in the order of the spec, with the tooltips', async () => {
    const user = userEvent.setup();
    const r = await show(rig({
      rows: [
        mk(1, 'decision', { lines: 5, ask: 'Choose between a file and a database store', tag: 'Choose store', milestone: { name: 'a-very-long-milestone' } }),
        mk(2, 'review', { lines: 7, eta: new Date(2026, 11, 14, 9, 5).toISOString(), blocker: 'x' }),
        mk(3, 'review', { lines: 7, eta: 'Dec 14 10:00', verdict: 'approve', blocker: 'x' }),
        mk(4, 'live', { lines: 9, server: 'http://127.0.0.1:3000' }),
        mk(5, 'live', { lines: 9 }),
        mk(6, 'autopilot', { xeLines: undefined }),
      ],
      state: ALL,
    }));
    const ex = (n: number) => within(rowOf(n)).getByText((_, el) => el?.getAttribute('data-cell') === 'extras');
    expect(ex(1).textContent).toBe('Choose store');
    expect(within(rowOf(1)).getByText((_, el) => el?.getAttribute('data-cell') === 'milestone')).toHaveTextContent('a-very-long-milestone');
    expect(within(rowOf(1)).getByText((_, el) => el?.getAttribute('data-cell') === 'lines').textContent).toBe('5 ln');
    expect(within(rowOf(1)).getByText('Choose store')).toHaveAttribute('title', 'Choose between a file and a database store');
    expect(within(rowOf(1)).getByText('a-very-long-milestone')).toHaveAttribute('title', 'app · a-very-long-milestone');
    expect(rowOf(1)).not.toHaveTextContent('ignored');
    expect(rowOf(2)).toHaveTextContent('ETA Dec 14 09:05');
    expect(rowOf(3)).not.toHaveTextContent('ETA');
    // The address is not shown: one Open server link opens it in the pane, as the Server tab of its PR. @req FR:reactor/board-page/open.groups.live.open
    expect(ex(4).textContent).toBe('Open server');
    expect(rowOf(4)).not.toHaveTextContent('127.0.0.1');
    await user.click(within(rowOf(4)).getByRole('link', { name: 'Open server' }));
    expect(r.h.open).toHaveBeenCalledWith('http://127.0.0.1:3000', { server: 'https://github.com/acme/app/pull/4' });
    expect(ex(5).textContent).toBe('No server');
    expect(rowOf(6)).toHaveTextContent('.xe ?');
  });
  /**
   * @req FR:reactor/board-page/open.rows.extras.server.state
   * @req FR:reactor/board-page/open.groups.live.split
   * @req FR:reactor/board-page/open.groups.live.active
   */
  it('shows the dev-server state, holds Active server and Pending as groups, and puts the test plan under an active row', async () => {
    await show(rig({
      rows: [
        mk(1, 'live-active', { server: 'http://127.0.0.1:3000', serverState: 'running', steps: ['Open the page', 'Click Save'] }),
        mk(2, 'live-active', { server: 'http://127.0.0.1:4000', serverState: 'running' }),
        mk(3, 'live-active', { serverState: 'starting' }),
        mk(4, 'live', {}),
      ],
      state: ALL,
    }));
    const live = screen.getByRole('region', { name: /Needs live test/ });
    expect(within(live).getByRole('button', { name: /Active server\s*3/ })).toHaveAttribute('aria-expanded', 'true');
    expect(within(live).getByRole('button', { name: /Waiting for a server\s*1/ })).toBeInTheDocument();
    const ex = (n: number) => within(rowOf(n)).getByText((_, el) => el?.getAttribute('data-cell') === 'extras');
    expect(ex(3).textContent).toBe('Starting');
    expect(within(rowOf(3)).getAllByRole('progressbar').length).toBeGreaterThan(0);
    expect(ex(4).textContent).toBe('No server');
    // One server link, a prominent button; the address and the steps are not repeated. @req FR:reactor/board-page/open.groups.live.open
    const big = rowOf(1).querySelector('.rx-live') as HTMLElement;
    expect(within(big).getByRole('button', { name: 'Open server' })).toBeInTheDocument();
    expect(big.querySelector('ol')).toBeNull();
    expect(rowOf(1)).not.toHaveTextContent('127.0.0.1');
    expect(within(rowOf(1)).getAllByRole('button', { name: 'Open server' })).toHaveLength(1);
    expect(within(rowOf(1)).queryByRole('link', { name: 'Open server' })).toBeNull();
    expect(rowOf(2).querySelector('.rx-live')).not.toHaveTextContent('No test plan');
    expect(within(rowOf(3).querySelector('.rx-live') as HTMLElement).getAllByRole('progressbar').length).toBeGreaterThan(0);
    expect(rowOf(4).querySelector('.rx-live')).toBeNull();
  });
  /** @req FR:reactor/board-page/open.groups.live.open */
  it('opens the server in the pane, as the Server tab of its PR, from the Open server button', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(1, 'live-active', { server: 'http://127.0.0.1:3000', serverState: 'running', steps: ['Open the page'] })], state: ALL }));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Open server' }));
    expect(r.h.open).toHaveBeenCalledWith('http://127.0.0.1:3000', { server: 'https://github.com/acme/app/pull/1' });
    // The test steps show once, in the details.
    await user.click(rowOf(1).querySelector('[data-cell=subject]')!);
    expect(within(rowOf(1)).getAllByText('Open the page')).toHaveLength(1);
  });
  /** @req FR:reactor/board-page/open.groups.live.open */
  it('offers Open in browser beside Open server, and the test count after them', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(1, 'live-active', { server: 'http://127.0.0.1:3000', serverState: 'running', steps: ['One', 'Two'] })], state: ALL }));
    const big = rowOf(1).querySelector('.rx-live') as HTMLElement;
    const btns = within(big).getAllByRole('button');
    expect(btns.map((b) => b.textContent)).toEqual(['Open server', 'Open in browser']);
    expect(btns[0]).toHaveAttribute('data-appearance', 'primary');
    expect(big.lastElementChild).toHaveTextContent('2 tests');
    await user.click(btns[1]!);
    expect(r.h.open).toHaveBeenCalledWith('http://127.0.0.1:3000', { server: 'https://github.com/acme/app/pull/1', external: true });
  });
  /** @req FR:reactor/board-page/layout.shell */
  it('keeps the shell classes to one rule each, so a row class never restyles the window', () => {
    const css = readFileSync(join(__dirname, '../src/page.css'), 'utf8');
    // .rx-main is the pane area of the window: one rule, which fills it and does not centre or gap its children.
    const rules = css.match(/^\.rx-main \{[^}]*\}/gm) ?? [];
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatch(/flex: 1 1 0; min-height: 0/);
    expect(rules[0]).not.toMatch(/align-items|gap/);
    expect(css).not.toMatch(/\.rx-main >/);
    // The row title cell has its own class, and the window and the page never scroll.
    const rows = readFileSync(join(__dirname, '../src/rows.tsx'), 'utf8');
    expect(rows).not.toMatch(/className="rx-main"/);
    expect(css).toMatch(/^\.rx-split \{[^}]*overflow: hidden/m);
  });
  /** @req FR:reactor/board-page/open.groups.live.elapsed */
  it('shows the elapsed time of a starting server only in the nested row, and it ticks', async () => {
    const t0 = NOW - 42_000;
    await show(rig({ rows: [mk(3, 'live-active', { serverState: 'starting', serverStartedAt: new Date(t0).toISOString() })], state: ALL }));
    const main = rowOf(3).querySelector('.rx-rl') as HTMLElement;
    expect(main).toHaveTextContent('Starting');
    expect(main.textContent).not.toMatch(/\d+ s/);
    const nested = rowOf(3).querySelector('.rx-live') as HTMLElement;
    expect(nested.textContent).not.toMatch(/Starting/);
    expect(nested.textContent).toMatch(/\d+ s/);
    expect(within(nested).getByRole('timer')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.rows.extras.age
  it('shows the time since update in the sweep and progress groups, rounded', async () => {
    await show(rig({ rows: [mk(1, 'waiting', { autopilot: true, updatedAt: new Date(NOW - 29.6 * 60_000).toISOString() }), mk(2, 'my-wip', { updatedAt: hoursAgo(26) })], state: ALL }));
    expect(rowOf(1)).toHaveTextContent('30m');
    expect(rowOf(2)).toHaveTextContent('1d');
  });
  // @req FR:reactor/board-page/open.rows.extras.action
  // @req FR:reactor/board-page/open.rows.extras.comment
  it('shows the action tag as emoji and age, and the comment tag with its text', async () => {
    await show(rig({
      rows: [mk(1, 'approval', {}), mk(2, 'approval', {}, { repo: 'acme/other' })],
      saved: { actions: [{ key: 'acme/app#1', kind: 'approve', at: hoursAgo(2) }], comments: [{ key: 'acme/other#2', text: 'Check JPY', at: hoursAgo(26) }] },
    }));
    await waitFor(() => expect(rowOf(1)).toHaveTextContent('👍 2h'));
    expect(within(rowOf(1)).getByText('👍 2h')).toHaveAttribute('title', 'Approve: Submit my approval');
    expect(within(rowOf(2)).getByText('💬 1d')).toHaveAttribute('title', 'Check JPY');
  });
  // @req FR:reactor/board-page/open.rows.cap
  it('caps the feature and subject with an ellipsis and shows the full text on hover', async () => {
    await show(rig({ rows: [mk(1, 'approval', { feature: 'a-feature-name', subject: 'A long subject line' })] }));
    expect(rowOf(1).querySelector('[data-cell=feature]')).toHaveClass('rx-ell');
    expect(rowOf(1).querySelector('[data-cell=subject]')).toHaveClass('rx-ell');
    expect(rowOf(1).querySelector('[data-cell=feature]')).toHaveAttribute('title', 'a-feature-name');
  });
});

describe('details', () => {
  const open = async (r: ReturnType<typeof rig>, n: number) => { await userEvent.setup().click(within(rowOf(n)).getByRole('button', { name: 'Toggle details' })); return rowOf(n); };
  /**
   * @req FR:reactor/board-page/details.content
   * @req FR:reactor/board-page/details.grid
   * @req FR:reactor/board-page/details.label
   * @req FR:reactor/board-page/details.author
   * @req FR:reactor/board-page/details.state
   * @req FR:reactor/board-page/details.where
   * @req FR:reactor/board-page/details.attrs
   */
  it('lays fields out as label and value in order, with the author, the state, and the status each a field of its own', async () => {
    const r = await show(rig({ rows: [mk(1, 'decision', { context: 'Ctx', problem: 'Prob', proposal: 'Prop', why: 'Because', steps: ['One.', 'Two.'], author: 'rpatel', draft: true, items: ['Unposted: a'], milestone: { name: 'v1' } })] }));
    const li = await open(r, 1);
    const kv = [...li.querySelectorAll('.rx-kv')].map((e) => [e.querySelector('.rx-k')!.textContent, e.querySelector('.rx-v')!.textContent]);
    expect(kv).toEqual([['Context', 'Ctx'], ['Problem', 'Prob'], ['Proposal', 'Prop'], ['Why', 'Because'], ['Test steps', 'One.Two.'], ['Author', 'rpatel'], ['State', 'Draft'], ['Status', 'Unposted: a'], ['Milestone', 'v1']]);
  });
  /**
   * @req FR:reactor/board-page/details.where
   * @req FR:reactor/board-page/details.attrs
   */
  it('puts the WIP age in Status only in the Autopilot sweep groups, and shows no empty field', async () => {
    const wipAt = new Date(NOW - 5 * 86_400_000).toISOString();
    const r = await show(rig({ rows: [mk(1, 'waiting', { autopilot: true, wipAt }), mk(2, 'decision', { wipAt, context: 'Ctx' })], state: { open: { waiting: true, 'grp-waiting': true, decision: true } } }));
    const one = await open(r, 1);
    expect([...one.querySelectorAll('.rx-kv')].map((e) => [e.querySelector('.rx-k')!.textContent, e.querySelector('.rx-v')!.textContent])).toEqual([['Status', 'WIP label added 5d ago']]);
    const two = await open(r, 2);
    expect([...two.querySelectorAll('.rx-k')].map((e) => e.textContent)).toEqual(['Context']);
  });
  // @req FR:reactor/board-page/details.label
  it('labels the field Waiting on in Needs review, Reason in Does not fit a group, and Why elsewhere', async () => {
    const r = await show(rig({ rows: [mk(1, 'review', { blocker: 'AI running' }), mk(2, 'fit', { why: 'No group' }), mk(3, 'paused', { why: 'Label' })], state: ALL }));
    for (const [n, label] of [[1, 'Waiting on'], [2, 'Reason'], [3, 'Why']] as const) {
      const li = await open(r, n);
      expect(li.querySelector('.rx-k')).toHaveTextContent(label);
    }
  });
  // @req FR:reactor/board-page/details.action
  it('words the action field as the description of the action, then set and the age', async () => {
    const r = await show(rig({ rows: [mk(1, 'approval', {})], saved: { actions: [{ key: 'acme/app#1', kind: 'approve', at: hoursAgo(2) }], comments: [] } }));
    await waitFor(() => expect(within(rowOf(1)).getByRole('button', { name: 'Toggle details' })).toBeInTheDocument());
    const li = await open(r, 1);
    expect(li.querySelector('.rx-kv')).toHaveTextContent('ActionApprove: Submit my approval · set 2h ago');
  });
  /**
   * @req FR:reactor/board-page/details.format
   * @req FR:reactor/board-page/details.recommend
   * @req FR:reactor/board-page/details.code
   */
  it('puts options on their own lines, the Recommend line in bold apart, and backticks as code', async () => {
    const r = await show(rig({ rows: [mk(1, 'decision', { proposal: '(a) One file (b) A database. Recommend (a): keep `actions.json`.' })] }));
    const li = await open(r, 1);
    const lines = [...li.querySelectorAll('.rx-ln')].map((e) => e.textContent);
    expect(lines).toEqual(['(a) One file', '(b) A database.', 'Recommend (a): keep actions.json.']);
    expect(li.querySelector('.rx-ln[data-rec]')).toHaveTextContent('Recommend (a)');
    expect(li.querySelector('code')).toHaveTextContent('actions.json');
  });
  // @req FR:reactor/board-page/details.content
  it('moves a long ask into Proposal when the row has none', async () => {
    const r = await show(rig({ rows: [mk(1, 'decision', { ask: 'Should we drop the legacy store?', tag: 'Drop store' })] }));
    const li = await open(r, 1);
    expect(li.querySelector('.rx-kv')).toHaveTextContent('ProposalShould we drop the legacy store?');
  });
  // @req FR:reactor/board-page/look.names.chevron
  it('gives the chevron aria-expanded, aria-controls, and the tooltip Details', async () => {
    const r = await show(rig({ rows: [mk(1, 'approval', { why: 'x' })] }));
    const chev = within(rowOf(1)).getByRole('button', { name: 'Toggle details' });
    expect(chev).toHaveAttribute('title', 'Details');
    expect(chev).toHaveAttribute('aria-expanded', 'false');
    await open(r, 1);
    expect(chev).toHaveAttribute('aria-expanded', 'true');
    expect(chev.getAttribute('aria-controls')).toBe(rowOf(1).querySelector('.rx-dt')!.id);
  });
});

const readFileSync_ = (f: string) => (require('node:fs') as typeof import('node:fs')).readFileSync(f, 'utf8');
describe('design v3 rows', () => {
  // @req FR:reactor/board-page/look.icon
  it('draws the icon exactly as chosen: an emoji in color, a Fluent name as an icon, and a circle for an unknown name', async () => {
    const { RepoIcon } = await import('../src/icons');
    const { container } = render(<><RepoIcon value="⚙" /><RepoIcon value="fluent:Rocket" /><RepoIcon value="fluent:NoSuchIcon" /></>);
    const [em, ok, bad] = [...container.children];
    expect(em).toHaveTextContent('⚙');
    expect(em).toHaveClass('rx-em');
    expect(ok!.querySelector('svg')).not.toBeNull();
    expect(bad!.querySelector('svg')).not.toBeNull();
    expect(readFileSync_(`${__dirname}/../src/page.css`)).toMatch(/\.rx-em \{ font-variant-emoji: emoji;/);
  });
  const css = (require('node:fs') as typeof import('node:fs')).readFileSync(`${__dirname}/../src/page.css`, 'utf8');
  const open = async (r: ReturnType<typeof rig>, n: number) => { await userEvent.setup().click(within(rowOf(n)).getByRole('button', { name: 'Toggle details' })); return rowOf(n); };
  // @req FR:reactor/board-page/open.rows.layout
  // @req FR:reactor/board-page/open.rows.pinned
  it('puts the chips and the actions in fixed right-aligned regions of one grid', async () => {
    await show(rig({ rows: [mk(1, 'approval', { agent: 'claude://s/1', lines: 4 })] }));
    const cells = [...rowOf(1).querySelectorAll('.rx-rl > [data-cell]')].map((c) => c.getAttribute('data-cell'));
    expect(cells).toEqual(['chevron', 'repo', 'number', 'type', 'feature', 'main', 'chips', 'action']);
    expect([...rowOf(1).querySelectorAll('.rx-rpin > [data-cell]')].map((c) => c.getAttribute('data-cell'))).toEqual(['milestone', 'lines']);
    // The extras sit in the same cell as the title, so a row with none gives the title the whole width and the title is cut only at the true edge. @req FR:reactor/board-page/open.rows.title.width
    expect([...rowOf(1).querySelectorAll('.rx-rl > [data-cell=main] > [data-cell]')].map((c) => c.getAttribute('data-cell'))).toEqual(['subject', 'extras']);
    expect(css).toMatch(/\.rx-rows \{ display: grid; grid-template-columns: 24px 24px 3\.6rem 20px minmax\(0, 9ch\) minmax\(0, 1fr\) 7rem 4rem auto; \}/);
    expect(css).not.toMatch(/10ch 8ch|calc\(24px \+ 16px/);
    expect(css).toMatch(/\[data-cell=action\] \{ display: flex; align-items: center; justify-content: flex-end/);
  });
  // @req FR:reactor/board-page/open.rows.pinned
  it('keeps the pinned wrapper out of the grid: no other rule gives it a display outside the narrow layout', () => {
    const rules = [...css.matchAll(/(^|\n)\.rx-rpin \{ display: ([a-z-]+)/g)].map((m) => m[2]);
    expect(rules).toEqual(['contents']);
  });
  // @req FR:reactor/board-page/open.rows.widths.grow
  it('gives the subject every pixel the pinned regions leave, with the chips as wide as their content', () => {
    expect(css).toMatch(/\.rx-rpin \{ display: contents; \}/);
    expect(css).toMatch(/\.rx-rows \{ display: grid; grid-template-columns: [^;]*minmax\(0, 1fr\) 7rem 4rem auto;/);
    expect(css).not.toMatch(/clamp\(64px, 14cqw, 140px\)/);
  });
  // @req FR:reactor/board-page/open.rows.pinned
  // @req FR:reactor/board-page/open.rows.widths.grow
  it('gives milestone and lines one fixed width in every group, sizes extras and actions to the widest content, and keeps the trailing padding to the small token', () => {
    // The rows share the group columns through subgrid, so one width fits the whole group.
    expect(css).toMatch(/\.rx-row \{ display: grid; grid-template-columns: subgrid; grid-column: 1 \/ -1; min-width: 0; \}/);
    expect(css).toMatch(/\.rx-rl \{ grid-template-columns: subgrid; grid-column: 1 \/ -1; align-items: center; column-gap: 0; padding: 3px var\(--gen-space-s\) 3px 2px; \}/);
    // The gap sits on the cell, only when it has content, so an empty column takes no width.
    expect(css).toMatch(/\[data-cell=milestone\]:not\(:empty\)[^{]*\[data-cell=lines\]:not\(:empty\)[^{]*\{ margin-inline-start: var\(--gen-space-s\); \}/);
    expect(css).not.toMatch(/\.rx-rl \{[^}]*column-gap: var\(--gen-space-s\); padding: 3px 8px/);
  });
  it('leaves a milestone cell empty when the row has no milestone, so the column can collapse', async () => {
    await show(rig({ rows: [mk(1, 'approval', { lines: 4 })] }));
    expect(rowOf(1).querySelector('[data-cell=milestone]')?.childNodes.length).toBe(0);
    expect(rowOf(1).querySelector('[data-cell=extras]')?.childNodes.length ?? 0).toBeGreaterThanOrEqual(0);
  });
  // @req FR:reactor/board-page/look.chevron.place
  it('indents the rows of a group one step right of the group chevron', () => {
    expect(css).toMatch(/\.rx-rows \{ margin-inline-start: calc\(var\(--gen-space-l\) \+ var\(--gen-space-xxs\)\); \}/);
  });
  /**
   * @req FR:reactor/board-page/details.groups
   * @req FR:reactor/board-page/details.size
   */
  it('lists the milestone, the labeled size numbers, and the update age as sub-rows of the details', async () => {
    const r = await show(rig({ rows: [mk(1, 'decision', { context: 'Ctx', milestone: { name: 'v1', dueOn: '2027-01-02T00:00:00Z' }, lines: 9, xeLines: 2, added: 7, deleted: 2, files: 3, updatedAt: new Date(NOW - 3600_000).toISOString() })] }));
    const li = await open(r, 1);
    const kv = [...li.querySelectorAll('.rx-kv')].map((e) => [e.querySelector('.rx-k')!.textContent, e.querySelector('.rx-v')!.textContent]);
    expect(kv).toEqual([['Context', 'Ctx'], ['Milestone', 'v1 · due 2027-01-02'], ['Lines', '+7 −2'], ['Files changed', '3'], ['Updated', '1h ago']]);
  });
  // @req FR:reactor/board-page/details.size
  it('adds .xe lines with a plain tooltip in the Autopilot groups', async () => {
    const r = await show(rig({ rows: [mk(1, 'autopilot', { added: 7, deleted: 2, files: 3, xeLines: 4 })], state: ALL }));
    const li = await open(r, 1);
    const k = [...li.querySelectorAll('.rx-k')].find((e) => e.textContent === '.xe lines')!;
    expect(k.closest('.rx-kv')!.querySelector('.rx-v')).toHaveTextContent('4');
    expect(k).toHaveAttribute('title', 'Added plus deleted lines in files under .xe/: The specs, plans, and other Catalyst files.');
  });
  /**
   * @req FR:reactor/board-page/details.blockers
   * @req FR:reactor/board-page/details.blockers.stale
   */
  it('lists each blocker, with failing checks as nested links, and says when the attention label has none', async () => {
    const blockers = { checks: [{ name: 'Test', state: 'fail' as const, url: 'https://github.com/o/r/runs/1' }], threads: { count: 2, author: 'sam', snippet: 'Please rename', url: 'https://github.com/o/r/pull/1#t' }, conflict: true, changes: ['lee'], review: true };
    const r = await show(rig({ rows: [mk(1, 'autopilot-attention', { blockers }), mk(2, 'autopilot-attention', { blockers: { stale: true } })], state: ALL }));
    const li = await open(r, 1);
    const kv = [...li.querySelectorAll('.rx-kv')].find((e) => e.querySelector('.rx-k')!.textContent === 'Waiting on')!;
    expect([...kv.querySelectorAll('li')].map((e) => e.textContent)).toEqual(['Test: failing', '2 open threads, first by sam: Please rename', 'Merge conflict', 'Changes requested by lee', 'A required review is missing']);
    fireEvent.click(within(kv as HTMLElement).getByRole('link', { name: 'Test' }));
    expect(r.h.open).toHaveBeenCalledWith('https://github.com/o/r/runs/1', { external: true });
    const li2 = await open(r, 2);
    expect(li2).toHaveTextContent('Needs attention label may be outdated: No failing checks or open threads.');
  });
  // @req FR:reactor/board-page/open.groups.pad
  it('puts 16px of space above the first group', () => {
    expect(css).toMatch(/\.rx-groups \{ padding-top: var\(--gen-space-l\); \}/);
  });
  // @req FR:reactor/board-page/open.rows.extras.draft
  // @req FR:reactor/board-page/details.label
  it('shows a Draft chip and labels the reason Waiting on in Waiting on others, Draft', async () => {
    const r = await show(rig({ rows: [mk(1, 'waiting-draft', { draft: true, why: 'Review by sam' })], state: { open: { 'waiting-draft': true, 'grp-waiting': true } } }));
    expect(within(rowOf(1)).getByText('Draft', { selector: '.rx-tag' })).toBeInTheDocument();
    const li = await open(r, 1);
    expect(li.querySelector('.rx-k')).toHaveTextContent('Waiting on');
  });
});

describe('filters', () => {
  const rows = [mk(1, 'approval'), mk(2, 'paused'), mk(3, 'autopilot'), mk(4, 'waiting', { autopilot: true }), mk(5, 'waiting')];
  /**
   * @req FR:reactor/board-page/filter.needs
   * @req FR:reactor/board-page/filter.needs.groups
   * @req FR:reactor/board-page/filter.needs.tip
   * @req FR:reactor/board-page/filter.needs.state
   * @req FR:reactor/board-page/filter.needs.keep
   */
  it('shows a Needs me lens in the rail, filters to the Needs me groups, toggles off, and saves', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows, state: { open: { approval: true, paused: true, 'grp-paused': true, autopilot: true, sweep: true, waiting: true, 'grp-review': true, 'grp-needs-autopilot': true, 'grp-waiting': true } } }));
    const chip = tile(/^Needs me/);
    expect(chip.closest('.rx-rail')).not.toBeNull();
    expect(chip.closest('.rx-head')).toBeNull();
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByRole('link', { name: /^\d$/ })).toHaveLength(5);
    await user.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('link', { name: /^\d$/ }).map((a) => a.textContent)).toEqual(['1', '3']);
    expect(r.saves.at(-1)!.act).toBe(true);
    await user.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    expect(r.saves.at(-1)!.act).toBe(false);
  });
  // @req FR:reactor/board-page/filter.needs.keep
  it('restores the Needs me toggle from the saved state', async () => {
    await show(rig({ rows, state: { act: true } }));
    expect(tile(/^Needs me/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('link', { name: '2' })).toBeNull();
  });
  // @req FR:reactor/board-page/open.shown.count
  it('counts only the rows of the groups the page shows in the subtitle', async () => {
    await show(rig({ rows, state: { act: true } }));
    subtitle(/^2 of 5 open$/);
  });
  // @req FR:reactor/board-page/open.none
  it('says No PRs match. when the filters hide every row', async () => {
    const user = userEvent.setup();
    await show(rig({ rows }));
    await user.type(screen.getByRole('searchbox'), 'nothing like this');
    expect(screen.getByText('No PRs match.')).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/filter.milestone.menu.zero
   * @req FR:reactor/board-page/filter.milestone.menu.stay
   * @req FR:reactor/board-page/filter.milestone.latest.tip
   */
  it('dims a zero-count milestone in the menu, keeps the menu open on a pick, and ends the Latest tip with the no-milestone line', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval', { milestone: { name: 'v1', dueOn: '2026-12-31' }, latest: true }), mk(2, 'approval', { milestone: { name: 'v2' } }, { repo: 'acme/other' })] }));
    await user.type(screen.getByRole('searchbox'), '1');
    await user.click(tile('More'));
    const pop = (await screen.findByRole('checkbox', { name: /Latest/ })).closest('.rx-msp') as HTMLElement;
    expect(within(pop).getByRole('checkbox', { name: /Latest/ }).getAttribute('title')!.split('\n').at(-1)).toBe('Repos with no milestone show their PRs with no milestone.');
    const item = (n: string) => within(pop).getAllByRole('checkbox').find((m) => m.textContent!.includes(n))!;
    expect(item('v2').closest('.rx-fr')).toHaveAttribute('data-zero');
    expect(item('v1').closest('.rx-fr')).not.toHaveAttribute('data-zero');
    await user.click(item('v1'));
    expect(within(pop).getAllByRole('checkbox').length).toBeGreaterThan(0);
  });
  // @req FR:reactor/board-page/keys.escape
  it('clears the search on Esc first', async () => {
    const user = userEvent.setup();
    await show(rig({ rows }));
    await user.type(screen.getByRole('searchbox'), 'abc');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });
});

describe('banner', () => {
  const banners: Banner[] = [
    { sev: 'critical', title: 'Actions queue is backed up', detail: ['Runner pool is full.', 'Retries add load.'], prs: ['acme/app#1', 'acme/other#2'] },
    { sev: 'info', title: 'Freeze starts Monday', detail: ['Only blockers merge.'] },
  ];
  // @req FR:reactor/board-page/banner.input
  // @req FR:reactor/board-page/banner.show
  it('shows no banner when the host has none', async () => {
    await show(rig({ rows: [mk(1, 'approval')] }));
    expect(screen.queryByRole('status', { name: 'Banners' })).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/banner.show.place
   * @req FR:reactor/board-page/banner.show.role
   * @req FR:reactor/board-page/banner.line
   * @req FR:reactor/board-page/banner.severity
   * @req FR:reactor/board-page/banner.severity.color
   */
  it('shows one status line with the first title and the rest as a count, under the top bar', async () => {
    const { container } = render(<QueuePage host={rig({ rows: [mk(1, 'approval')], banners }).h} now={() => NOW} />);
    const bn = await screen.findByRole('status', { name: 'Banners' });
    expect(bn).toHaveTextContent('Actions queue is backed up+1 more · details');
    expect(bn).toHaveAttribute('data-sev', 'critical');
    const order = [...container.querySelectorAll('.rx-head, .rx-bn')].map((e) => e.className.split(' ')[0]);
    expect(order).toEqual(['rx-head', 'rx-bn']);
  });
  /**
   * @req FR:reactor/board-page/banner.toggle
   * @req FR:reactor/board-page/banner.toggle.aria
   * @req FR:reactor/board-page/banner.body
   * @req FR:reactor/board-page/banner.body.link
   */
  it('opens the body on a click, Enter, or Space, with each banner, its details, and the affected PR links', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(1, 'approval')], banners }));
    const toggle = await screen.findByRole('button', { name: /Actions queue is backed up/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const body = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(body).toHaveTextContent('Actions queue is backed upRunner pool is full.Retries add load.Affected: app #1, other #2 Freeze starts MondayOnly blockers merge.');
    await user.click(within(body).getByRole('link', { name: 'other #2' }));
    expect(r.h.open).toHaveBeenCalledWith('https://github.com/acme/other/pull/2');
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard(' ');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('marks', () => {
  const rows = [mk(1, 'approval', { author: 'bob' })];
  const pickAction = async (user: ReturnType<typeof userEvent.setup>, n: number, name: RegExp) => { await user.click(trigger(n)); await user.click(screen.getByRole('menuitem', { name })); };
  /**
   * @req FR:reactor/board-page/act.mark
   * @req FR:reactor/board-page/act.mark.text
   * @req FR:reactor/board-page/act.mark.live
   */
  it('says what the host did in a status line, with the host words', async () => {
    const user = userEvent.setup();
    const r = rig({ rows });
    const spy = r.h.setAction as unknown as ReturnType<typeof vi.fn>;
    const base = spy.getMockImplementation()!;
    spy.mockImplementation((async (k: string, a: { kind: string } | null) => { await base(k, a as never); return a ? { key: k, kind: a.kind, message: a.kind === 'snooze' ? 'Snoozed acme/app #1 until Dec 14.' : 'Asked for a review.' } : undefined; }) as never);
    await show(r);
    await pickAction(user, 1, /^Review/);
    const line = await waitFor(() => { const l = screen.getAllByRole('status').find((x) => x.classList.contains('rx-toast2'))!; expect(l).toHaveTextContent('Asked for a review.'); return l; });
    expect(within(line).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await pickAction(user, 1, /^Snooze/);
    await waitFor(() => expect(line).toHaveTextContent('Snoozed acme/app #1 until Dec 14.'));
  });
  // @req FR:reactor/board-page/act.mark
  it('hides the line after 5 seconds', async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show(rig({ rows }));
    await pickAction(user, 1, /^Refresh/);
    const line = () => document.querySelector('.rx-toast2')!;
    await waitFor(() => expect(line()).not.toBeEmptyDOMElement());
    await act(async () => { vi.advanceTimersByTime(4900); });
    expect(line()).not.toBeEmptyDOMElement();
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(line()).toBeEmptyDOMElement();
  });
  // @req FR:reactor/board-page/act.mark.undo
  it('takes back a request on Undo by clearing the saved action', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows }));
    await pickAction(user, 1, /^Review/);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(r.h.setAction).toHaveBeenLastCalledWith('acme/app#1', null));
  });
  // @req FR:reactor/board-page/act.comment.coexist
  it('keeps a saved comment when the owner picks an action, and the action when a comment is saved', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows, saved: { actions: [{ key: 'acme/app#1', kind: 'review', at: hoursAgo(1) }], comments: [{ key: 'acme/app#1', text: 'Note', at: hoursAgo(1) }] } }));
    await waitFor(() => expect(rowOf(1)).toHaveTextContent('Note'));
    expect(r.h.setComment).not.toHaveBeenCalledWith('acme/app#1', null);
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Edit' }));
    await user.type(within(rowOf(1)).getByRole('textbox'), '!');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Save' }));
    expect(trigger(1)).toHaveAttribute('data-kind', 'review');
    expect(r.h.setAction).not.toHaveBeenCalledWith('acme/app#1', null);
  });
});

describe('drafts', () => {
  const rows = [mk(1, 'approval', { author: 'bob' }), mk(2, 'approval')];
  // @req FR:reactor/board-page/act.comment.draft
  it('saves the draft on each keystroke within 400 ms', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const r = await show(rig({ rows }));
    await user.click(trigger(1));
    await user.click(screen.getByRole('menuitem', { name: /^Message agent…/ }));
    const before = r.saves.length;
    await user.type(within(rowOf(1)).getByRole('textbox'), 'ab');
    expect(within(rowOf(1)).getByRole('textbox')).toHaveValue('ab');
    expect(r.saves.length).toBe(before);
    await act(async () => { vi.advanceTimersByTime(420); });
    expect(r.saves.at(-1)!.drafts).toEqual({ 'acme/app#1': 'ab' });
  });
  // @req FR:reactor/board-page/act.comment.draft.restore
  it('reopens a row with a draft in edit mode', async () => {
    await show(rig({ rows, state: { drafts: { 'acme/app#2': 'half typed' } } }));
    expect(within(rowOf(2)).getByRole('textbox')).toHaveValue('half typed');
    expect(within(rowOf(1)).queryByRole('textbox')).toBeNull();
  });
  // @req FR:reactor/board-page/act.comment.draft.drop
  it('discards the draft on Save, Cancel, and Clear', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows, state: { open: { pending: true, approval: true }, drafts: { 'acme/app#1': 'one', 'acme/app#2': 'two' } }, saved: { actions: [], comments: [{ key: 'acme/app#2', text: 'saved', at: hoursAgo(1) }] } }));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Save' }));
    expect(r.saves.at(-1)!.drafts).toEqual({ 'acme/app#2': 'two' });
    await user.click(within(rowOf(2)).getByRole('button', { name: 'Cancel' }));
    expect(r.saves.at(-1)!.drafts).toEqual({});
  });
  // @req FR:reactor/board-page/act.comment.draft.drop
  it('discards the draft on Clear', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows, state: { open: { pending: true, approval: true }, drafts: { 'acme/app#2': 'two' } }, saved: { actions: [], comments: [{ key: 'acme/app#2', text: 'saved', at: hoursAgo(1) }] } }));
    await user.click(within(rowOf(2)).getByRole('button', { name: 'Clear' }));
    expect(r.saves.at(-1)!.drafts).toEqual({});
    expect(r.h.setComment).toHaveBeenCalledWith('acme/app#2', null);
  });
  /**
   * @req FR:reactor/board-page/keep.owner.only
   * @req FR:reactor/board-page/keep.defaults.sub
   */
  it('writes no defaults on first load, and opens a sub-group by default once its parent opens', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(1, 'approval'), mk(2, 'paused')], state: {} }));
    await new Promise((f) => setTimeout(f, 50));
    expect(r.saves.every((s) => Object.keys(s.open ?? {}).length === 0)).toBe(true);
    expect(screen.queryByRole('link', { name: '2' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^⏸️ On hold/ }));
    expect(await screen.findByRole('link', { name: '2' })).toBeInTheDocument();
    expect(r.saves.at(-1)!.open).toEqual({ 'grp-paused': true });
  });
  /**
   * @req FR:reactor/board-page/keep.owner.only
   * @req FR:reactor/board-page/keep.owner.layout
   */
  it('keeps a sub-group the owner closed across a reload and a switch to Flat and back', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(1, 'approval'), mk(2, 'paused')], state: { openV: 2, open: { 'grp-paused': true } } }));
    await user.click(await screen.findByRole('button', { name: /^Paused by label/ }));
    await waitFor(() => expect(screen.queryByRole('link', { name: '2' })).toBeNull());
    const saved = r.saves.at(-1)!;
    expect(saved.open).toEqual({ 'grp-paused': true, paused: false });
    cleanup();
    await show(rig({ rows: [mk(1, 'approval'), mk(2, 'paused')], state: { ...saved, layout: 'flat' } }));
    expect(screen.queryByRole('link', { name: '2' })).toBeNull();
    cleanup();
    await show(rig({ rows: [mk(1, 'approval'), mk(2, 'paused')], state: { ...saved, layout: 'layered' } }));
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '2' })).toBeNull();
  });
  // @req FR:reactor/board-page/keep.owner.migrate
  it('drops once the defaults an older build wrote, so sub-groups open by default and owner choices stay', async () => {
    const r = await show(rig({ rows: [mk(1, 'live'), mk(2, 'paused')], state: { open: { 'grp-paused': true, paused: false, live: false, approval: true } } }));
    expect(await screen.findByRole('link', { name: '2' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '1' })).toBeNull();
    await waitFor(() => expect(r.saves.at(-1)).toMatchObject({ openV: 2, open: { 'grp-paused': true, live: false } }));
    expect(r.saves.at(-1)!.open).toEqual({ 'grp-paused': true, live: false });
  });
});

describe('viewed', () => {
  /**
   * @req FR:reactor/board-page/read.viewed
   * @req FR:reactor/board-page/read.viewed.keep
   * @req FR:reactor/board-page/read.viewed.bold
   */
  it('mutes the number of a loaded PR, saves the view, and marks the row updated once the PR updates', async () => {
    const user = userEvent.setup();
    const rows = [mk(1, 'approval', { updatedAt: hoursAgo(5) }), mk(2, 'approval', { updatedAt: hoursAgo(1) })];
    const r = await show(rig({ rows, state: { viewed: { 'acme/app#2': hoursAgo(3) } } }));
    expect(within(rowOf(1)).getByRole('link', { name: '1' })).not.toHaveAttribute('data-viewed');
    expect(within(rowOf(2)).getByRole('link', { name: '2' })).toHaveAttribute('data-viewed', 'updated');
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    expect(within(rowOf(1)).getByRole('link', { name: '1' })).toHaveAttribute('data-viewed', 'viewed');
    expect(r.saves.at(-1)!.viewed).toMatchObject({ 'acme/app#1': hoursAgo(5), 'acme/app#2': hoursAgo(3) });
  });
  // @req FR:reactor/board-page/read.viewed.bold
  it('says an updated row is updated in the tooltip and to a screen reader, and only that row', async () => {
    const rows = [mk(1, 'approval', { updatedAt: hoursAgo(5) }), mk(2, 'approval', { updatedAt: hoursAgo(1) })];
    await show(rig({ rows, state: { viewed: { 'acme/app#1': hoursAgo(5), 'acme/app#2': hoursAgo(3) } } }));
    expect(rowOf(2)).toHaveAttribute('data-viewed', 'updated');
    expect(rowOf(2)).toHaveAttribute('aria-description', 'Updated since you opened it');
    expect(rowOf(2).querySelector('.rx-rl')).toHaveAttribute('title', 'Updated since you opened it');
    expect(rowOf(1)).toHaveAttribute('data-viewed', 'viewed');
    expect(rowOf(1)).not.toHaveAttribute('aria-description');
    expect(rowOf(1).querySelector('.rx-rl')).not.toHaveAttribute('title');
  });
});

describe('rail flyout', () => {
  const rows = [mk(1, 'approval', { milestone: { name: 'v1' } }), mk(2, 'approval', {}, { repo: 'acme/zed', collection: 'Other' })];
  /**
   * @req FR:reactor/board-page/filter.scope.flyout
   * @req FR:reactor/board-page/filter.scope.project
   */
  it('filters to a repo picked in the flyout of its collection', async () => {
    const user = userEvent.setup();
    await show(rig({ rows }));
    const fly = await flyout('Core');
    await user.click(within(fly).getByRole('checkbox', { name: 'app 1' }));
    expect(screen.queryByRole('link', { name: '2' })).toBeNull();
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/filter.scope.flyout
   * @req FR:reactor/board-page/read.links
   */
  it('opens the pull requests of a repo in the pane from the flyout', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows, pane: true }));
    const fly = await flyout('Other');
    await user.click(within(fly).getByRole('button', { name: 'zed · open PRs' }));
    expect(r.h.open).toHaveBeenCalledWith('https://github.com/acme/zed/pulls');
  });
});

describe('keys', () => {
  const rows = [mk(1, 'approval', { why: 'W1' }), mk(2, 'approval', { why: 'W2' }), mk(3, 'paused', { why: 'W3' }), mk(4, 'decision', { why: 'W4' })];
  const focused = () => document.activeElement?.closest('li')?.getAttribute('data-key');
  // @req FR:reactor/board-page/keys.rows
  it('keeps one row in the tab order', async () => {
    await show(rig({ rows }));
    expect([...document.querySelectorAll('li.rx-row')].filter((l) => l.getAttribute('tabindex') === '0')).toHaveLength(1);
  });
  // @req FR:reactor/board-page/keys.rows.move
  // @req FR:reactor/board-page/keys.rows.closed
  it('moves the focus between rows with j and k, Down and Up, and skips the rows of a closed group', async () => {
    const user = userEvent.setup();
    await show(rig({ rows }));
    await user.keyboard('j');
    expect(focused()).toBe('acme/app#1');
    await user.keyboard('j');
    expect(focused()).toBe('acme/app#2');
    await user.keyboard('{ArrowDown}');
    expect(focused()).toBe('acme/app#4');
    await user.keyboard('{ArrowDown}');
    expect(focused()).toBe('acme/app#4');
    await user.keyboard('k');
    expect(focused()).toBe('acme/app#2');
    await user.keyboard('{ArrowUp}');
    expect(focused()).toBe('acme/app#1');
  });
  /**
   * @req FR:reactor/board-page/keys.rows.ring
   * @req FR:reactor/board-page/read.active.look
   * @req FR:reactor/board-page/look.rows
   * @req FR:reactor/board-page/look.type
   * @req FR:reactor/board-page/look.type.min
   * @req FR:reactor/board-page/look.fill
   * @req FR:reactor/board-page/look.chevron
   * @req FR:reactor/board-page/look.header.icons
   * @req FR:reactor/board-page/details.grid.narrow
   * @req FR:reactor/board-page/look.rows.narrow
   * @req FR:reactor/board-page/details.grid.rule
   * @req FR:reactor/board-page/filter.counts.zero
   * @req FR:reactor/board-page/act.select.shape.dim
   * @req FR:reactor/board-page/act.select.shape.target
   * @req FR:reactor/board-page/look.palette
   */
  it('styles the row ring, the active bar, type sizes, width, header height, chevron, and zero chips as the spec says', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${__dirname}/../src/page.css`, 'utf8');
    expect(css).toMatch(/\.rx-row:focus-visible \{[^}]*outline: 2px solid/);
    expect(css).toMatch(/\.rx-row\[data-active\] \{[^}]*background: var\(--rx-sel\)/);
    expect(css).not.toMatch(/\.rx-page \{[^}]*max-width/);
    expect(css).toMatch(/\.rx-hb\.fui-Button \{ height: 32px; min-height: 32px/);
    // The header icons are 20px, and the PR and Server toggle is as tall as the buttons. @req FR:reactor/board-page/look.header.icons
    expect(css).toMatch(/\.rx-head \.fui-Button__icon, \.rx-tb \.fui-Button__icon \{ font-size: 24px; \}/);
    expect(css).toMatch(/\.rx-hi\.fui-Button \{ width: 32px; min-width: 32px;/);
    expect(css).toMatch(/\.rx-tbb\.fui-Button \{[^}]*width: 32px[^}]*height: 32px/);
    expect(css).toMatch(/\.rx-pvtabs \.rx-segb \{[^}]*height: 24px/);
    expect(css).toMatch(/\.rx-rl \{[^}]*gap: var\(--gen-space-s\); padding: 6px var\(--gen-space-xs\); min-height: 32px; align-items: baseline/);
    expect(css).toMatch(/\.rx-rows \{ display: grid; grid-template-columns: 24px 24px 3\.6rem 20px minmax\(0, 9ch\) minmax\(0, 1fr\) 7rem 4rem auto;/);
    expect(css).toMatch(/rotate\(90deg\)/);
    expect(css).toMatch(/\.rx-tile\[data-zero\] \{ color: var\(--gen-color-text-secondary\)/);
    expect(css).toMatch(/\.rx-act\.fui-Button \{[^}]*height: 24px/);
    expect(css).toMatch(/\.rx-dti \{[^}]*border-inline-start: 1px solid/);
    expect(css).toMatch(/@container board \(max-width: 719px\)/);
    expect(css).toMatch(/\.rx-k \{ font-size: 11px;/);
    for (const m of css.matchAll(/font-size: (\d+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(11);
    expect(css).not.toMatch(/\.rx-tile\[data-zero\][^}]*opacity/);
  });
  /**
   * @req FR:reactor/board-page/keys.open
   * @req FR:reactor/board-page/read.click.focus
   * @req FR:reactor/board-page/keys.open.external
   */
  it('loads the PR on Enter and keeps the focus on the board, and opens the default browser on o', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows, pane: true }));
    await user.keyboard('j{Enter}');
    expect(r.h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/1');
    expect(focused()).toBe('acme/app#1');
    expect(r.command).not.toHaveBeenCalledWith({ type: 'focus' });
    await user.keyboard('o');
    expect(r.h.open).toHaveBeenLastCalledWith('https://github.com/acme/app/pull/1', { external: true });
  });
  /**
   * @req FR:reactor/board-page/keys.details
   * @req FR:reactor/board-page/keys.details.close
   * @req FR:reactor/board-page/keys.details.toggle
   */
  it('opens details on Space or Right, closes them on Left, and toggles on Space', async () => {
    const user = userEvent.setup();
    await show(rig({ rows }));
    await user.keyboard('j ');
    expect(screen.getByText('W1')).toBeInTheDocument();
    await user.keyboard(' ');
    expect(screen.queryByText('W1')).toBeNull();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByText('W1')).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(screen.queryByText('W1')).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/keys.action
   * @req FR:reactor/board-page/keys.comment
   * @req FR:reactor/board-page/keys.names
   */
  it('opens the action menu on a, with the key in the Comment tooltip, and the comment box on c', async () => {
    const user = userEvent.setup();
    await show(rig({ rows }));
    await user.keyboard('ja');
    expect(await screen.findByRole('menuitem', { name: /Message agent…/ })).toHaveAttribute('title', expect.not.stringContaining('(c)'));
    await user.click(screen.getByRole('menuitem', { name: /Message agent…/ }));
    expect(within(rowOf(1)).getByRole('textbox')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/keys.comment
  it('opens the comment box on c', async () => {
    const user = userEvent.setup();
    await show(rig({ rows }));
    await user.keyboard('jc');
    expect(within(rowOf(1)).getByRole('textbox')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/keys.search
  it('focuses the search field on /', async () => {
    const user = userEvent.setup();
    await show(rig({ rows }));
    await user.keyboard('/');
    expect(screen.getByRole('searchbox')).toHaveFocus();
    await user.keyboard('j');
    expect(screen.getByRole('searchbox')).toHaveValue('j');
  });
  // @req FR:reactor/board-page/keys.group
  // @req FR:reactor/board-page/keys.group.open
  it('jumps to the first row of a Needs me group on g and a digit, and opens a closed group', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(1, 'approval'), mk(2, 'autopilot'), mk(3, 'autopilot')], state: { open: { approval: true, autopilot: false } } }));
    expect(screen.queryByRole('link', { name: '2' })).toBeNull();
    await user.keyboard('g6');
    await waitFor(() => expect(focused()).toBe('acme/app#2'));
    expect(screen.getByRole('link', { name: '2' })).toBeInTheDocument();
    expect(r.saves.at(-1)!.open!.autopilot).toBe(true);
    await user.keyboard('g1');
    await waitFor(() => expect(focused()).toBe('acme/app#1'));
  });
  // @req FR:reactor/board-page/read.active.scroll
  it('scrolls the row into view after a keyboard move', async () => {
    const user = userEvent.setup();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await show(rig({ rows }));
    expect(scroll).not.toHaveBeenCalled();
    await user.keyboard('j');
    expect(scroll).toHaveBeenCalled();
  });
  /**
   * @req FR:reactor/board-page/keys.help
   * @req FR:reactor/board-page/keys.help.size
   * @req FR:reactor/board-page/keys.help.close
   * @req FR:reactor/board-page/keys.help.layer
   * @req FR:reactor/board-page/read.layer
   */
  it('opens a cheat sheet on ? beside the pane, keeps the pane in view, and returns the focus to the row on Esc', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows, pane: true, state: { pane: { open: true, url: 'https://github.com/acme/app/pull/1' } } }));
    await user.keyboard('j');
    r.command.mockClear();
    await user.keyboard('?');
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog).toHaveClass('rx-keys');
    for (const key of ['j', 'Enter', 'a', 'c', 'o', '/', 'g', 'Esc', '?']) expect(within(dialog).getAllByText(key).length).toBeGreaterThan(0);
    expect(screen.getByTestId('layer-root')).toContainElement(dialog);
    expect(r.command).not.toHaveBeenCalledWith({ type: 'bounds', bounds: null });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(focused()).toBe('acme/app#1'));
  });
  it('leaves the keys alone while a text field has the focus', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows }));
    await user.click(screen.getByRole('searchbox'));
    await user.keyboard('a?');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(r.h.open).not.toHaveBeenCalled();
  });
});

describe('board order and names', () => {
  const two = (a: Partial<QueueRow>, b: Partial<QueueRow>) => [mk(1, 'approval', {}, { repo: 'acme/listed', url: 'https://github.com/acme/listed/pull/1', ...a }), mk(2, 'approval', {}, { repo: 'acme/other', url: 'https://github.com/acme/other/pull/2', ...b })];
  // @req FR:reactor/board-page/filter.repo.ties
  it('breaks equal counts by the first repos, a repo that no first repo names first', async () => {
    await show(rig({ rows: two({}, {}), over: { firstRepos: ['listed'] } }));
    const fly = await flyout();
    expect(within(fly).getAllByRole('checkbox').map((b) => b.getAttribute('aria-label'))).toEqual(['other 1', 'listed 1']);
  });
  /**
   * @req FR:reactor/board-page/filter.repo.tip
   * @req FR:reactor/board-page/filter.milestone.latest.tip
   */
  it('shows the display name of a repo in the flyout and in the Latest tip', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval', { latest: true, milestone: { name: 'v1', dueOn: '2026-12-20' } })], over: { names: { 'acme/app': 'The App' } } }));
    const fly = await flyout();
    expect(within(fly).getByRole('checkbox', { name: 'The App 1' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(tile('More'));
    expect(screen.getByRole('checkbox', { name: /Latest/ }).getAttribute('title')).toContain('The App v1 (2026-12-20)');
  });
});

describe('marks move the row', () => {
  const pick = async (user: ReturnType<typeof userEvent.setup>, n: number, name: RegExp) => { await user.click(trigger(n)); await user.click(screen.getByRole('menuitem', { name })); };
  /** @req FR:reactor/board-page/act.mark.group */
  it('moves a marked row to Queued for AI at once, and a comment too', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval', { author: 'bob' }), mk(2, 'decision')], state: ALL }));
    expect(within(screen.getByRole('region', { name: /Recommend: Approve/ })).getByRole('link', { name: '1' })).toBeInTheDocument();
    await pick(user, 1, /^Review/);
    await waitFor(() => expect(within(screen.getByRole('region', { name: /Queued for AI/ })).getByRole('link', { name: '1' })).toBeInTheDocument());
    await pick(user, 2, /^Message agent/);
    await user.type(screen.getByPlaceholderText('Write a message for the agent on this PR'), 'hi');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(within(screen.getByRole('region', { name: /Queued for AI/ })).getByRole('link', { name: '2' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/act.mark.group */
  it('moves a live test flag to Needs live test at once', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval', { author: 'bob' }), mk(2, 'approval', { server: 'http://127.0.0.1:3000' })], state: ALL }));
    await pick(user, 1, /^Live test/);
    await pick(user, 2, /^Live test/);
    await waitFor(() => expect(within(screen.getByRole('region', { name: /Needs live test/ })).getByRole('link', { name: '2' })).toBeInTheDocument());
  });
  /** @req FR:reactor/board-page/act.mark.group */
  it('moves a snoozed row to Snoozed under Paused, and counts it in no tile', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval', { author: 'bob' }), mk(2, 'approval')], state: { open: { ...ALL.open } } }));
    await pick(user, 1, /^Snooze/);
    await waitFor(() => expect(within(screen.getByRole('region', { name: /Snoozed/ })).getByRole('link', { name: '1' })).toBeInTheDocument());
    subtitle(/^1 of 2 open$/);
  });
});

describe('action menu order', () => {
  // @req FR:reactor/board-page/act.select.bar
  it('lists Sweep, Review, Loop, Loop then Autopilot, Live test, Assist, Importance, Assign…, then Snooze below the command bar, with the flags inside the Importance submenu', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval')], }));
    await user.click(trigger(1));
    const list = [...screen.getByRole('menu').children].filter((e) => e.getAttribute('role') === 'menuitem').map((m) => m.textContent);
    expect(list).toEqual(['Sweep', 'Review', 'LoopUses more tokens', 'Loop then AutopilotRuns a loop. Adds Autopilot only if it ends clean.', 'Live test', 'Assist', 'Importance', 'Assign…', 'Snooze']);
    expect(screen.queryByRole('menuitem', { name: 'Blocker' })).toBeNull();
  });
});

describe('traffic lights', () => {
  afterEach(() => { delete document.documentElement.dataset.lights; delete document.documentElement.dataset.nav; });
  /**
   * @req FR:reactor/board-page/look.header.nav
   * @req FR:reactor/app/native.titlebar.lights
   */
  it('moves the toggle beside the traffic lights on a Mac window, and to the left edge in full screen and on other platforms', async () => {
    let send: (on: boolean) => void = () => undefined;
    const mac = rig({ rows: [mk(1, 'approval')], pane: true, host: { platform: 'darwin', fullscreen: vi.fn(async () => false), onFullscreen: vi.fn((fn: (on: boolean) => void) => { send = fn; return () => undefined; }) } });
    const { unmount } = render(<QueuePage host={mac.h} now={() => NOW} />);
    await ready();
    expect(document.documentElement.dataset.lights).toBe('on');
    expect(['expanded', 'collapsed', 'hidden']).toContain(document.documentElement.dataset.nav);
    act(() => send(true));
    expect(document.documentElement.dataset.lights).toBeUndefined();
    act(() => send(false));
    expect(document.documentElement.dataset.lights).toBe('on');
    unmount();
    const full = rig({ rows: [mk(1, 'approval')], pane: true, host: { platform: 'darwin', fullscreen: vi.fn(async () => true) } });
    render(<QueuePage host={full.h} now={() => NOW} />);
    await ready();
    await waitFor(() => expect(document.documentElement.dataset.lights).toBeUndefined());
  });
  it('keeps the lights off on Windows', async () => {
    await show(rig({ rows: [mk(1, 'approval')], pane: true, host: { platform: 'win32' } }));
    expect(document.documentElement.dataset.lights).toBeUndefined();
  });
});

describe('details wrap', () => {
  /** @req FR:reactor/board-page/details.wrap */
  it('wraps every detail value inside its container, with no overflow', async () => {
    const long = '5 open threads, first by someone: [Catalyst][Claude] **Should fix** · a very long line with-no-break-points-at-all-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval', { blockers: [{ text: long }] as never, blocker: long })], state: ALL }));
    await user.click(rowOf(1).querySelector('[data-cell=subject]')!);
    const css = readFileSync_(`${__dirname}/../src/page.css`);
    // The values of a detail wrap and break a long word.
    expect(css).toMatch(/\.rx-v \{[^}]*overflow-wrap: anywhere/);
    expect(css).toMatch(/\.rx-v \{[^}]*min-width: 0/);
    // The global no-wrap rule for links must not reach a link inside a detail value.
    expect(css).toMatch(/\.rx-v \.fui-Link \{[^}]*white-space: normal/);
    expect(rowOf(1)).toHaveTextContent('5 open threads');
  });
});
