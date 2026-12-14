import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupId, PageState, QueueList, QueueRow, RowDetail } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';

const NOW = Date.parse('2026-12-13T12:00:00Z');
const mk = (n: number, group: GroupId, detail: Partial<RowDetail> = {}, over: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, project: 'Core', group,
  detail: { subject: `Subject ${n}`, ...detail }, ...over,
});
const list = (rows: QueueRow[], over: Partial<QueueList> = {}): QueueList => ({ v: 1, at: new Date(NOW).toISOString(), user: 'me', rows, pendingLive: [], stalled: 0, hidden: 0, projects: ['Core', 'Other'], ...over });

function rig(rows: QueueRow[], state: PageState = {}, over: Partial<QueueList> = {}, host: Partial<QueueHost> = {}) {
  const saves: PageState[] = [];
  const h = {
    queue: vi.fn(async () => list(rows, over)),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    state: vi.fn(async (next?: PageState) => { if (next) { saves.push(structuredClone(next)); return next; } return state; }),
    ...host,
  } satisfies QueueHost;
  return { h, saves };
}
const show = async (r: ReturnType<typeof rig>) => { render(<QueuePage host={r.h} now={() => NOW} />); await screen.findByRole('heading', { level: 1 }); return r; };
const wide = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); fireEvent(window, new Event('resize')); };
const heads = () => screen.queryAllByRole('button').filter((b) => b.hasAttribute('data-group')).map((b) => b.textContent);
beforeEach(() => wide(900));

const rows = [
  mk(1, 'approval'), mk(2, 'review', {}, { repo: 'acme/core' }), mk(3, 'paused', {}, { repo: 'acme/core' }), mk(4, 'waiting', {}, { project: 'Other', repo: 'acme/zed' }),
];

describe('groups with no row after the filters', () => {
  /**
   * @req FR:reactor/board-page/open.groups.filtered
   * @req FR:reactor/board-page/open.groups.filtered.kinds
   */
  it('hides a group, its header and count, when Needs me, a repo, a milestone, or the search leaves it no row', async () => {
    const user = userEvent.setup();
    await show(rig([...rows, mk(5, 'approval', { milestone: { name: 'v1' } }, { repo: 'acme/core' })], { open: { paused: true, waiting: true } }));
    expect(heads()).toEqual(['✅ Needs approval2', '👀 Needs review1', '⏸️ Paused1', '⌛ Waiting on others1']);
    await user.click(screen.getByRole('button', { name: '🎯 Needs me' }));
    expect(heads()).toEqual(['✅ Needs approval2', '👀 Needs review1']);
    await user.click(screen.getByRole('button', { name: '🎯 Needs me' }));
    await user.click(screen.getByRole('button', { name: /^core \d/ }));
    expect(heads()).toEqual(['✅ Needs approval1', '👀 Needs review1', '⏸️ Paused1']);
    expect(screen.queryByRole('region', { name: /Waiting on others/ })).toBeNull();
    await user.type(screen.getByRole('searchbox'), 'Title 3');
    expect(heads()).toEqual(['⏸️ Paused1']);
  });
  /**
   * @req FR:reactor/board-page/open.groups.filtered.keep
   * @req FR:reactor/board-page/open.groups.filtered.back
   */
  it('keeps the saved open state and the order of a hidden group, and shows it again when a row matches', async () => {
    const user = userEvent.setup();
    const r = await show(rig(rows, { open: { approval: false, review: true, paused: true } }));
    await user.type(screen.getByRole('searchbox'), 'Title 2');
    expect(heads()).toEqual(['👀 Needs review1']);
    expect(r.saves.some((s) => s.open?.approval !== false)).toBe(false);
    await user.clear(screen.getByRole('searchbox'));
    const names = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-group'));
    expect(names.map((b) => [b.textContent, b.getAttribute('aria-expanded')])).toEqual([['✅ Needs approval1', 'false'], ['👀 Needs review1', 'true'], ['⏸️ Paused1', 'true'], ['⌛ Waiting on others1', 'false']]);
  });
});

describe('filtered-none', () => {
  /**
   * @req FR:reactor/board-page/open.none
   * @req FR:reactor/board-page/open.none.chips
   * @req FR:reactor/board-page/open.none.clear
   * @req FR:reactor/board-page/open.none.stay
   */
  it('shows No PRs match, a removable chip per filter, and Clear filters, with the filter bar and footer kept', async () => {
    const user = userEvent.setup();
    await show(rig(rows));
    await user.click(screen.getByRole('button', { name: /^app \d/ }));
    await user.type(screen.getByRole('searchbox'), 'Title 3');
    expect(screen.getByText('No PRs match.')).toBeInTheDocument();
    expect(screen.getByText('0 of 4 open PRs shown.')).toBeInTheDocument();
    const none = screen.getByRole('region', { name: 'Active filters' });
    expect(within(none).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Remove filter: app', 'Remove filter: “Title 3”', 'Clear filters']);
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    await user.click(within(none).getByRole('button', { name: 'Remove filter: “Title 3”' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.queryByText('No PRs match.')).toBeNull();
    await user.type(screen.getByRole('searchbox'), 'zzz');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByRole('button', { name: /^app \d/ })).toHaveAttribute('aria-pressed', 'false');
    expect(heads().length).toBeGreaterThan(0);
  });
});
