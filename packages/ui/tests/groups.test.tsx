import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { mk, rig, show, wide } from './rig';

const heads = () => screen.queryAllByRole('button').filter((b) => b.hasAttribute('data-group')).map((b) => b.textContent);
beforeEach(() => wide(900));

const rows = [
  mk(1, 'approval'), mk(2, 'review', {}, { repo: 'acme/core' }), mk(3, 'paused', {}, { repo: 'acme/core' }), mk(4, 'waiting', {}, { collection: 'Other', repo: 'acme/zed' }),
];

describe('groups with no row after the filters', () => {
  /**
   * @req FR:reactor/board-page/open.groups.filtered
   * @req FR:reactor/board-page/open.groups.filtered.kinds
   */
  it('hides a group, its header and count, when Needs me, a repo, a milestone, or the search leaves it no row', async () => {
    const user = userEvent.setup();
    await show(rig([...rows, mk(5, 'approval', { milestone: { name: 'v1' } }, { repo: 'acme/core' })], { layout: 'flat', open: { paused: true, waiting: true } }));
    expect(heads()).toEqual(['👀 Needs review: Recommend: Approve2', '👀 Needs review: Recommend: Request changes1', '⏸️ On hold: Paused by label1', '⌛ Waiting on others: Approved1']);
    await user.click(screen.getByRole('button', { name: /^Needs me/ }));
    expect(heads()).toEqual(['👀 Needs review: Recommend: Approve2', '👀 Needs review: Recommend: Request changes1']);
    await user.click(screen.getByRole('button', { name: /^Needs me/ }));
    fireEvent.keyDown(screen.getByRole('button', { name: /^Core \d/ }), { key: 'ArrowRight' });
    await user.click(within(await screen.findByRole('group', { name: 'Core' })).getByRole('checkbox', { name: /^core \d/ }));
    await user.keyboard('{Escape}');
    expect(heads()).toEqual(['👀 Needs review: Recommend: Approve1', '👀 Needs review: Recommend: Request changes1', '⏸️ On hold: Paused by label1']);
    expect(screen.queryByRole('region', { name: /Waiting on others/ })).toBeNull();
    await user.type(screen.getByRole('searchbox'), 'Title 3');
    expect(heads()).toEqual(['⏸️ On hold: Paused by label1']);
  });
  /**
   * @req FR:reactor/board-page/open.groups.filtered.keep
   * @req FR:reactor/board-page/open.groups.filtered.back
   */
  it('keeps the saved open state and the order of a hidden group, and shows it again when a row matches', async () => {
    const user = userEvent.setup();
    const r = await show(rig(rows, { layout: 'flat', open: { approval: false, review: true, paused: true } }));
    await user.type(screen.getByRole('searchbox'), 'Title 2');
    expect(heads()).toEqual(['👀 Needs review: Recommend: Request changes1']);
    expect(r.saves.some((s) => s.open?.approval !== false)).toBe(false);
    await user.clear(screen.getByRole('searchbox'));
    const names = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-group'));
    expect(names.map((b) => [b.textContent, b.getAttribute('aria-expanded')])).toEqual([['👀 Needs review: Recommend: Approve1', 'false'], ['👀 Needs review: Recommend: Request changes1', 'true'], ['⏸️ On hold: Paused by label1', 'true'], ['⌛ Waiting on others: Approved1', 'false']]);
  });
});

describe('group state under filters', () => {
  /**
   * @req FR:reactor/board-page/keep.owner
   * @req FR:reactor/board-page/keep.filters
   */
  it('keeps every group as the owner left it when a milestone, repo, or search is applied', async () => {
    const user = userEvent.setup();
    const ms = { milestone: { name: 'v1' } };
    const r = await show(rig([mk(1, 'approval', ms), mk(2, 'review', ms), mk(3, 'paused', ms)], { layout: 'flat', open: { approval: false, review: true } }));
    // The `Other matches` group of a search is new, not one the owner left.
    const state = () => screen.getAllByRole('button').filter((b) => b.hasAttribute('data-group') && b.getAttribute('data-group') !== 'outside').map((b) => [b.textContent, b.getAttribute('aria-expanded')]);
    const before = [['👀 Needs review: Recommend: Approve1', 'false'], ['👀 Needs review: Recommend: Request changes1', 'true'], ['⏸️ On hold: Paused by label1', 'false']];
    expect(state()).toEqual(before);
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click((await screen.findAllByRole('checkbox'))[1]!);
    await user.keyboard('{Escape}');
    expect(state()).toEqual(before);
    await user.type(screen.getByRole('searchbox'), 'Title');
    expect(state()).toEqual(before);
    expect(r.saves.some((x) => x.open && (x.open.paused === true || x.open.approval === true))).toBe(false);
  });
});

describe('filtered-none', () => {
  /**
   * @req FR:reactor/board-page/open.none
   * @req FR:reactor/board-page/open.none.chips
   * @req FR:reactor/board-page/open.none.clear
   * @req FR:reactor/board-page/open.none.stay
   */
  it('shows No PRs match, a removable chip per filter, and Clear filters, with the rail and footer kept', async () => {
    const user = userEvent.setup();
    await show(rig(rows));
    fireEvent.keyDown(screen.getByRole('button', { name: /^Core \d/ }), { key: 'ArrowRight' });
    await user.click(within(await screen.findByRole('group', { name: 'Core' })).getByRole('checkbox', { name: /^app \d/ }));
    await user.keyboard('{Escape}');
    await user.type(screen.getByRole('searchbox'), 'Title 3');
    // The search matches a PR of another repo. @req FR:reactor/board-page/filter.search.outside.none
    expect(screen.getByText('Nothing in this view.')).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveFocus();
    expect(screen.getByText('0 of 4 open')).toBeInTheDocument();
    const none = screen.getByRole('region', { name: 'Active filters' });
    expect(within(none).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Remove filter: app', 'Remove filter: “Title 3”', 'Clear filters']);
    expect(screen.getByRole('group', { name: 'Repository links' })).toBeInTheDocument();
    await user.click(within(none).getByRole('button', { name: 'Remove filter: “Title 3”' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.queryByText('No PRs match.')).toBeNull();
    await user.type(screen.getByRole('searchbox'), 'zzz');
    await user.click(within(screen.getByRole('region', { name: 'Active filters' })).getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByRole('button', { name: /^Core \d/ })).toHaveAttribute('aria-pressed', 'false');
    expect(heads().length).toBeGreaterThan(0);
  });
});
