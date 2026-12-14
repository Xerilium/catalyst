import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost, type ShellCommand } from '../src';
import { GroupSection } from '../src/rows';
import { NOW, list, mk, rig, show, wide } from './rig';

const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');
const rows = [
  mk(1, 'approval', { emoji: '🧊', milestone: { name: 'v1', dueOn: '2026-12-31' }, latest: true }), mk(2, 'review', {}, { repo: 'acme/core' }), mk(3, 'paused', {}, { repo: 'acme/core' }),
  mk(4, 'waiting', {}, { project: 'Other', repo: 'acme/zed' }),
];
beforeEach(() => { localStorage.clear(); wide(1440); delete document.documentElement.dataset.platform; });

/** A host that also records the menu commands of the shell. */
function shell(over: Partial<QueueHost> = {}, r = rig(rows)) {
  let send: (c: ShellCommand) => void = () => undefined;
  const h = { ...r.h, openSettings: vi.fn(), about: vi.fn(), onCommand: vi.fn((fn: (c: ShellCommand) => void) => { send = fn; return () => undefined; }), ...over };
  return { ...r, h, send: (c: ShellCommand) => act(() => send(c)) };
}

describe('sidebar', () => {
  /**
   * @req FR:reactor/board-page/filter.sidebar
   * @req FR:reactor/board-page/filter.sidebar.items
   * @req FR:reactor/board-page/filter.sidebar.chips
   */
  it('shows the filters in a sidebar at 1100px or more, and the chip bar below', async () => {
    await show(shell());
    const sb = screen.getByRole('complementary', { name: 'Filters' });
    expect(within(sb).getByRole('button', { name: 'Needs me 2' })).toBeInTheDocument();
    expect(within(sb).getByRole('button', { name: 'Latest 1' })).toBeInTheDocument();
    expect(within(sb).getByRole('button', { name: 'v1 1' })).toBeInTheDocument();
    expect(within(sb).getByRole('group', { name: 'Core' })).toBeInTheDocument();
    expect(within(sb).getByRole('button', { name: 'app 1' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Milestone' })).toBeNull();
    act(() => wide(1000));
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Milestone' })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/filter.sidebar.same
   * @req FR:reactor/board-page/filter.sidebar.zero
   */
  it('applies the same filters and counts as the chips, and mutes an item with a zero count', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    const sb = screen.getByRole('complementary', { name: 'Filters' });
    await user.click(within(sb).getByRole('button', { name: 'core 2' }));
    expect(within(sb).getByRole('button', { name: 'core 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('link', { name: '1' })).toBeNull();
    expect(screen.getByRole('link', { name: '2' })).toBeInTheDocument();
    expect(r.saves.at(-1)!.repos).toEqual(['acme/core']);
    await user.click(within(sb).getByRole('button', { name: 'Needs me 1' }));
    expect(r.saves.at(-1)!.act).toBe(true);
    await user.type(screen.getByRole('searchbox'), 'Title 1');
    expect(within(sb).getByRole('button', { name: 'core 0' })).toHaveAttribute('data-zero', 'true');
  });
  /**
   * @req FR:reactor/board-page/filter.sidebar.size
   * @req FR:reactor/board-page/filter.sidebar.chips
   */
  it('is 208px wide, resizes from 180 to 280 by key, resets on double-click, and hides from the View menu', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    const sb = screen.getByRole('complementary', { name: 'Filters' });
    expect(sb).toHaveStyle({ width: '208px' });
    const sep = within(sb).getByRole('separator', { name: 'Resize sidebar' });
    sep.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(sb).toHaveStyle({ width: '240px' });
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(sb).toHaveStyle({ width: '280px' });
    await user.dblClick(sep);
    expect(sb).toHaveStyle({ width: '208px' });
    await r.send('toggle-sidebar');
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Milestone' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
    expect(screen.getByRole('complementary', { name: 'Filters' })).toBeInTheDocument();
  });
});

describe('header', () => {
  /**
   * @req FR:reactor/app/native.titlebar.drag
   * @req FR:reactor/app/native.titlebar.inset
   * @req FR:reactor/board-page/look.header
   */
  it('is a 52px drag region whose controls are not, and clears the macOS window controls', async () => {
    await show(shell());
    expect(screen.getByRole('banner')).toHaveClass('rx-head');
    expect(css).toMatch(/--rx-hh: 52px/);
    expect(css).toMatch(/\.rx-head \{[^}]*height: var\(--rx-hh\)[^}]*-webkit-app-region: drag/);
    expect(css).toMatch(/\.rx-head button[^{]*\{ -webkit-app-region: no-drag; \}/);
    expect(css).toMatch(/\.rx-page\[data-side=off\] \.rx-head \{ padding-inline-start: 84px; \}/);
    expect(css).toMatch(/\.rx-hb\.fui-Button \{ height: 32px; min-height: 32px; \}/);
    expect(screen.getByRole('button', { name: 'Run' })).toHaveClass('rx-hb');
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveClass('rx-hb');
  });
  /**
   * @req FR:reactor/board-page/settings.@page.open
   * @req FR:reactor/board-page/keys.settings
   */
  it('opens Settings from the header button, the footer link, Cmd+, or Ctrl+,, and the menu command', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Settings' }));
    await user.click(within(screen.getByRole('contentinfo')).getByRole('button', { name: 'Settings' }));
    await user.keyboard('{Meta>},{/Meta}');
    await user.keyboard('{Control>},{/Control}');
    await r.send('settings');
    expect(r.h.openSettings).toHaveBeenCalledTimes(5);
  });
  /** @req FR:reactor/board-page/settings.@page.open */
  it('shows no Settings button when the host cannot open one', async () => {
    await show(rig(rows));
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
  });
  /** @req FR:reactor/board-page/open.brand.maker */
  it('calls About on the bridge from the footer line when there is one', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(screen.getByRole('contentinfo')).getByRole('button', { name: 'About' }));
    expect(r.h.about).toHaveBeenCalledOnce();
    const plain = rig(rows);
    document.body.innerHTML = '';
    await show(plain);
    expect(screen.queryByRole('button', { name: 'About' })).toBeNull();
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
    await user.keyboard('?');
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
    render(<QueuePage host={{ ...r.h, queue: never, status: async () => ({ step: { step: 'read', n: 2, of: 9 } }), openSettings: vi.fn() }} now={() => NOW} />);
    expect(await screen.findByRole('status')).toHaveTextContent('Reading PR 2 of 9…');
    expect(screen.getByRole('progressbar', { name: 'Loading the board' })).toBeInTheDocument();
    expect(document.querySelectorAll('.rx-skgrp')).toHaveLength(3);
    expect(document.querySelectorAll('.rx-skr')).toHaveLength(9);
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/look.states.empty
   * @req FR:reactor/board-page/open.empty
   */
  it('says Nothing waits on you with a Refresh button for an empty queue', async () => {
    const user = userEvent.setup();
    const r = rig([], {}, { repos: [{ repo: 'acme/app', project: 'Core' }] });
    render(<QueuePage host={r.h} now={() => NOW} />);
    expect(await screen.findByText('Nothing waits on you.')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Refresh' }).at(-1)!);
    expect(r.h.act).toHaveBeenCalledWith({ type: 'refresh' });
  });
  /** @req FR:reactor/board-page/settings.first */
  it('offers Add an owner and Add a repo on a first run, and both open Settings', async () => {
    const user = userEvent.setup();
    const r = shell({ status: async () => ({ ownOnly: true }) }, rig([]));
    render(<QueuePage host={r.h} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'Add an owner' }));
    await user.click(screen.getByRole('button', { name: 'Add a repo' }));
    expect(r.h.openSettings).toHaveBeenCalledTimes(2);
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
    expect(r.h.openSettings).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Reactor' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/state.loading.own.how */
  it('opens Settings from the link in the own-repos line', async () => {
    const user = userEvent.setup();
    const r = shell({ status: async () => ({ ownOnly: true }) }, rig([], {}, { repos: [{ repo: 'acme/app', project: 'Core' }] }));
    render(<QueuePage host={r.h} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'open Settings' }));
    expect(r.h.openSettings).toHaveBeenCalledOnce();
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
    expect(css).not.toMatch(/\.rx-(head|hb|si|sb|chip|about)[^{]*\{[^}]*text-decoration: underline/);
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
    vi.unstubAllGlobals();
  });
  /** @req FR:reactor/board-page/open.groups.title.style */
  it('gives a Needs me group a full-strength title and an accent count, and other groups a muted title', () => {
    expect(css).toMatch(/\.rx-gh\.fui-Button \{[^}]*color: var\(--gen-color-text-secondary\)/);
    expect(css).toMatch(/\.rx-grp-sec\[data-needs\] \.rx-gh\.fui-Button \{ color: var\(--gen-color-text-primary\)/);
    expect(css).toMatch(/\.rx-grp-sec\[data-needs\] \.rx-gc \{ color: var\(--gen-color-brand-50\)/);
  });
});
