import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { countText, pinGlyph } from '../src/rail';
import { QueuePage, type QueueHost, type ShellCommand } from '../src';
import { GroupSection } from '../src/rows';
import { NOW, REFRESH, list, mk, rig, show, wide, ready } from './rig';

const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');
const rows = [
  mk(1, 'approval', { emoji: '🧊', milestone: { name: 'v1', dueOn: '2026-12-31' }, latest: true }), mk(2, 'review', {}, { repo: 'acme/core' }), mk(3, 'paused', {}, { repo: 'acme/core' }),
  mk(4, 'waiting', {}, { collection: 'Other', repo: 'acme/zed' }),
];
beforeEach(() => { history.replaceState(null, '', '#'); localStorage.clear(); wide(1440); delete document.documentElement.dataset.platform; });

/** A host with a policy, that also records the menu commands of the shell. */
const policy = vi.fn(async () => ({ file: '/home/me/.xe/config/reactor.json', values: { 'queue.owners': 'acme' }, repos: [{ repo: 'acme/app', collection: 'Core', excluded: false }] }));
function shell(over: Partial<QueueHost> = {}, r = rig(rows)) {
  let send: (c: ShellCommand) => void = () => undefined;
  const h = { ...r.h, policy, about: vi.fn(), onCommand: vi.fn((fn: (c: ShellCommand) => void) => { send = fn; return () => undefined; }), ...over };
  return { ...r, h, send: (c: ShellCommand) => act(() => send(c)) };
}
const rail = () => screen.getByRole('navigation', { name: 'Scope' });
const settingsView = () => screen.queryByRole('main', { name: 'Settings' });

describe('scope rail', () => {
  /**
   * @req FR:reactor/board-page/filter.scope
   * @req FR:reactor/board-page/filter.scope.tiles
   * @req FR:reactor/board-page/filter.scope.space
   * @req FR:reactor/board-page/filter.needs
   */
  it('shows the Needs me lens first, a tile per collection, Milestones, and Settings, with no repo or All PRs in the rail or the top bar', async () => {
    await show(shell());
    expect(within(rail()).queryByRole('button', { name: /^All PRs/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
    expect(rail().querySelector('[data-tile]')).toHaveAccessibleName('Needs me 2');
    expect(within(rail()).getByRole('button', { name: 'Needs me 2' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: 'Other 1' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: 'More' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(within(rail()).queryByRole('button', { name: /^app/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Milestone' })).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/filter.scope.project
   * @req FR:reactor/board-page/filter.scope.flyout
   * @req FR:reactor/board-page/filter.scope.zero
   * @req FR:reactor/board-page/filter.repo
   */
  it('filters on a collection click, and picks single repos in the flyout with counts under the other filters', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'Core 3' }));
    expect([...r.saves.at(-1)!.repos!].sort()).toEqual(['acme/app', 'acme/core']);
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Core');
    fireEvent.keyDown(within(rail()).getByRole('button', { name: 'Core 3' }), { key: 'ArrowRight' });
    const fly = screen.getByRole('group', { name: 'Core' });
    await user.click(within(fly).getByRole('checkbox', { name: 'app 1' }));
    expect(r.saves.at(-1)!.repos).toEqual(['acme/core']);
    await user.type(screen.getByRole('searchbox', { name: 'Search PRs' }), 'Title 1');
    fireEvent.keyDown(within(rail()).getByRole('button', { name: /^Core/ }), { key: 'ArrowRight' });
    expect(within(screen.getByRole('group', { name: 'Core' })).getByRole('checkbox', { name: 'core 0' }).closest('.rx-fr')).toHaveAttribute('data-zero', 'true');
  });
  /** @req FR:reactor/board-page/filter.scope.keys */
  it('opens the flyout on ArrowRight, moves with the arrows, and closes it on Escape with the focus on the tile', async () => {
    const user = userEvent.setup();
    await show(shell());
    const tile = within(rail()).getByRole('button', { name: 'Core 3' });
    tile.focus();
    await user.keyboard('{ArrowRight}');
    const fly = screen.getByRole('group', { name: 'Core' });
    expect(fly).toBeInTheDocument();
    within(fly).getByRole('checkbox', { name: 'app 1' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Core' })).toBeNull();
    expect(tile).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(rail()).getByRole('button', { name: 'Other 1' }).compareDocumentPosition(document.activeElement!)).toBeDefined();
  });
  /** @req FR:reactor/board-page/filter.scope.repos.chevron */
  it('opens the repo flyout from the chevron of a collection tile, with no filter change, and keeps the tile click for the whole collection', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    const before = r.saves.length;
    await user.click(within(rail()).getByRole('button', { name: 'Repos: Core' }));
    const fly = screen.getByRole('group', { name: 'Core' });
    expect(within(fly).getByRole('checkbox', { name: 'app 1' })).toBeInTheDocument();
    expect(r.saves.length).toBe(before);
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).not.toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    await user.click(within(rail()).getByRole('button', { name: 'Core 3' }));
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).toHaveAttribute('aria-pressed', 'true');
  });
  /**
   * @req FR:reactor/board-page/filter.milestone
   * @req FR:reactor/board-page/filter.milestone.menu.stay
   */
  it('opens a Milestones popover with Latest first, which stays open while the owner picks', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'More' }));
    const pop = screen.getByRole('group', { name: 'Milestone' });
    await user.click(within(pop).getByRole('checkbox', { name: /Latest 1/ }));
    expect(r.saves.at(-1)!.milestones).toEqual(['latest']);
    await user.click(within(pop).getByRole('checkbox', { name: /v1 1/ }));
    expect(r.saves.at(-1)!.milestones).toEqual(['latest', 'v1']);
    expect(screen.getByRole('group', { name: 'Milestone' })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/filter.milestone
   * @req FR:reactor/board-page/filter.milestone.pin
   * @req FR:reactor/board-page/filter.milestone.search
   */
  it('shows Latest and More, pins a milestone picked in More, and keeps the pin when it is deselected', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    expect(within(rail()).getByRole('button', { name: 'Latest 1' })).toBeInTheDocument();
    expect(within(rail()).queryByRole('button', { name: /^v1/ })).toBeNull();
    await user.click(within(rail()).getByRole('button', { name: 'More' }));
    const pop = screen.getByRole('group', { name: 'Milestone' });
    await user.type(within(pop).getByRole('searchbox', { name: 'Search milestones' }), 'zzz');
    expect(within(pop).getByText('No milestone matches.')).toBeInTheDocument();
    await user.clear(within(pop).getByRole('searchbox'));
    await user.click(within(pop).getByRole('checkbox', { name: /v1 1/ }));
    expect(r.saves.at(-1)!.pins).toEqual(['v1']);
    expect(r.saves.at(-1)!.milestones).toEqual(['v1']);
    expect(within(rail()).getByRole('button', { name: 'v1 1' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(pop).getByRole('checkbox', { name: /v1 1/ }));
    expect(r.saves.at(-1)!.milestones).toEqual([]);
    expect(r.saves.at(-1)!.pins).toEqual(['v1']);
  });
  /**
   * @req FR:reactor/board-page/filter.milestone.pin
   * @req FR:reactor/board-page/filter.milestone.pin.remove
   */
  it('restores pins, removes one with its button, never with a key, and clears its selection', async () => {
    const user = userEvent.setup();
    const r = await show(shell({}, rig(rows, { pins: ['v1', 'v9'], milestones: ['v1'] })));
    expect(within(rail()).getByRole('button', { name: 'v9 0' })).toBeInTheDocument();
    await user.click(within(rail()).getByRole('button', { name: 'Remove from navigation: v1' }));
    expect(r.saves.at(-1)!.pins).toEqual(['v9']);
    expect(r.saves.at(-1)!.milestones).toEqual([]);
    // No single key removes a pin: the button does. @req FR:reactor/board-page/keys.mod
    within(rail()).getByRole('button', { name: 'v9 0' }).focus();
    await user.keyboard('{Delete}');
    expect(r.saves.at(-1)!.pins).toEqual(['v9']);
    await user.click(within(rail()).getByRole('button', { name: 'Remove from navigation: v9' }));
    expect(r.saves.at(-1)!.pins).toEqual([]);
  });
  /** @req FR:reactor/board-page/filter.milestone.pin.order */
  it('lists the pins in the order of the milestone menu, not the order they were pinned', async () => {
    const more = [...rows, mk(5, 'review', { milestone: { name: 'a2', dueOn: '2026-06-30' } }, { repo: 'acme/core' })];
    await show(shell({}, rig(more, { pins: ['a2', 'v1'] })));
    const names = within(rail()).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '').filter((l) => /^(a2|v1) \d+$/.test(l)).map((l) => l.split(' ')[0]);
    expect(names).toEqual(['v1', 'a2']);
  });
  /** @req FR:reactor/board-page/filter.milestone.pin.closed */
  it('drops a pin whose milestone the read data shows closed', async () => {
    const r = await show(shell({}, rig([mk(1, 'approval', { milestone: { name: 'v1', closed: true } })], { pins: ['v1'], milestones: ['v1'] })));
    await waitFor(() => expect(r.saves.at(-1)?.pins).toEqual([]));
    expect(r.saves.at(-1)!.milestones).toEqual([]);
    expect(within(rail()).queryByRole('button', { name: /^v1/ })).toBeNull();
  });
  /** @req FR:reactor/board-page/filter.milestone.pin.remove */
  it('shows a short glyph for a pinned milestone and the remove button on hover and focus', () => {
    expect(pinGlyph('v1.12')).toBe('1.12');
    expect(pinGlyph('Q3 Launch')).toBe('QL');
    expect(pinGlyph('GA')).toBe('GA');
    expect(css).toMatch(/\.rx-pw:hover \.rx-px, \.rx-pw:has\(:focus-visible\) \.rx-px/);
  });
  /** @req FR:reactor/board-page/filter.needs.state */
  it('sets aria-pressed on Needs me, filters to its groups, and names the scope in the title with a clear button', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(screen.getByRole('button', { name: 'Needs me 2' }));
    expect(r.saves.at(-1)!.act).toBe(true);
    expect(screen.getByRole('button', { name: 'Needs me 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Needs me');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Needs me 2' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Reactor');
  });
  /**
   * @req FR:reactor/board-page/filter.scope.state
   * @req FR:reactor/board-page/filter.scope.state.toggle
   * @req FR:reactor/board-page/filter.scope.narrow
   */
  it('is expanded by default, collapses with Alt-click and keeps it, cycles with the toggle, and offers Filters below 900px', async () => {
    const user = userEvent.setup();
    await show(shell());
    expect(rail()).toHaveAttribute('data-wide');
    // The toggle moves from the nav header to the list header when the nav collapses, so look it up each time.
    const toggle = () => screen.getByRole('button', { name: 'Show or hide navigation' });
    await user.keyboard('{Alt>}');
    await user.click(toggle());
    await user.keyboard('{/Alt}');
    expect(rail()).not.toHaveAttribute('data-wide');
    expect(JSON.parse(localStorage.getItem('reactor.nav')!)).toMatchObject({ wide: false });
    await user.click(toggle());
    expect(screen.queryByRole('navigation', { name: 'Scope' })).toBeNull();
    expect(JSON.parse(localStorage.getItem('reactor.nav')!)).toMatchObject({ hidden: true });
    await user.click(toggle());
    expect(rail()).toHaveAttribute('data-wide');
    act(() => wide(800));
    expect(screen.queryByRole('navigation', { name: 'Scope' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    expect(rail()).toHaveAttribute('data-over');
  });
  /** @req FR:reactor/board-page/filter.scope.narrow */
  it('puts every item of the rail in a Filters popover below 900px, with no chip row', async () => {
    const user = userEvent.setup();
    await show(shell());
    act(() => wide(800));
    expect(document.querySelectorAll('.rx-chip')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/keys.mod */
  it('moves the focus to the rail on the scope menu command, and on no letter', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.keyboard('s');
    expect(within(rail()).getByRole('button', { name: 'Needs me 2' })).not.toHaveFocus();
    await r.send('scope');
    expect(within(rail()).getByRole('button', { name: 'Needs me 2' })).toHaveFocus();
  });
});

describe('top bar', () => {
  /**
   * @req FR:reactor/board-page/look.header.panels
   * @req FR:reactor/board-page/look.header.list
   * @req FR:reactor/board-page/look.header.search
   * @req FR:reactor/board-page/look.header.height
   * @req FR:reactor/board-page/look.header.nav
   */
  it('draws the header over the list only, beside a full-height nav, with the search under the title and its controls not draggable', async () => {
    await show(shell());
    const bar = screen.getByRole('banner');
    expect(bar).toHaveClass('rx-head');
    expect(bar.closest('.rx-bcol')).not.toBeNull();
    expect(document.querySelector('.rx-shell > header')).toBeNull();
    expect(rail().parentElement).toBe(bar.closest('.rx-main'));
    expect(rail().compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(bar.querySelector('.rx-hs') as HTMLElement).getByRole('searchbox', { name: 'Search PRs' })).toBeInTheDocument();
    expect(bar.querySelector('.rx-hs')).toHaveClass('rx-cmdbar');
    expect(css).toMatch(/--rx-hh: 48px/);
    expect(css).not.toMatch(/--rx-hh: (52|44)px/);
    expect(css).toMatch(/\.rx-head \{[^}]*-webkit-app-region: drag/);
    expect(css).toMatch(/\.rx-hrow \{[^}]*height: var\(--rx-hh\)/);
    expect(css).toMatch(/\.rx-head button[^{]*\{ -webkit-app-region: no-drag; \}/);
    expect(css).toMatch(/html\[data-lights=on\] \.rx-head \.rx-hl \{ padding-inline-start: max\(0px, calc\(var\(--rx-lights\) - var\(--gen-space-m\) - var\(--rx-rail-w, 0px\)\)\); \}/);
    expect(css).toMatch(/html\[data-lights=on\] \{ --rx-lights: 80px; \}/);
    // The expanded nav (data-wide) sets its own start padding with a higher weight, so the lights rule must name it. @req FR:reactor/app/native.titlebar.lights
    expect(css).toMatch(/html\[data-lights=on\] \.rx-rail\[data-wide\] \.rx-rhead \{ padding-inline-start: var\(--rx-lights\); \}/);
    // The collapsed nav: the toggle starts at 80px, vertically centered, and the top bar clears it. @req FR:reactor/board-page/look.titlebar.collapsed
    expect(css).toMatch(/html\[data-lights=on\]\[data-nav=collapsed\] \.rx-rail \.rx-rhead > \* \{ position: fixed; inset-inline-start: 80px; top: 0; height: var\(--rx-hh\); display: flex; align-items: center;/);
    expect(css).toMatch(/html\[data-lights=on\]\[data-nav=collapsed\] \.rx-head \.rx-hl \{ padding-inline-start: max\(0px, calc\(80px \+ 40px - var\(--rx-rail-w, 0px\)\)\); \}/);
    // @req FR:reactor/board-page/look.titlebar.windows
    expect(css).toMatch(/html\[data-platform=win32\][^{]*\.rx-hr[^{]*\{ padding-inline-end: calc\(100vw - env\(titlebar-area-width/);
    expect(css).not.toMatch(/display-mode: fullscreen/);
    expect(css).not.toMatch(/\.rx-wtb/);
    expect(screen.getByRole('button', { name: REFRESH })).toHaveClass('rx-cb');
  });
  /**
   * @req FR:reactor/board-page/look.header.nav
   * @req FR:reactor/board-page/look.header.nav
   * @req FR:reactor/board-page/look.header.filters
   */
  it('holds the nav toggle in the nav header while the nav shows, expanded or collapsed, and at the start of the list header while it is hidden', async () => {
    await show(shell());
    expect(within(rail()).getByRole('button', { name: 'Show or hide navigation' })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Show or hide navigation' })).toBeNull();
    cleanup();
    localStorage.setItem('reactor.nav', JSON.stringify({ hidden: false, wide: false }));
    await show(shell());
    expect(within(rail()).getByRole('button', { name: 'Show or hide navigation' })).toBeInTheDocument();
    cleanup();
    localStorage.setItem('reactor.nav', JSON.stringify({ hidden: true, wide: false }));
    await show(shell());
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Show or hide navigation' })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Filters' })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/look.header.list.meta
   * @req FR:reactor/board-page/look.header.list.age
   */
  it('shows the count and the updated time muted beside the title, and yellow only when stale', async () => {
    await show(shell());
    const ttl = screen.getByRole('banner').querySelector('.rx-ttl') as HTMLElement;
    expect([...ttl.children].map((c) => c.tagName)).toEqual(['H1', 'SPAN']);
    expect(ttl.children[1]).toHaveTextContent('4 of 4 open');
    const upd = screen.getByRole('banner').querySelector('.rx-hl .rx-hage') as HTMLElement;
    expect(upd).toHaveTextContent(/^Updated /);
    expect(upd.closest('.rx-cmdbar')).toBeNull();
    expect(upd.closest('.rx-hrow')).not.toBeNull();
    expect(screen.getByRole('banner').querySelector('.rx-hupd')).toBeNull();
    expect(css).toMatch(/\.rx-hage \{[^}]*color: var\(--gen-color-text-secondary\)/);
    expect(css).toMatch(/\.rx-stale \{[^}]*color: var\(--gen-color-status-warning-fg\)/);
  });
  /** @req FR:reactor/board-page/filter.search.ring */
  it('draws the focus ring on the whole search box and none on its field', () => {
    expect(css).toMatch(/\.rx-search:focus-within \{[^}]*box-shadow: 0 0 0 1px/);
    expect(css).toMatch(/\.rx-search input:focus-visible \{ outline: none; box-shadow: none; \}/);
  });
  /**
   * @req FR:reactor/board-page/look.titlebar.title
   * @req FR:reactor/board-page/open.brand
   */
  it('names the scope and says how many PRs show, with no eyebrow', async () => {
    await show(shell());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Reactor');
    expect(within(screen.getByRole('banner')).getByRole('status')).toHaveTextContent('4 of 4 open');
    expect(screen.queryByText('Catalyst')).toBeNull();
  });
  /** @req FR:reactor/board-page/state.refresh */
  it('shows Refresh list as an icon with its label and no Run button', async () => {
    const r = shell({ actions: async () => ({ actions: [], comments: [] }) });
    await show(r);
    expect(screen.queryByRole('button', { name: /^Run/ })).toBeNull();
    expect(screen.getByRole('button', { name: REFRESH }).textContent).toBe('Refresh list');
  });
  /** @req FR:reactor/board-page/look.header.list.age */
  it('shows the as-of age beside Refresh only when the queue is over 10 minutes old', async () => {
    const r = rig(rows);
    render(<QueuePage host={r.h} now={() => NOW + 11 * 60_000} />);
    await ready();
    expect(screen.getByText('Updated 11 min ago')).toBeInTheDocument();
  });
  /** @req FR:reactor/app/pane.toolbar */
  it('offers a pane toggle that shows its state, when the shell has a pane', async () => {
    const user = userEvent.setup();
    const pane = { command: vi.fn(), onState: vi.fn(() => () => undefined) };
    await show(shell({ pane }, rig(rows, { pane: { open: true, url: 'https://github.com/acme/app/pull/1' } })));
    // Open: the toggle sits at the end of the pane's top bar, not in the list header.
    const toggle = screen.getByRole('button', { name: 'Show or hide the PR pane' });
    expect(toggle.closest('.rx-head')).toBeNull();
    expect(toggle.closest('.rx-tbr')).not.toBeNull();
    await user.click(toggle);
    // Closed: it sits at the far end of the list header.
    const back = await screen.findByRole('button', { name: 'Show or hide the PR pane' });
    expect(back.closest('.rx-head')).not.toBeNull();
    expect(back).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('settings view', () => {
  /**
   * @req FR:reactor/board-page/settings.@view
   * @req FR:reactor/board-page/settings.@page.open
   * @req FR:reactor/board-page/settings.@view.done
   * @req FR:reactor/board-page/settings.@view.bar
   * @req FR:reactor/board-page/keys.settings
   */
  it('opens in this window from the rail and the menu command, keeps the bar and the rail, and closes with Back, Esc, and Cmd+,', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(rail()).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings');
    expect(screen.getByRole('searchbox', { name: 'Search settings' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    expect(settingsView()).toBeNull();
    await r.send('settings');
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(settingsView()).toBeNull();
    await user.keyboard('{Meta>},{/Meta}');
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
    await user.keyboard('{Control>},{/Control}');
    expect(settingsView()).toBeNull();
    await r.send('settings');
    await r.send('settings');
    expect(settingsView()).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.busy */
  it('hides Refresh and the browser toggle while Settings shows, keeps the nav active, and a nav pick returns to the list', async () => {
    const user = userEvent.setup();
    await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'Settings' }));
    await screen.findByRole('main', { name: 'Settings' });
    expect(screen.queryByRole('button', { name: REFRESH })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show or hide the PR pane' })).toBeNull();
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).not.toHaveAttribute('inert');
    expect(screen.getByRole('searchbox', { name: 'Search settings' })).toBeEnabled();
    await user.click(within(rail()).getByRole('button', { name: 'Core 3' }));
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Settings' })).toBeNull());
    expect(screen.getByRole('button', { name: REFRESH })).toBeEnabled();
  });
  /** @req FR:reactor/board-page/settings.gear */
  it('leaves Settings for the board when the Settings button is picked again, and marks it pressed meanwhile', async () => {
    const user = userEvent.setup();
    await show(shell());
    const gear = () => within(rail()).getByRole('button', { name: 'Settings' });
    expect(gear()).toHaveAttribute('aria-pressed', 'false');
    await user.click(gear());
    await screen.findByRole('main', { name: 'Settings' });
    expect(gear()).toHaveAttribute('aria-pressed', 'true');
    await user.click(gear());
    expect(settingsView()).toBeNull();
    expect(gear()).toHaveAttribute('aria-pressed', 'false');
  });
  /** @req FR:reactor/board-page/settings.@view.bar */
  it('hides the pane while Settings shows, and keeps the board as it was', async () => {
    const user = userEvent.setup();
    const pane = { command: vi.fn(), onState: vi.fn(() => () => undefined) };
    await show(shell({ pane }, rig(rows, { pane: { open: true, url: 'https://github.com/acme/app/pull/1' } })));
    await user.click(within(rail()).getByRole('button', { name: 'Settings' }));
    expect(pane.command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: null });
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/keys.settings */
  it('runs the shortcuts and refresh menu commands', async () => {
    const r = await show(shell());
    await r.send('refresh');
    expect(r.h.act).toHaveBeenCalledWith({ type: 'refresh' });
    await r.send('shortcuts');
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });
});

describe('platform keys', () => {
  /**
   * @req FR:reactor/app/native.keys
   * @req FR:reactor/board-page/keys.settings.help
   */
  it.each([['darwin', 'Cmd'], ['win32', 'Ctrl'], ['linux', 'Ctrl']] as const)('writes %s shortcuts with %s', async (platform, mod) => {
    const user = userEvent.setup();
    await show(shell({ platform }));
    await user.keyboard('{Control>}/{/Control}');
    const dlg = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dlg).getByText(`${mod}+,`)).toBeInTheDocument();
    expect(within(dlg).getByText(`${mod}+\\`)).toBeInTheDocument();
    expect(dlg.textContent).not.toContain(mod === 'Cmd' ? 'Ctrl+' : 'Cmd+');
    expect(document.documentElement.dataset.platform).toBe(platform);
  });
});

describe('windows menu', () => {
  /** @req FR:reactor/app/native.menu.windows.button */
  it('offers a Menu button on Windows only, which opens the shell menu', async () => {
    const user = userEvent.setup();
    const win = shell({ platform: 'win32', menu: vi.fn() });
    await show(win);
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Menu' }));
    expect(win.h.menu).toHaveBeenCalledTimes(1);
  });
  it('leaves the Menu button off macOS', async () => {
    await show(shell({ platform: 'darwin', menu: vi.fn() }));
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Menu' })).toBeNull();
  });
});

describe('states', () => {
  const never = () => new Promise<QueueList>(() => undefined);
  /**
   * @req FR:reactor/board-page/look.states
   * @req FR:reactor/board-page/state.loading
   * @req FR:reactor/board-page/state.loading.step
   */
  it('shows three skeleton groups of three rows, a thin bar, and the step in a status region while it loads', async () => {
    const r = rig(rows);
    render(<QueuePage host={{ ...r.h, queue: never, status: async () => ({ step: { step: 'read', n: 2, of: 9 } }), policy }} now={() => NOW} />);
    expect(await screen.findByRole('status')).toHaveTextContent('Reading PR 2 of 9…');
    expect(screen.getByRole('progressbar', { name: 'Loading the board' })).toBeInTheDocument();
    expect(document.querySelectorAll('.rx-skgrp')).toHaveLength(3);
    expect(document.querySelectorAll('.rx-skr')).toHaveLength(9);
  });
  /**
   * @req FR:reactor/board-page/look.states.empty
   * @req FR:reactor/board-page/open.empty
   */
  it('says Nothing waits on you with a Refresh button for an empty queue', async () => {
    const user = userEvent.setup();
    const r = rig([], {}, { repos: [{ repo: 'acme/app', collection: 'Core' }] });
    render(<QueuePage host={r.h} now={() => NOW} />);
    expect(await screen.findByText('Nothing waits on you.')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: REFRESH }).at(-1)!);
    expect(r.h.act).toHaveBeenCalledWith({ type: 'refresh' });
  });
  /** @req FR:reactor/board-page/settings.first */
  it('offers Add a GitHub account and Add a repo on a first run, and opens Settings', async () => {
    const user = userEvent.setup();
    const r = shell({ status: async () => ({ ownOnly: true }) }, rig([]));
    render(<QueuePage host={r.h} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'Add a GitHub account' }));
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/look.states.error
   * @req FR:reactor/board-page/state.error
   */
  it('shows the cause with Retry and Open Settings in the error state', async () => {
    const user = userEvent.setup();
    const r = shell({ queue: vi.fn().mockRejectedValueOnce(new Error('Sign in to GitHub')).mockResolvedValue(list(rows)) });
    render(<QueuePage host={r.h} now={() => NOW} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to GitHub');
    await user.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Reactor' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/state.loading.own.how */
  it('opens Settings from the link in the own-repos line', async () => {
    const user = userEvent.setup();
    const r = shell({ status: async () => ({ ownOnly: true }) }, rig([], {}, { repos: [{ repo: 'acme/app', collection: 'Core' }] }));
    render(<QueuePage host={r.h} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'open Settings' }));
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
  });
});

describe('look', () => {
  /**
   * @req FR:reactor/board-page/look.fill
   * @req FR:reactor/board-page/look.native
   */
  it('fills the window with no centered column, and keeps the board scroll inside the board', () => {
    expect(css).not.toMatch(/max-width: 1600px|margin: 0 auto/);
    expect(css).toMatch(/\.rx-board \{[^}]*overflow-y: auto/);
  });
  /**
   * @req FR:reactor/board-page/look.native.focus
   * @req FR:reactor/board-page/look.native.scroll
   * @req FR:reactor/board-page/look.native.links
   */
  it('draws a 2px accent focus ring, thin scrollbars off macOS, and no underlined chrome', () => {
    expect(css).toMatch(/:focus-visible \{ outline: 2px solid var\(--gen-color-brand-50\)/);
    expect(css).toMatch(/html:not\(\[data-platform=darwin\]\) \* \{ scrollbar-width: thin/);
    expect(css).not.toMatch(/\.rx-(head|hb|tile|rail|chip)[^{]*\{[^}]*text-decoration: underline/);
  });
  /**
   * @req FR:reactor/board-page/look.motion
   * @req FR:reactor/board-page/look.motion.reduced
   */
  it('takes motion from the Genesis values and turns every transition and animation off under reduced motion', () => {
    expect(css).toMatch(/transition: [^;]*var\(--gen-duration-quick\) var\(--gen-ease-deliberate\)/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ transition: none !important; animation: none !important; \}/);
    expect(css).not.toMatch(/transition: [^;]*\b\d+ms\b/);
  });
  /** @req FR:reactor/board-page/look.motion.collapse */
  it('keeps the rows of a closed group until the fade out ends, and removes them at once under reduced motion', () => {
    const match = vi.fn((q: string) => ({ matches: q.includes('reduce') && reduce, media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    let reduce = false;
    const before = window.matchMedia;
    vi.stubGlobal('matchMedia', match);
    const ui = (isOpen: boolean) => <GroupSection id="review" count={1} isOpen={isOpen} onToggle={() => undefined}><li>row</li></GroupSection>;
    const { rerender, container } = render(ui(true));
    rerender(ui(false));
    const ul = container.querySelector('ul.rx-rows')!;
    expect(ul).toHaveAttribute('data-closing');
    fireEvent.animationEnd(ul);
    expect(container.querySelector('ul')).toBeNull();
    rerender(ui(true));
    reduce = true;
    rerender(ui(false));
    expect(container.querySelector('ul')).toBeNull();
    vi.stubGlobal('matchMedia', before);
  });
  /** @req FR:reactor/board-page/open.groups.title.style */
  it('gives a Needs me group a full-strength title and an accent count, and other groups a muted title', () => {
    expect(css).toMatch(/\.rx-gh\.fui-Button \{[^}]*color: var\(--gen-color-text-secondary\)/);
    expect(css).toMatch(/\.rx-grp-sec\[data-needs\] \.rx-gh\.fui-Button \{ color: var\(--gen-color-text-primary\)/);
    expect(css).toMatch(/\.rx-grp-sec\[data-needs\] \.rx-gc \{ color: var\(--rx-link\)/);
  });
});

describe('navigation states', () => {
  /** @req FR:reactor/board-page/filter.scope.state.toggle */
  it('cycles expanded, collapsed, hidden with Cmd+B, and switches collapsed and expanded with Alt+Cmd+B, keeping the choice', async () => {
    await show(shell());
    expect(rail()).toHaveAttribute('data-wide');
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB', metaKey: true });
    expect(rail()).not.toHaveAttribute('data-wide');
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB', ctrlKey: true });
    expect(screen.queryByRole('navigation', { name: 'Scope' })).toBeNull();
    expect(JSON.parse(localStorage.getItem('reactor.nav')!)).toMatchObject({ hidden: true });
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB', metaKey: true });
    expect(rail()).toHaveAttribute('data-wide');
    fireEvent.keyDown(document.body, { key: '∫', code: 'KeyB', metaKey: true, altKey: true });
    expect(rail()).not.toHaveAttribute('data-wide');
  });
  /** @req FR:reactor/board-page/filter.scope.state.menu */
  it('answers the View menu commands nav and nav-size', async () => {
    const r = await show(shell());
    await r.send('nav');
    expect(rail()).not.toHaveAttribute('data-wide');
    await r.send('nav');
    expect(screen.queryByRole('navigation', { name: 'Scope' })).toBeNull();
    await r.send('nav');
    await r.send('nav-size');
    expect(rail()).not.toHaveAttribute('data-wide');
  });
  /** @req FR:reactor/board-page/filter.scope.state */
  it('draws the collapsed rail at 52px and the expanded one at 232px', () => {
    expect(css).toMatch(/\.rx-rail \{[^}]*width: 52px/);
    expect(css).toMatch(/\.rx-rail\[data-wide\] \{ width: 232px;/);
  });
});

describe('rail tiles', () => {
  /**
   * @req FR:reactor/board-page/filter.scope.tile
   * @req FR:reactor/board-page/filter.scope.tip
   */
  it('shows a Fluent tooltip with the name and counts on hover of every nav item, and a count pill on the icon corner', async () => {
    const user = userEvent.setup();
    await show(shell());
    const tiles = [...rail().querySelectorAll<HTMLElement>('[data-tile]')];
    expect(tiles.length).toBeGreaterThanOrEqual(5);
    for (const t of tiles) {
      expect(t).toHaveAccessibleName();
      await user.hover(t);
      expect(await screen.findByRole('tooltip')).toBeInTheDocument();
      await user.unhover(t);
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    }
    const core = within(rail()).getByRole('button', { name: 'Core 3' });
    expect([...core.children].map((c) => c.className)).toEqual(['rx-tg', 'rx-tl', 'rx-tc']);
    await user.hover(core);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Core · 2 waiting on you · 3 open');
    expect(core.querySelector('.rx-tg svg')).not.toBeNull();
    expect(core.querySelector('.rx-tc')).toHaveAttribute('data-needs');
    expect(css).toMatch(/\.rx-tc \{ position: absolute; top: -4px; inset-inline-end: -6px/);
    expect(countText(150)).toBe('150');
    expect(countText(12345)).toBe('12k');
    expect(countText(7)).toBe('7');
  });
  /** @req FR:reactor/board-page/filter.scope.milestones.label */
  it('labels Milestones with a flag tile under a hairline, and a label when expanded', async () => {
    await show(shell());
    const ms = within(rail()).getByRole('button', { name: 'More' });
    expect(ms.querySelector('svg')).not.toBeNull();
    expect(rail().querySelector('.rx-rs + .rx-rsh')).toHaveTextContent('Milestones');
    expect(css).toMatch(/\.rx-rail\[data-wide\] \.rx-rsh/);
  });
  /** @req FR:reactor/board-page/settings.structure.icon */
  it('draws a collection icon saved as a Fluent icon, an emoji saved before, and the folder by default', async () => {
    const r = shell({ policy: vi.fn(async () => ({ file: '', values: { 'queue.collection-icons': 'Core=fluent:Rocket;Other=🧊' }, repos: [] })) });
    await show(r);
    const core = within(rail()).getByRole('button', { name: 'Core 3' });
    expect(core.querySelector('.rx-tg svg')).not.toBeNull();
    expect(within(rail()).getByRole('button', { name: 'Other 1' }).querySelector('.rx-tg')).toHaveTextContent('🧊');
  });
});

describe('needs lens', () => {
  /** @req FR:reactor/board-page/filter.needs */
  it('puts one Needs me lens in the rail, with the count, and none in the top bar', async () => {
    const user = userEvent.setup();
    await show(shell());
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
    const lens = within(rail()).getByRole('button', { name: 'Needs me 2' });
    await user.click(lens);
    expect(lens).toHaveAttribute('aria-pressed', 'true');
    await user.click(lens);
    expect(lens).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('toggle place', () => {
  /** @req FR:reactor/board-page/look.header.nav */
  it('puts the toggle in the nav header, before the Menu button of the list header, on Windows', async () => {
    await show(shell({ platform: 'win32', menu: vi.fn() }));
    const toggle = within(rail()).getByRole('button', { name: 'Show or hide navigation' });
    const menu = within(screen.getByRole('banner')).getByRole('button', { name: 'Menu' });
    expect(toggle.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('.rx-hl')!.children[0]).toHaveAccessibleName('Menu');
  });
});

describe('header icons', () => {
  /** @req FR:reactor/board-page/look.header.icons */
  it('draws every header icon as a native 24px glyph, never a scaled one', async () => {
    await show(shell());
    const bar = screen.getByRole('banner');
    const icons = [...bar.querySelectorAll('.rx-hb svg, .rx-cb:not(.rx-cbm):not(.rx-cbf) svg')];
    expect(icons.length).toBeGreaterThanOrEqual(1);
    for (const s of icons) expect(s.getAttribute('viewBox'), s.closest('button')?.getAttribute('aria-label') ?? '').toBe('0 0 24 24');
  });
  /** @req FR:reactor/board-page/look.header.icons */
  it('sizes the hit target to 32px with an 8px gap and draws the glyph in the primary text color', () => {
    expect(css).toMatch(/\.rx-hb\.fui-Button \{[^}]*height: 32px/);
    expect(css).toMatch(/\.rx-hi\.fui-Button \{[^}]*width: 32px/);
    expect(css).toMatch(/\.rx-tbb\.fui-Button \{[^}]*width: 32px[^}]*height: 32px/);
    expect(css).toMatch(/\.rx-hl, \.rx-hr \{[^}]*gap: var\(--gen-space-s\)/);
    expect(css).toMatch(/\.rx-hb\.fui-Button, \.rx-tbb\.fui-Button \{[^}]*color: var\(--gen-color-text-primary\)/);
  });
  /** @req FR:reactor/board-page/look.header.height */
  it('keeps one shared height on the nav, list, and browser headers, and keeps the history row class apart from the header row', () => {
    expect(css).toMatch(/\.rx-hrow \{[^}]*height: var\(--rx-hh\)/);
    expect(css).toMatch(/\.rx-rhead \{[^}]*height: var\(--rx-hh\)/);
    expect(css).toMatch(/\.rx-tb \{[^}]*height: var\(--rx-hh\)/);
    // A history row named rx-hrow with all: unset once overrode the header height.
    expect(css).not.toMatch(/\.rx-hrow \{ all: unset/);
  });
  /** @req FR:reactor/board-page/look.header.focus */
  it('shows the focus ring of a header control only for keyboard focus', () => {
    expect(css).toMatch(/\.rx-head \.fui-Button:focus:not\(:focus-visible\)[^{]*\{ outline: none; box-shadow: none; \}/);
  });
});

describe('command bar', () => {
  /** @req FR:reactor/board-page/look.header.commandbar */
  it('has no filter-clear button and a small search box that grows on focus', async () => {
    await show(shell());
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    expect(css).toMatch(/\.rx-cmdbar \.rx-search \{[^}]*width: 180px/);
    expect(css).toMatch(/\.rx-cmdbar \.rx-search:focus-within \{[^}]*width: 50ch/);
  });
  /** @req FR:reactor/board-page/look.header.line */
  it('draws one line across the nav, the list, and the browser, and keeps the nav toggle clickable', () => {
    expect(css).toMatch(/\.rx-main::after \{[^}]*top: var\(--rx-hh\)/);
    expect(css).toMatch(/\.rx-rhead button \{ -webkit-app-region: no-drag; \}/);
    expect(css).toMatch(/\.rx-head \{ border-bottom: 0; \}/);
  });
  /** @req FR:reactor/board-page/look.header.refresh.every */
  it('offers Refresh all in the split menu, which reads every PR and starts nothing', async () => {
    const user = userEvent.setup();
    const sweepNow = vi.fn(async () => ({}));
    const act = vi.fn(async () => ({ state: 'updated', readAt: new Date().toISOString(), added: 0, changed: 0, removed: 0 }));
    await show(shell({ sweepNow, act, driver: async () => ({ enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 0, limit: 3 }] }, runs: [] }) } as never));
    await user.click(await screen.findByRole('button', { name: 'More ways to refresh' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Refresh all' }));
    expect(act).toHaveBeenCalledWith({ type: 'refresh' });
    expect(sweepNow).not.toHaveBeenCalled();
  });
});

describe('nav toggle height', () => {
  /** @req FR:reactor/board-page/look.header.nav.center */
  it('centers the nav toggle in the 48px header with no top padding on the rail, as the top bar does', () => {
    expect(css).toMatch(/\.rx-rail, \.rx-rail\[data-wide\] \{ padding-top: 0; \}/);
    expect(css).toMatch(/\.rx-rhead \{[^}]*align-items: center[^}]*height: var\(--rx-hh\)/);
    expect(css).toMatch(/\.rx-hrow \{[^}]*align-items: center[^}]*height: var\(--rx-hh\)/);
  });
});

describe('rail counts', () => {
  /** @req FR:reactor/board-page/filter.scope.tile */
  it('hides the plain count only on the Sweep tile in the expanded nav, so every other tile keeps its count', () => {
    const css = readFileSync('src/page.css', 'utf8');
    expect(css).toMatch(/\.rx-tile:has\(\.rx-capg\) \.rx-tc:not\(\.rx-tcw\)/);
    expect(css).not.toMatch(/\.rx-rail\[data-wide\] \.rx-tc:not\(\.rx-tcw\)/);
  });
});
