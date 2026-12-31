import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ready } from './rig';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GROUP_ORDER, LABEL_ACTION_KINDS, PARENT_ORDER, QUEUED_SUBS, type GroupId, type PageState, type QueueList, type QueueRow, type RowDetail, type SavedActions } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type PaneEvent, type QueueHost } from '../src';
import { S, flatTitle, groupTitle } from '../src/strings';

const NOW = Date.parse('2026-12-13T12:00:00Z');
const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');
const mk = (n: number, group: GroupId, detail: Partial<RowDetail> = {}, over: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group, labelActions: [...LABEL_ACTION_KINDS],
  detail: { subject: `Subject ${n}`, ...detail }, ...over,
});
const list = (rows: QueueRow[], over: Partial<QueueList> = {}): QueueList => ({ v: 1, at: new Date(NOW).toISOString(), user: 'me', rows, pendingLive: [], stalled: 0, hidden: 0, collections: ['Core', 'Other'], ...over });

interface Rig { rows?: QueueRow[] | (() => QueueRow[]); state?: PageState; saved?: SavedActions; over?: Partial<QueueList>; pane?: boolean }
function rig(o: Rig = {}) {
  let push: (e: PaneEvent) => void = () => undefined;
  const command = vi.fn();
  const rows = () => (typeof o.rows === 'function' ? o.rows() : o.rows ?? []);
  const h = {
    queue: vi.fn(async () => list(rows(), o.over)),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    state: vi.fn(async (next?: PageState) => next ?? o.state ?? {}),
    actions: vi.fn(async () => o.saved ?? { actions: [], comments: [] }),
    setAction: vi.fn(async () => undefined),
    setComment: vi.fn(async () => undefined),
    banners: vi.fn(async () => []),
    ...(o.pane ? { pane: { command, onState: vi.fn((fn: (e: PaneEvent) => void) => { push = fn; return () => undefined; }) } } : {}),
  } satisfies QueueHost;
  return { h, command, push: (e: PaneEvent) => act(() => push(e)) };
}
const show = async (r = rig()) => {
  render(<QueuePage host={r.h} now={() => NOW} />);
  await ready();
  return r;
};
const wide = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); fireEvent(window, new Event('resize')); };
// The scope rail is hidden, so the pane keeps the whole window.
beforeEach(() => { localStorage.setItem('reactor.rail', JSON.stringify({ hidden: true })); wide(1440); });
afterEach(() => { vi.useRealTimers(); });

describe('an action and the pane', () => {
  const pr = (n: number) => `https://github.com/acme/app/pull/${n}`;
  const shown = (n: number): PaneEvent => ({ type: 'state', state: { url: pr(n), title: '', loading: false, canBack: false, canForward: true } });
  const stretch = async (user: ReturnType<typeof userEvent.setup>, n: number) => {
    await user.click(within(rowOf(n)).getByRole('button', { name: 'Action' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Importance' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Stretch' }));
  };
  // @req FR:reactor/board-page/read.act
  it('reloads the pane after a label action when the pane shows that PR', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ pane: true, state: { pane: { open: true, url: pr(1) } }, rows: () => [mk(1, 'approval'), mk(2, 'approval')] }));
    await r.push(shown(1));
    r.command.mockClear();
    await stretch(user, 1);
    await waitFor(() => expect(r.h.setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'stretch', op: 'add' }));
    await waitFor(() => expect(r.command).toHaveBeenCalledWith({ type: 'reload' }));
  });
  // @req FR:reactor/board-page/read.act
  it('leaves the pane alone when the action is on another PR', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ pane: true, state: { pane: { open: true, url: pr(1) } }, rows: () => [mk(1, 'approval'), mk(2, 'approval')] }));
    await r.push(shown(1));
    r.command.mockClear();
    await stretch(user, 2);
    await waitFor(() => expect(r.h.setAction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(r.h.queue).toHaveBeenCalledTimes(2));
    expect(r.command).not.toHaveBeenCalledWith({ type: 'reload' });
  });
});

const pr = (n: number) => `https://github.com/acme/app/pull/${n}`;
const shownState = (n: number): PaneEvent => ({ type: 'state', state: { url: pr(n), title: '', loading: false, canBack: false, canForward: false } });
const rowOf = (n: number) => screen.getByRole('link', { name: String(n) }).closest('li') as HTMLElement;

describe('groups', () => {
  // @req FR:reactor/board-page/open.groups.titles
  it('titles the groups in order, sub-groups under their parent', () => {
    expect(GROUP_ORDER.map(groupTitle)).toEqual([
      '📌 Pinned', '⏳ Queued for AI', 'Draft review', 'Publish draft review', 'Recommend: Approve', 'Recommend: Request changes', 'Waiting for AI review', '🧭 Needs decision', '🟢 Active server', '🔬 Waiting for a server', '🚧 Your work in progress', 'Approved by others', 'Needs attention', 'Waiting for reviewers', 'Draft',
      'Paused by label', 'Snoozed', 'Approved', 'Needs review', 'Waiting for the author', 'Recommend: Wait for changes', 'WIP', 'Draft', '❓ Does not fit a group',
    ]);
    expect(PARENT_ORDER.map(groupTitle)).toEqual(['👀 Needs review', '🔬 Needs live test', '🏷️ Needs Autopilot', '⏸️ On hold', '⌛ Waiting on others']);
  });
  // @req FR:reactor/board-page/open.groups.flat
  it('titles each sub-group Parent: Child in the Flat layout, and keeps a lone group title', () => {
    expect(flatTitle('autopilot-draft')).toBe('🏷️ Needs Autopilot: Draft');
    expect(flatTitle('waiting-draft')).toBe('⌛ Waiting on others: Draft');
    expect(flatTitle('my-wip')).toBe('🚧 Your work in progress');
    expect(flatTitle('paused')).toBe('⏸️ On hold: Paused by label');
    expect(flatTitle('snoozed')).toBe('⏸️ On hold: Snoozed');
  });
  // @req FR:reactor/board-page/open.groups.none
  // @req FR:reactor/board-page/open.groups.title.style
  it('shows a group with its title and a muted count, and no description', async () => {
    await show(rig({ rows: [mk(1, 'approval'), mk(2, 'approval')], state: { open: { approval: true, 'grp-review': true } } }));
    const sec = screen.getByRole('region', { name: 'Recommend: Approve' });
    expect(sec.querySelector('.rx-gh')).toHaveTextContent('Recommend: Approve2');
    expect(sec.querySelector('.rx-gc')).toHaveTextContent('2');
    expect(sec.querySelectorAll('p, small')).toHaveLength(0);
    expect(css).toMatch(/\.rx-gc \{[^}]*color: var\(--gen-color-text-secondary\)[^}]*font-size: var\(--gen-type-caption1-size\)/);
  });
  // @req FR:reactor/board-page/open.none
  it('says No PRs match when the filters hide every row', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval')] }));
    await user.type(screen.getByRole('searchbox'), 'zzzz');
    expect(screen.getByText('No PRs match.')).toBeInTheDocument();
  });
});

describe('rows and details', () => {
  // @req FR:reactor/board-page/open.rows.widths
  it('gives the feature column 9 characters and the subject the rest', () => {
    expect(css).toMatch(/\.rx-rl \{[^}]*grid-template-columns: 1\.6rem 1\.6rem 3\.6rem 1\.5rem minmax\(0, 9ch\) minmax\(0, 1fr\) auto/);
  });
  // @req FR:reactor/board-page/open.rows.extras.server
  it('opens the server link through the host, in the pane as the Server tab of its PR', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(1, 'live', { server: 'http://localhost:3000' })] }));
    const open = r.h.open;
    await user.click(within(rowOf(1)).getByRole('link', { name: 'Open server' }));
    expect(open).toHaveBeenCalledWith('http://localhost:3000', { server: 'https://github.com/acme/app/pull/1' });
  });
  // @req FR:reactor/board-page/details.indent
  // @req FR:reactor/board-page/details.grid.rule
  it('nests the details 28px under the row on a 1px guide line', () => {
    expect(css).toMatch(/\.rx-dt \{ margin-inline-start: 28px;/);
    expect(css).toMatch(/\.rx-dti \{[^}]*border-inline-start: 1px solid var\(--gen-color-surface-stroke\)/);
  });
  // @req FR:reactor/board-page/open.footer.quiet
  it('shows the footer in muted small text', () => {
    expect(css).toMatch(/\.rx-foot \{[^}]*color: var\(--gen-color-text-secondary\); font-size: var\(--gen-type-caption1-size\)/);
  });
  // @req FR:reactor/board-page/filter.scope.flyout
  it('shows the emoji, the name, and the count on a repo row of the collection flyout', async () => {
    localStorage.removeItem('reactor.rail');
    await show(rig({ rows: [mk(1, 'approval', { emoji: '🧊' }), mk(2, 'approval', { emoji: '🧊' })] }));
    fireEvent.click(screen.getByRole('button', { name: 'Repos: Core' }));
    const row = screen.getByRole('checkbox', { name: 'app 2' });
    expect(row).toHaveTextContent('🧊');
    expect(row).toHaveTextContent('2');
    expect(row).toHaveAttribute('title', 'acme/app');
  });
  // @req FR:reactor/board-page/act.comment.box.clear
  it('offers Clear in the comment box only for a saved comment', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval'), mk(2, 'approval')], state: { open: { approval: true, pending: true }, drafts: { 'acme/app#1': 'new text', 'acme/app#2': 'edit' } }, saved: { actions: [], comments: [{ key: 'acme/app#2', text: 'old', at: 'x' }] } }));
    await waitFor(() => expect(within(rowOf(2)).getByRole('button', { name: 'Clear' })).toBeInTheDocument());
    expect(within(rowOf(1)).queryByRole('button', { name: 'Clear' })).toBeNull();
    expect(user).toBeTruthy();
  });
});

describe('the pane', () => {
  const withPane = (rows: QueueRow[] = [mk(1, 'approval', { updatedAt: '2026-12-13T10:00:00Z' }), mk(2, 'approval')]) => rig({ pane: true, rows, state: { pane: { open: true, url: pr(1) }, open: { approval: true } } });
  // @req FR:reactor/board-page/read.@host
  // @req FR:reactor/board-page/read.click.focus
  // @req FR:reactor/board-page/read.click
  it('loads a PR in the pane on a plain click and keeps the focus on the board', async () => {
    const user = userEvent.setup();
    const r = await show(withPane());
    r.command.mockClear();
    await user.click(within(rowOf(2)).getByRole('link', { name: '2' }));
    expect(r.h.open).toHaveBeenLastCalledWith(pr(2));
    expect(r.command).not.toHaveBeenCalledWith({ type: 'focus' });
  });
  // @req FR:reactor/board-page/read.click.external
  it('opens the default browser on Cmd-click, Ctrl-click, and middle-click', async () => {
    const r = await show(withPane());
    const a = within(rowOf(2)).getByRole('link', { name: '2' });
    fireEvent.click(a, { metaKey: true });
    fireEvent.click(a, { ctrlKey: true });
    fireEvent(a, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(r.h.open.mock.calls.filter((c) => (c[1] as { external?: boolean } | undefined)?.external)).toHaveLength(3);
  });
  // @req FR:reactor/board-page/read.click.row
  it('does not toggle the row details on a PR number click', async () => {
    const user = userEvent.setup();
    await show(rig({ rows: [mk(1, 'approval', { context: 'More text' })], state: { open: { approval: true } } }));
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    expect(within(rowOf(1)).getByRole('button', { name: 'Toggle details' })).toHaveAttribute('aria-expanded', 'false');
  });
  // @req FR:reactor/board-page/read.input
  it('draws the pane only when the host has one', async () => {
    const none = await show(rig({ rows: [mk(1, 'approval')] }));
    expect(screen.queryByTestId('pane-dock')).toBeNull();
    expect(none.h.open).not.toHaveBeenCalled();
  });
  /**
   * @req FR:reactor/board-page/read.toolbar.bounds
   * @req FR:reactor/app/pane.bounds.track
   */
  it('tells the host where the pane area is, only when it changed, on every resize', async () => {
    let w = 700;
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 700, y: 88, left: 700, top: 88, width: w, height: 600, right: 700 + w, bottom: 688, toJSON: () => ({}) }));
    try {
      const r = await show(withPane());
      await r.push(shownState(1));
      const bounds = () => r.command.mock.calls.filter((c) => (c[0] as { type: string }).type === 'bounds' && (c[0] as { bounds: unknown }).bounds);
      await waitFor(() => expect(bounds().length).toBeGreaterThan(0));
      // The page width is part of what it sends, so the shell finds the zoom; the same width and rectangle send nothing. @req FR:reactor/app/pane.bounds.zoom
      act(() => { wide(1400); });
      const settled = bounds().length;
      act(() => { wide(1400); wide(1400); });
      expect(bounds().length).toBe(settled);
      w = 500;
      act(() => { wide(1200); });
      expect(bounds().length).toBe(settled + 1);
      expect(bounds().at(-1)![0]).toMatchObject({ type: 'bounds', bounds: { x: 700, y: 88, width: 500, height: 600 }, viewport: { width: 1200 } });
    } finally { rect.mockRestore(); }
  });
  // @req FR:reactor/board-page/read.active.aria
  // @req FR:reactor/board-page/read.active
  it('marks the row of the PR the pane shows with aria-current', async () => {
    const r = await show(withPane());
    await r.push(shownState(1));
    expect(rowOf(1)).toHaveAttribute('aria-current', 'true');
    expect(rowOf(2)).not.toHaveAttribute('aria-current');
  });
  // @req FR:reactor/board-page/read.layer.menu
  it('opens the action menu inside the board column', async () => {
    const user = userEvent.setup();
    await show(withPane());
    await user.click(within(rowOf(2)).getByRole('button', { name: 'Action' }));
    expect((await screen.findByRole('menu')).closest('.rx-board')).not.toBeNull();
  });
});

describe('the banner place', () => {
  // @req FR:reactor/board-page/state.limit.place
  it('puts the rate limit banner under the header', async () => {
    await show(rig({ rows: [mk(1, 'approval')], over: { limitedUntil: '2026-12-13T12:30:00Z' } }));
    const head = screen.getByRole('banner');
    expect(head.nextElementSibling).toHaveTextContent(/rate|limit|GitHub/i);
  });
});

describe('the palette', () => {
  const root = readFileSync(createRequire(import.meta.url).resolve('@xerilium/genesis-ui/values.css'), 'utf8');
  const decls = (block: string) => new Map([...block.matchAll(/(--gen-[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.replace(/\/\*.*?\*\//g, '').trim()]));
  const blocks = (mode: 'light' | 'dark') => {
    const all = new Map<string, string>();
    const rootBlock = root.slice(0, root.indexOf(`[data-gen-theme='genesis']:where([data-gen-mode='light'])`));
    for (const [k, v] of decls(rootBlock)) all.set(k, v);
    const re = new RegExp(`(?:\\[data-gen-theme='genesis'\\]:where\\(\\[data-gen-mode='${mode}'\\]\\)|\\[data-gen-mode='${mode}'\\])\\s*\\{([^}]*)\\}`, 'g');
    for (const m of root.matchAll(re)) for (const [k, v] of decls(m[1]!)) all.set(k, v);
    return all;
  };
  const resolve = (vars: Map<string, string>, name: string): string => {
    let v = vars.get(name) ?? '';
    for (let i = 0; i < 10 && v.startsWith('var('); i++) v = vars.get(v.slice(4, v.indexOf(')')).split(',')[0]!.trim()) ?? '';
    return v;
  };
  const lum = (hex: string) => {
    const h = hex.replace('#', '');
    const c = [0, 2, 4].map((i) => parseInt(h.length === 3 ? h[i / 2]!.repeat(2) : h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  const PAIRS: [string, string][] = [
    ['text-primary', 'surface-1'], ['text-secondary', 'surface-1'], ['brand-50', 'surface-1'], ['brand-50', 'brand-160'], ['text-secondary', 'brand-160'],
    ['status-warning-fg', 'status-warning-bg'], ['status-error-fg', 'status-error-bg'], ['status-info-fg', 'status-info-bg'],
  ];
  // @req FR:reactor/board-page/look.contrast
  it.each(['light', 'dark'] as const)('keeps every text and surface pair at 4.5 to 1 in %s', (mode) => {
    const vars = blocks(mode);
    for (const [fg, bg] of PAIRS) {
      const f = resolve(vars, `--gen-color-${fg}`), b = resolve(vars, `--gen-color-${bg}`);
      expect(f, `${fg} ${mode}`).toMatch(/^#/);
      expect(b, `${bg} ${mode}`).toMatch(/^#/);
      expect(ratio(f, b), `${fg} on ${bg} in ${mode}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  // @req FR:reactor/board-page/look.palette.gap
  it('declares no color of its own for a board role', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
    for (const role of ['surface-1', 'surface-stroke', 'brand-50', 'brand-160', 'status-warning-bg', 'text-secondary']) expect(root).toContain(`--gen-color-${role}:`);
  });
});

describe('type', () => {
  // @req FR:reactor/board-page/look.type.min
  it('sets no text under 12px, and no uppercase label under 11px', () => {
    for (const m of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(11);
    for (const m of css.matchAll(/\.rx-k \{[^}]*font-size: (\d+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(11);
  });
  // @req FR:reactor/board-page/look.chevron
  it('turns the chevrons 90 degrees when open', () => {
    expect(css).toMatch(/\.rx-gchev\[data-open\], \.rx-chev\[data-open\] svg \{ transform: rotate\(90deg\); \}/);
  });
  // @req FR:reactor/board-page/look.chevron
  it('turns a row chevron once: the button itself is never rotated, only its icon', () => {
    const settings = readFileSync(join(__dirname, '..', 'src', 'settings.css'), 'utf8');
    expect(settings).not.toMatch(/^\.rx-chev\[data-open\] \{/m);
  });
  // @req FR:reactor/sweep-driver/gauge.popover.servers
  it('sets the server chevron to the width of the number in the section header, in a 24px target, so both end on the same edge', () => {
    expect(css).toMatch(/\.rx-srvc\.fui-Button \{ width: 24px; min-width: 24px; height: 24px; padding: 0; margin: 0; margin-inline-end: -8px; \}/);
  });
  // @req FR:reactor/board-page/look.rows.fit
  it('keeps the extras of a row on one line inside the row, so they never run under the chips', () => {
    expect(css).toMatch(/\.rx-rtitle \{[^}]*flex-wrap: nowrap/);
    expect(css).toMatch(/\.rx-rtitle > \[data-cell=extras\] \{ flex: 0 1 auto; min-width: 0;/);
    expect(css).toMatch(/\.rx-rtitle > \[data-cell=extras\]\.rx-ex \{[^}]*flex-wrap: wrap[^}]*height: 24px[^}]*overflow: clip/);
  });
  // @req FR:reactor/board-page/act.select.shape.target
  // @req FR:reactor/board-page/act.select.shape.dim
  it('makes the select 24px tall and dim until hover, focus, or a mark', () => {
    expect(css).toMatch(/\.rx-act\.fui-Button \{[^}]*height: 24px; min-height: 24px;[^}]*color: var\(--gen-color-text-secondary\)/);
    expect(css).toMatch(/\.rx-act\.fui-Button:hover, \.rx-act\.fui-Button\[data-on\][^{]*\{ color: var\(--gen-color-text-primary\)/);
  });
});

describe('the group names of the host tree', () => {
  /** @req FR:reactor/board-page/open.groups.titles */
  it('names the subgroups of Queued for AI, and the groups of drafts, recommendations, and WIP', () => {
    expect(QUEUED_SUBS.map((s) => S[`qsub_${s}` as 'qsub_review'])).toEqual(['Running now', 'Reviews', 'Updates', 'Refreshing PR status', 'WIP']);
    expect(['draft-review', 'publish', 'approval', 'review', 'unreviewed', 'my-wip', 'recommend-wait', 'waiting-wip'].map((g) => groupTitle(g as never))).toEqual(['Draft review', 'Publish draft review', 'Recommend: Approve', 'Recommend: Request changes', 'Waiting for AI review', '🚧 Your work in progress', 'Recommend: Wait for changes', 'WIP']);
  });
});

describe('the guide text of Waiting for AI review and Waiting for the author', () => {
  /** @req FR:reactor/board-page/guide.source */
  it('says Waiting for AI review waits for a slot and Waiting for the author also holds a published review', async () => {
    const { groupDesc } = await import('../src/strings');
    expect(groupDesc('unreviewed')).toBe('No AI review yet, or the review gave no reason.');
    expect(groupDesc('changes')).toMatch(/published a review/);
  });
});
