import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { ready } from './rig';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupId, PageState, QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { usePane } from '../src/paneDock';
import { QueuePage, type PaneEvent, type PaneState, type QueueHost } from '../src';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const mk = (n: number, group: GroupId = 'review', over: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group,
  detail: { subject: `Subject ${n}` }, ...over,
});
const list = (rows: QueueRow[], over: Partial<QueueList> = {}): QueueList => ({ v: 1, at: new Date(NOW).toISOString(), rows, pendingLive: [], stalled: 0, hidden: 0, collections: [], ...over } as QueueList);
const URL1 = 'https://github.com/acme/app/pull/1';
const idle: PaneState = { url: '', title: '', loading: false, canBack: false, canForward: false };

function rig(opts: { rows?: QueueRow[]; saved?: PageState; pending?: string[] } = {}) {
  let push: (e: PaneEvent) => void = () => undefined;
  const command = vi.fn();
  const saved: PageState[] = [];
  const h = {
    queue: vi.fn(async () => list(opts.rows ?? [mk(1), mk(2)], { pendingLive: opts.pending ?? [] })),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    state: vi.fn(async (next?: PageState) => { if (next) { saved.push(next); return next; } return opts.saved ?? {}; }),
    pane: { command, onState: vi.fn((fn: (e: PaneEvent) => void) => { push = fn; return () => undefined; }) },
  } satisfies QueueHost;
  return { h, command, saved, push: (e: PaneEvent) => act(() => push(e)) };
}
const show = async (r = rig()) => {
  render(<QueuePage host={r.h} now={() => NOW} />);
  await ready();
  return r;
};
const rowOf = (n: number) => screen.getByRole('link', { name: String(n) }).closest('li') as HTMLElement;
const toolbar = () => screen.getByRole('toolbar', { name: 'PR pane' });
const state = (over: Partial<PaneState>): PaneEvent => ({ type: 'state', state: { ...idle, url: URL1, ...over } });
const wide = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); fireEvent(window, new Event('resize')); };

// The scope rail is hidden, so the pane keeps the whole window.
beforeEach(() => { localStorage.setItem('reactor.rail', JSON.stringify({ hidden: true })); wide(1440); });

describe('pane dock', () => {
  // @req FR:reactor/app/pane.load
  // @req FR:reactor/app/pane.active
  it('loads a clicked PR in the pane, opens it, and marks the row', async () => {
    const user = userEvent.setup();
    const r = await show();
    expect(screen.queryByRole('toolbar', { name: 'PR pane' })).toBeNull();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    expect(r.h.open).toHaveBeenCalledWith(URL1);
    expect(toolbar()).toBeInTheDocument();
    await r.push(state({}));
    expect(rowOf(1)).toHaveAttribute('data-active');
    expect(rowOf(2)).not.toHaveAttribute('data-active');
  });
  // The PR strip is a spike: no requirement yet.
  it('keeps the PR strip shut, then shows the row detail and one action menu above the browser row', async () => {
    const user = userEvent.setup();
    const r = rig({ rows: [mk(1, 'review', { detail: { subject: 'Subject 1', context: 'Strip context' } }), mk(2)] });
    (r.h as QueueHost).setAction = vi.fn(async () => undefined);
    (r.h as unknown as { chat: unknown }).chat = {};
    await show(r);
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ tabs: { active: 'pr', server: 'http://localhost:4100' } }));
    expect(within(toolbar()).queryByText('Strip context')).toBeNull();
    await user.click(within(toolbar()).getByRole('button', { name: 'Show PR details' }));
    const strip = screen.getByRole('region', { name: 'PR details' });
    expect(within(strip).getByText('Strip context')).toBeInTheDocument();
    // The action menu ends the row of actions in the toolbar, not the strip.
    expect(within(strip).queryByRole('button', { name: 'Action' })).toBeNull();
    expect(within(toolbar()).getAllByRole('button', { name: 'Action' }).length).toBe(1);
    // The actions open in a real menu anchored to the button, so the strip never grows: no Sweep or Autopilot (the top bar has them), and no More submenu. @req FR:reactor/board-page/act.menu.shared
    const trigger = within(toolbar()).getByRole('button', { name: 'Action' });
    // Left of the PR and Chat toggle. @req FR:reactor/app/pane.toolbar.actions.order
    expect(trigger.parentElement).toHaveClass('rx-tbr');
    expect(trigger.nextElementSibling).toHaveClass('rx-pvtabs');
    expect(trigger.className).toContain('rx-tbb');
    await user.click(trigger);
    const menu = await screen.findByRole('menu');
    expect(strip.contains(menu)).toBe(false);
    expect(strip.querySelector('.rx-pstripm')).toBeNull();
    const names = within(menu).getAllByRole('menuitem').map((o) => o.textContent);
    expect(names).toEqual(expect.arrayContaining(['Refresh', 'Message agent…', 'Pin', 'Assign…', 'Snooze']));
    expect(names.at(-1)).toBe('Snooze');
    for (const n of ['Sweep', 'Autopilot', 'More', 'Chat']) expect(names).not.toContain(n);
    await user.keyboard('{Escape}');
    expect(within(toolbar()).getAllByRole('button', { name: 'Sweep' })).toHaveLength(1);
    expect(within(toolbar()).getByRole('button', { name: 'More' })).toBeInTheDocument();
    expect(r.saved.at(-1)?.pane).toMatchObject({ strip: true });
    await user.click(within(toolbar()).getByRole('button', { name: 'Hide PR details' }));
    expect(screen.queryByRole('region', { name: 'PR details' })).toBeNull();
  });
  /** @req FR:reactor/app/pane.toolbar.actions.order */
  it('hides Autopilot in the top bar and the menu when the PR already has it', async () => {
    const user = userEvent.setup();
    const r = rig({ rows: [mk(1, 'review', { detail: { subject: 'S', mine: true, autopilot: true, applied: ['autopilot'] } }), mk(2)] });
    (r.h as QueueHost).setAction = vi.fn(async () => undefined);
    await show(r);
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    expect(within(toolbar()).queryByRole('button', { name: 'Autopilot' })).toBeNull();
    await user.click(within(toolbar()).getByRole('button', { name: 'Action' }));
    expect(within(await screen.findByRole('menu')).queryByRole('menuitem', { name: 'Autopilot' })).toBeNull();
  });
  /** @req FR:reactor/board-page/ui.pr-ref */
  it('shows only the number of the PR in the breadcrumb, which already shows the repo, and the full name in its label', async () => {
    const user = userEvent.setup();
    const r = rig();
    await show(r);
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    expect(toolbar().querySelector('.rx-cr-pr b')!.textContent).toBe('1');
    expect(toolbar().querySelector('.rx-cr-pr')!.getAttribute('aria-label')).toMatch(/app 1/);
  });
  /** @req FR:reactor/board-page/act.autopilot.once */
  it('shows Autopilot in the top bar of a PR of the owner without the label, whatever its group', async () => {
    for (const group of ['autopilot', 'autopilot-approved', 'paused', 'review'] as const) {
      const user = userEvent.setup();
      const r = rig({ rows: [mk(1, group, { detail: { subject: 'S', mine: true } }), mk(2)], saved: { open: { [group]: true, 'grp-needs-autopilot': true, 'grp-paused': true, 'grp-review': true } } as never });
      (r.h as QueueHost).setAction = vi.fn(async () => undefined);
      await show(r);
      await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
      await r.push(state({}));
      expect(within(toolbar()).getByRole('button', { name: 'Autopilot' }), group).toBeInTheDocument();
      cleanup();
    }
  });
  // @req FR:reactor/app/pane.toolbar.actions.order
  it("shows Approve as the command of a PR of someone else, Sweep and Autopilot on a PR of the owner, and Review on neither", async () => {
    const user = userEvent.setup();
    const r = rig({ rows: [mk(1, "review", { detail: { subject: "S", mine: true } }), mk(2, "review", { detail: { subject: "T", mine: false, author: "octo" } })] });
    (r.h as QueueHost).setAction = vi.fn(async () => undefined);
    await show(r);
    await user.click(within(rowOf(1)).getByRole("link", { name: "1" }));
    await r.push(state({}));
    expect(within(toolbar()).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(toolbar()).queryByRole("button", { name: /^Review$|More ways to review/ })).toBeNull();
    expect(within(toolbar()).getByRole("button", { name: "Sweep" })).toBeInTheDocument();
    await user.click(within(rowOf(2)).getByRole("link", { name: "2" }));
    await r.push(state({ url: "https://github.com/acme/app/pull/2" }));
    expect(await within(toolbar()).findByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(within(toolbar()).queryByRole("button", { name: "Sweep" })).toBeNull();
    expect(within(toolbar()).queryByRole("button", { name: "Autopilot" })).toBeNull();
    await user.click(within(toolbar()).getByRole("button", { name: "Approve" }));
    await user.click(await screen.findByTestId("confirm-go"));
    await waitFor(() => expect((r.h as QueueHost).setAction).toHaveBeenCalled());
    await user.click(within(toolbar()).getByRole("button", { name: "Action" }));
    const names = (await screen.findAllByRole("menuitem")).map((e) => e.textContent ?? "");
    expect(names.some((n) => /^Request changes/.test(n))).toBe(true);
    expect(names.some((n) => /^Review/.test(n))).toBe(true);
    expect(names.some((n) => /^Approve/.test(n))).toBe(false);
  });
  // @req FR:reactor/app/pane.external
  it('opens the default browser on Cmd-click, Ctrl-click, and middle-click, and leaves the pane shut', async () => {
    const user = userEvent.setup();
    const r = await show();
    const a = within(rowOf(1)).getByRole('link', { name: '1' });
    await user.keyboard('{Meta>}');
    await user.click(a);
    await user.keyboard('{/Meta}{Control>}');
    await user.click(a);
    await user.keyboard('{/Control}');
    fireEvent(a, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(r.h.open).toHaveBeenCalledTimes(3);
    for (const c of r.h.open.mock.calls) expect(c).toEqual([URL1, { external: true }]);
    expect(screen.queryByRole('toolbar', { name: 'PR pane' })).toBeNull();
  });
  /**
   * @req FR:reactor/app/pane.external
   * @req FR:reactor/app/pane.toolbar
   * @req FR:reactor/app/pane.toolbar.history
   * @req FR:reactor/app/pane.toolbar.loading
   */
  it('gives the toolbar controls in tab order, with history and loading state', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ canBack: false, canForward: true }));
    const names = within(toolbar()).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names).toEqual(['Core', 'app', 'Copy link: app 1 Title 1', 'Show PR details', 'Sweep', 'Autopilot', 'Show or hide the PR pane', 'Back', 'Forward', 'Refresh page', 'Open in default browser', 'More']);
    expect(within(toolbar()).queryByRole('button', { name: 'Close pane' })).toBeNull();
    // Reload sits right after Forward. @req FR:reactor/app/pane.toolbar.menu.reload
    expect(within(toolbar()).getByRole('button', { name: 'Back' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(toolbar()).getByRole('button', { name: 'Forward' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'forward' });
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(within(toolbar()).queryByRole('button', { name: 'Stop' })).toBeNull();
    await r.push(state({ loading: true, canBack: true }));
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    await user.click(within(toolbar()).getByRole('button', { name: 'Stop' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'stop' });
    await user.click(within(toolbar()).getByRole('button', { name: 'Back' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'back' });
    await user.click(within(toolbar()).getByRole('button', { name: 'Open in default browser' }));
    expect(r.command).toHaveBeenLastCalledWith({ type: 'external' });
  });
  // @req FR:reactor/app/pane.toolbar.address
  // @req FR:reactor/app/pane.toolbar.chip
  it('shows the address as chips: collection, repo, then the PR number and title', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ title: 'Page title by octocat · Pull Request #1 · acme/app' }));
    const addr = within(toolbar()).getByRole('group', { name: 'Address' });
    expect(addr.querySelector('.rx-ghmark')).not.toBeNull();
    const chips = [...addr.querySelectorAll('.rx-cr')].map((c) => c.getAttribute('data-kind'));
    expect(chips).toEqual(['collection', 'repo', 'pr']);
    expect(within(addr).getByText('Core')).toBeInTheDocument();
    const pr = addr.querySelector('[data-kind=pr]')!;
    expect(pr).toHaveTextContent('1');
    expect(pr).toHaveTextContent('Page title');
    expect(pr).toHaveAttribute('title', expect.stringContaining('Page title'));
    expect(addr.querySelectorAll('.rx-csep')).toHaveLength(3);
  });
  // @req FR:reactor/app/pane.toolbar.chip.act
  it('filters the board from the repo chip and copies the link from the PR chip', async () => {
    const user = userEvent.setup();
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    const addr = within(toolbar()).getByRole('group', { name: 'Address' });
    await user.click(addr.querySelector('[data-kind=repo]')!);
    await waitFor(() => expect(r.saved.at(-1)?.repos).toEqual(['acme/app']));
    await user.click(addr.querySelector('[data-kind=pr]')!);
    expect(r.command).toHaveBeenLastCalledWith({ type: 'copy' });
  });
  // @req FR:reactor/app/pane.toolbar.chip.other
  it('shows the host name for a page that is no PR', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ url: 'https://github.com/login', title: 'Sign in' }));
    const addr = within(toolbar()).getByRole('group', { name: 'Address' });
    expect(addr.querySelectorAll('.rx-cr')).toHaveLength(1);
    expect(addr).toHaveTextContent('github.com');
  });
  /**
   * @req FR:reactor/app/pane.toolbar.address
   * @req FR:reactor/app/pane.toolbar.address.focus
   */
  it('shows the address in short form while idle, the full address on focus, goes on Enter, and focuses on Cmd+L and Alt+D', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    const bar = within(toolbar()).getByRole('textbox', { name: 'Address' }) as HTMLInputElement;
    expect(bar.value).toBe('github.com/acme/app/pull/1');
    await user.click(bar);
    expect(bar.value).toMatch(/^https:\/\/github.com\/acme\/app\/pull\/1/);
    await user.keyboard('{Escape}');
    expect(bar).not.toHaveFocus();
    fireEvent.keyDown(window, { key: 'l', metaKey: true });
    expect(bar).toHaveFocus();
    bar.blur();
    fireEvent.keyDown(window, { key: 'd', altKey: true });
    expect(bar).toHaveFocus();
    await user.keyboard('{Control>}a{/Control}https://github.com/acme/app/pull/2{Enter}');
    expect(r.command).toHaveBeenCalledWith({ type: 'go', url: 'https://github.com/acme/app/pull/2' });
  });
  /** @req FR:reactor/app/pane.toolbar.commands */
  it('runs Sweep and Autopilot from icon commands, and marks the selected tab with the brand fill', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ url: URL1, tabs: { active: 'pr', server: 'http://localhost:4100' } }));
    expect(within(toolbar()).getByRole('button', { name: 'Sweep' }).textContent).toBe('');
    expect(within(toolbar()).getByRole('tab', { name: 'PR' })).toHaveAttribute('aria-selected', 'true');
    expect(readFileSync('src/settings.css', 'utf8')).toMatch(/\.rx-segb\[aria-selected=true\]/);
  });
  /** @req FR:reactor/app/pane.toolbar.commands */
  it('offers Autopilot on a draft PR, and not once the label is on', async () => {
    const user = userEvent.setup();
    const draft = await show(rig({ rows: [mk(1, 'autopilot-draft', { detail: { subject: 'S', draft: true, flags: [] } })], saved: { open: { 'autopilot-draft': true, 'grp-needs-autopilot': true } } as PageState }));
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await draft.push(state({}));
    expect(within(toolbar()).getByRole('button', { name: 'Autopilot' })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/app/pane.toolbar.menu
   * @req FR:reactor/app/pane.toolbar.menu.native
   * @req FR:reactor/app/pane.session.clear
   */
  it('opens the native pane menu from the More button, keeps the pane visible, and opens Find when the shell says so', async () => {
    const user = userEvent.setup();
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 700, y: 10, left: 700, top: 10, width: 30, height: 30, right: 730, bottom: 40, toJSON: () => ({}) });
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    r.command.mockClear();
    await user.click(within(toolbar()).getByRole('button', { name: 'More' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'menu', x: 700, y: 40 });
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(r.command).not.toHaveBeenCalledWith({ type: 'bounds', bounds: null });
    rect.mockRestore();
    await r.push({ type: 'find' });
    await user.type(screen.getByRole('searchbox', { name: 'Find in page' }), 'bug{Enter}');
    expect(r.command).toHaveBeenCalledWith({ type: 'find', text: 'bug', forward: true });
  });
  /**
   * @req FR:reactor/app/pane.notice.signin
   * @req FR:reactor/app/pane.notice.hidden
   */
  it('swaps the view for a sign-in state when a PR answers 404', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ notice: { kind: 'signin', missing: true } }));
    expect(screen.getByText('Sign in to GitHub to open this PR')).toBeInTheDocument();
    await waitFor(() => expect(r.command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: null }));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'signin' });
    await user.click(screen.getByRole('button', { name: 'Open in default browser' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'external' });
    await r.push(state({ notice: { kind: 'hidden' } }));
    expect(screen.getByText('This PR is not visible to your GitHub account')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign in with another account' }));
    expect(r.command).toHaveBeenCalledTimes(r.command.mock.calls.length);
    expect(r.command.mock.calls.filter((c) => c[0].type === 'signin')).toHaveLength(2);
  });
  /** @req FR:reactor/app/pane.toolbar */
  it('gives the top bar a toggle and the open state, and a hook for the sign-in sites menu item', async () => {
    const sites = vi.fn();
    let push: (e: PaneEvent) => void = () => undefined;
    const pane = { command: vi.fn(), onState: (fn: (e: PaneEvent) => void) => { push = fn; return () => undefined; } };
    const saved: { open?: boolean }[] = [];
    const host = { pane, open: vi.fn() } as unknown as QueueHost;
    const { result, rerender } = renderHook((p: { open: boolean }) => usePane({ host, saved: { open: p.open }, save: (s) => { saved.push(s); }, ready: true, rows: [] as QueueRow[], onSites: sites }), { initialProps: { open: false } });
    expect(result.current.isOpen).toBe(false);
    act(() => result.current.toggle());
    expect(saved.at(-1)).toMatchObject({ open: true });
    rerender({ open: true });
    expect(result.current.isOpen).toBe(true);
    act(() => push({ type: 'sites' }));
    expect(sites).toHaveBeenCalled();
  });
  /** @req FR:reactor/app/pane.layer */
  it('hides the pane while Settings shows', async () => {
    const command = vi.fn();
    const host = { pane: { command, onState: () => () => undefined }, open: vi.fn() } as unknown as QueueHost;
    const props = { host, saved: { open: true, url: URL1 }, save: () => undefined, ready: true, rows: [] as QueueRow[] };
    const { rerender } = renderHook((p: { hidden: boolean }) => usePane({ ...props, hidden: p.hidden }), { initialProps: { hidden: false } });
    rerender({ hidden: true });
    expect(command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: null });
  });
  // @req FR:reactor/app/pane.layout.divider
  it('gives a divider that resizes by key and resets on double-click', async () => {
    localStorage.setItem('reactor.nav', JSON.stringify({ hidden: false, wide: false }));
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    const sep = screen.getByRole('separator', { name: 'Resize pane' });
    expect(sep).toHaveAttribute('aria-valuenow', '48');
    await user.click(sep);
    await user.keyboard('{ArrowLeft}');
    expect(Number(sep.getAttribute('aria-valuenow'))).toBeGreaterThan(48);
    await user.keyboard('{Home}');
    expect(sep).toHaveAttribute('aria-valuenow', '30');
    await user.dblClick(sep);
    expect(sep).toHaveAttribute('aria-valuenow', '48');
    expect(r.saved.at(-1)?.pane?.width).toBeUndefined();
  });
  // @req FR:reactor/app/pane.layout.overlay
  it('covers the board below 1100px and closes on Esc or a click outside', async () => {
    const user = userEvent.setup();
    wide(1000);
    await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    expect(screen.getByTestId('pane-dock')).toHaveAttribute('data-mode', 'overlay');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('toolbar', { name: 'PR pane' })).toBeNull();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await user.click(screen.getByTestId('pane-scrim'));
    expect(screen.queryByRole('toolbar', { name: 'PR pane' })).toBeNull();
  });
  /**
   * @req FR:reactor/app/pane.layout.collapse
   * @req FR:reactor/app/pane.layout.collapse.reopen
   * @req FR:reactor/app/pane.layout.keep
   */
  it('collapses on Cmd+\\, reopens with the address, and saves open, width, and address', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    expect(r.saved.at(-1)?.pane).toMatchObject({ open: true, url: URL1 });
    fireEvent.keyDown(document.body, { key: '\\', metaKey: true });
    expect(screen.queryByRole('toolbar', { name: 'PR pane' })).toBeNull();
    expect(r.saved.at(-1)?.pane).toMatchObject({ open: false, url: URL1 });
    fireEvent.keyDown(document.body, { key: '\\', metaKey: true });
    expect(toolbar()).toBeInTheDocument();
    expect(r.saved.at(-1)?.pane).toMatchObject({ open: true, url: URL1 });
    fireEvent.keyDown(document.body, { key: '\\', metaKey: true });
    expect(screen.queryByRole('toolbar', { name: 'PR pane' })).toBeNull();
  });
  // @req FR:reactor/app/pane.bounds.track
  it('places the view at the slot top, which the height of the open PR strip moves, and never caps the strip by a percentage', async () => {
    const user = userEvent.setup();
    const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');
    expect(css.match(/\.rx-pstrip \{[^}]*\}/)![0]).not.toMatch(/max-height: *\d+%/);
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const rect = (top: number, height: number) => ({ x: 0, y: top, top, left: 0, right: 400, bottom: top + height, width: 400, height, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const cls = (this as HTMLElement).className ?? '';
      const strip = document.querySelector('.rx-pstrip') ? 120 : 0;
      if (typeof cls === 'string' && cls.includes('rx-pstrip')) return rect(88, 120);
      if (typeof cls === 'string' && cls.includes('rx-tb-wrap')) return rect(0, 128 + strip);
      if ((this as HTMLElement).classList?.contains('rx-slot')) return rect(128 + strip, 600);
      return orig.call(this);
    });
    try {
      const r = rig({ rows: [mk(1, 'review', { detail: { subject: 'S', context: 'c' } })] });
      (r.h as QueueHost).setAction = vi.fn(async () => undefined);
      await show(r);
      await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
      await r.push(state({}));
      const last = () => (r.command.mock.calls.filter((c) => c[0].type === 'bounds' && c[0].bounds).at(-1)?.[0] as { bounds: { y: number }; diag: Record<string, number | boolean> });
      await waitFor(() => expect(last()).toBeDefined());
      await waitFor(() => expect(last().bounds.y).toBe(128));
      await user.click(within(toolbar()).getByRole('button', { name: 'Show PR details' }));
      // The view starts where the toolbar and the strip end, and the host log gets the facts of the layout.
      await waitFor(() => expect(last().bounds.y).toBe(248));
      expect(last().diag).toMatchObject({ slotTop: 248, wrapBottom: 248, stripOpen: true, stripHeight: 120 });
    } finally { spy.mockRestore(); }
  });
  // @req FR:reactor/app/pane.layout.keep
  it('restores the saved pane on launch', async () => {
    const r = await show(rig({ saved: { pane: { open: true, width: 600, url: URL1 } } }));
    expect(toolbar()).toBeInTheDocument();
    await waitFor(() => expect(r.h.open).toHaveBeenCalledWith(URL1));
  });
  // @req FR:reactor/app/pane.layer
  // @req FR:reactor/app/pane.layer.region
  it('keeps the pane in view while a modal dialog or a flyout is open', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await waitFor(() => expect(r.command.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'bounds', bounds: expect.any(Object) }));
    r.command.mockClear();
    const d = document.createElement('div');
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    document.body.appendChild(d);
    await new Promise((f) => setTimeout(f, 50));
    expect(r.command).not.toHaveBeenCalledWith({ type: 'bounds', bounds: null });
    d.remove();
    // A key the pane view forwards goes through the same map: Esc returns focus to the active row.
    await r.push({ type: 'key', key: 'Escape', meta: false, ctrl: false, shift: false });
    expect(within(rowOf(1)).getByRole('link', { name: '1' })).toHaveFocus();
  });
  // @req FR:reactor/app/pane.layer.region
  it('ends the layer regions where the pane starts, and frees the strip when the pane closes', async () => {
    const user = userEvent.setup();
    wide(1440);
    await show(rig({ saved: { pane: { open: true, width: 600 } } as PageState }));
    const shell = document.querySelector('.rx-shell') as HTMLElement;
    await waitFor(() => expect(shell.style.getPropertyValue('--rx-pane-w')).toBe('600px'));
    expect(screen.getByTestId('layer-root').parentElement).toBe(shell);
    expect(screen.getByTestId('flyout-root').closest('.rx-work')).not.toBeNull();
    await user.keyboard('{Meta>}\\{/Meta}');
    await waitFor(() => expect(shell.style.getPropertyValue('--rx-pane-w')).toBe('0px'));
  });
});

describe('pane layers of the app', () => {
  /**
   * Fluent dialogs, menus, popovers, and tooltips mount in the region beside the pane, never over it.
   * @req FR:reactor/app/pane.layer.region
   */
  it('mounts a Fluent dialog and a tooltip in the layer region', async () => {
    const { Dialog, DialogSurface, DialogBody, DialogTitle, Tooltip } = await import('../src/genesis');
    const user = userEvent.setup();
    function Page({ dialog }: { dialog: boolean }) {
      const p = usePane({ host: { pane: { command: () => undefined, onState: () => () => undefined }, open: () => undefined } as unknown as QueueHost, saved: { open: true }, save: () => undefined, ready: true, rows: [] });
      return p.wrap(<><Tooltip content="Tip" relationship="label"><button type="button">Hover</button></Tooltip>{dialog && <Dialog open modalType="modal"><DialogSurface><DialogBody><DialogTitle>Sheet</DialogTitle></DialogBody></DialogSurface></Dialog>}</>);
    }
    render(<Page dialog />);
    const layer = screen.getByTestId('layer-root');
    await waitFor(() => expect(layer).toContainElement(screen.getByRole('dialog', { hidden: true })));
    cleanup();
    render(<Page dialog={false} />);
    await user.hover(screen.getByText('Hover'));
    await waitFor(() => expect(screen.getByTestId('layer-root')).toContainElement(screen.getByRole('tooltip', { hidden: true })));
    cleanup();
  });
});

describe('the Chat tab', () => {
  const mkHost = (command: ReturnType<typeof vi.fn>) => ({ pane: { command, onState: () => () => undefined }, open: () => undefined } as unknown as QueueHost);
  function Page({ host, want, enabled = true, url = URL1 }: { host: QueueHost; want?: { n: number; key: string } | null; enabled?: boolean; url?: string }) {
    const p = usePane({ host, saved: { open: true, url }, save: () => undefined, ready: true, rows: [], chat: { enabled, want, render: (key, close, hdr) => <section aria-label={`Chat of ${key}`} data-has-header={!!hdr}><button type="button" onClick={close}>Close chat</button></section> } });
    return p.wrap(<div>board</div>);
  }
  /** @req FR:reactor/chat/tab.pane @req FR:reactor/chat/tab.pane.keep */
  it('always offers PR and Chat tabs, starts on PR, and shows the agent of the pane PR only when the owner asks', async () => {
    const user = userEvent.setup();
    const command = vi.fn();
    render(<Page host={mkHost(command)} />);
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((x) => x.textContent)).toEqual(['PR', 'Chat']);
    expect(screen.getByRole('tab', { name: 'PR' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('region', { name: /Chat of/ })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Chat' }));
    expect(await screen.findByRole('region', { name: 'Chat of acme/app#1' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Chat' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('board')).toBeInTheDocument();
    await waitFor(() => expect(command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: null }));
    await user.click(screen.getByRole('tab', { name: 'PR' }));
    expect(screen.queryByRole('region', { name: /Chat of/ })).toBeNull();
    expect(command).toHaveBeenCalledWith({ type: 'tab', tab: 'pr' });
  });
  /** @req FR:reactor/chat/presence.toggle */
  it('puts the presence of the agent on the Chat tab as a badge with a tooltip, and has no chip in the bar', async () => {
    const chat = { presence: vi.fn(async () => 'available' as const) } as never;
    const row = { repo: 'acme/app', number: 1, url: URL1, title: 'T', group: 'review', collection: 'Core', detail: {} } as never;
    function P() {
      const p = usePane({ host: mkHost(vi.fn()), saved: { open: true, url: URL1 }, save: () => undefined, ready: true, rows: [row], chat: { enabled: true, host: chat, render: (key) => <section aria-label={`Chat of ${key}`} /> } });
      return p.wrap(<div>board</div>);
    }
    render(<P />);
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Chat' })).toHaveAttribute('title', 'app 1 agent · Available'));
    const tab = screen.getByRole('tab', { name: 'Chat' });
    expect(tab.querySelector('[data-testid="chat-presence"]')).toHaveAttribute('data-state', 'available');
    expect(screen.queryByRole('button', { name: /^app 1 agent, / })).toBeNull();
  });
  /** @req FR:reactor/chat/notify.reply */
  it('shows a note anchored to the Chat tab when the agent replied, opens the chat on click, and closes on Esc', async () => {
    const user = userEvent.setup();
    const reply = vi.fn(async () => ({ id: 'm1', text: 'All fixed.' }));
    const chat = { presence: vi.fn(async () => 'available' as const), reply } as never;
    const row = { repo: 'acme/app', number: 1, url: URL1, title: 'T', group: 'review', collection: 'Core', detail: {} } as never;
    function P() {
      const p = usePane({ host: mkHost(vi.fn()), saved: { open: true, url: URL1 }, save: () => undefined, ready: true, rows: [row], chat: { enabled: true, host: chat, render: (key) => <section aria-label={`Chat of ${key}`} /> } });
      return p.wrap(<div>board</div>);
    }
    render(<P />);
    const note = await screen.findByRole('dialog', { name: 'app 1 agent replied' });
    expect(note).toHaveTextContent('All fixed.');
    // A card the pane header opens mounts in the pane layer that spans the window, not in the clipped layer beside the pane. @req FR:reactor/app/pane.layer.header
    expect(screen.getByTestId('layer-pane-root')).toContainElement(note);
    expect(screen.getByTestId('layer-root')).not.toContainElement(note);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'app 1 agent replied' })).toBeNull());
  });
  /** @req FR:reactor/chat/tab.pane */
  it('switches to Chat when something asks for it, and Close returns to the PR tab', async () => {
    const user = userEvent.setup();
    const command = vi.fn();
    const host = mkHost(command);
    const { rerender } = render(<Page host={host} />);
    rerender(<Page host={host} want={{ n: 1, key: 'acme/app#1' }} />);
    expect(await screen.findByRole('region', { name: 'Chat of acme/app#1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('region', { name: /Chat of/ })).toBeNull();
    expect(screen.getByRole('tab', { name: 'PR' })).toHaveAttribute('aria-selected', 'true');
  });
  /** @req FR:reactor/chat/tab.pr.top */
  it('keeps the PR top bar while Chat shows, and swaps only the address row for the header of the chat', async () => {
    const user = userEvent.setup();
    render(<Page host={mkHost(vi.fn())} />);
    expect(await screen.findByRole('group', { name: 'Address' }).catch(() => screen.findByRole('toolbar'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Chat' }));
    const section = await screen.findByRole('region', { name: 'Chat of acme/app#1' });
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Chat' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.getByTestId('chat-header-host')).toBeInTheDocument();
    await waitFor(() => expect(section).toHaveAttribute('data-has-header', 'true'));
  });
  /** @req FR:reactor/chat/tab.landing */
  it('lands on the PR tab when another PR opens, and on Chat only when the entry asks for it', async () => {
    const user = userEvent.setup();
    const host = mkHost(vi.fn());
    const { rerender } = render(<Page host={host} />);
    await user.click(await screen.findByRole('tab', { name: 'Chat' }));
    expect(await screen.findByRole('region', { name: 'Chat of acme/app#1' })).toBeInTheDocument();
    rerender(<Page host={host} url="https://github.com/acme/app/pull/2" />);
    await waitFor(() => expect(screen.queryByRole('region', { name: /Chat of/ })).toBeNull());
    expect(screen.getByRole('tab', { name: 'PR' })).toHaveAttribute('aria-selected', 'true');
    rerender(<Page host={host} url="https://github.com/acme/app/pull/2" want={{ n: 1, key: 'acme/app#2' }} />);
    expect(await screen.findByRole('region', { name: 'Chat of acme/app#2' })).toBeInTheDocument();
    rerender(<Page host={host} url="https://github.com/acme/app/pull/3" want={{ n: 1, key: 'acme/app#2' }} />);
    await waitFor(() => expect(screen.queryByRole('region', { name: /Chat of/ })).toBeNull());
  });
  /** @req FR:reactor/chat/tab.pane */
  it('shows no Chat tab when the host has no chat or the page is not a PR', async () => {
    render(<Page host={mkHost(vi.fn())} enabled={false} />);
    await waitFor(() => expect(screen.getByTestId('pane-dock')).toBeInTheDocument());
    expect(screen.queryByRole('tab', { name: 'Chat' })).toBeNull();
    cleanup();
    render(<Page host={mkHost(vi.fn())} url="https://example.com/x" />);
    await waitFor(() => expect(screen.getByTestId('pane-dock')).toBeInTheDocument());
    expect(screen.queryByRole('tab', { name: 'Chat' })).toBeNull();
  });
});

describe('a PR that is not on the board', () => {
  /** @req FR:reactor/board-page/settings.pr.open.plain */
  it('opens as a plain page with no stale note when asked, and as a board PR with the note otherwise', async () => {
    const URL9 = 'https://github.com/acme/app/pull/9';
    const host = { pane: { command: () => undefined, onState: () => () => undefined }, open: vi.fn() } as unknown as QueueHost;
    function Page({ plain }: { plain: boolean }) {
      const [saved, setSaved] = useState<NonNullable<PageState['pane']>>({});
      const p = usePane({ host, saved, save: setSaved, ready: true, rows: [mk(1)] });
      return p.wrap(<button type="button" onClick={() => p.openUrl(URL9, plain ? { plain: true } : undefined)}>Open</button>);
    }
    const user = userEvent.setup();
    render(<Page plain />);
    await user.click(await screen.findByRole('button', { name: 'Open' }));
    await waitFor(() => expect(host.open).toHaveBeenCalledWith(URL9));
    expect(screen.queryByText('This PR is no longer in the list.')).toBeNull();
    cleanup();
    render(<Page plain={false} />);
    await user.click(await screen.findByRole('button', { name: 'Open' }));
    expect(await screen.findByText('This PR is no longer in the list.')).toBeInTheDocument();
  });
});

describe('pane tabs', () => {
  // @req FR:reactor/app/pane.server.tabs
  it('shows PR and Server tabs in the toolbar only while the PR has a server, and sends the tab clicked', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    expect(within(toolbar()).queryByRole('tab')).toBeNull();
    await r.push(state({ tabs: { active: 'pr', server: 'http://localhost:4100' } }));
    const tabs = within(toolbar()).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['PR', 'Server']);
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(within(toolbar()).getByRole('tablist').closest('.rx-tb')).not.toBeNull();
    await user.click(tabs[1]!);
    expect(r.command).toHaveBeenCalledWith({ type: 'tab', tab: 'server' });
    await r.push(state({ tabs: { active: 'server', server: 'http://localhost:4100' } }));
    expect(within(toolbar()).getAllByRole('tab').map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    await r.push(state({}));
    expect(within(toolbar()).queryByRole('tab')).toBeNull();
  });
  // @req FR:reactor/app/pane.server.bar
  it('keeps the PR header on the Server tab, adds an editable address bar under it, and acts on the tab shown', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    const SERVER = 'http://localhost:4100/app';
    await r.push(state({ url: URL1, tabs: { active: 'pr', server: 'http://localhost:4100', } }));
    expect(screen.getByRole('textbox', { name: 'Address' })).toBeInTheDocument();
    await r.push(state({ url: SERVER, tabs: { active: 'server', server: 'http://localhost:4100' }, prUrl: URL1, serverUrl: SERVER }));
    // The header still names the PR, and the row stays marked.
    expect(within(toolbar()).getByRole('tab', { name: 'Server' })).toHaveAttribute('aria-selected', 'true');
    expect(rowOf(1)).toHaveAttribute('data-active');
    const bar = screen.getByRole('textbox', { name: 'Address' }) as HTMLInputElement;
    expect(bar.value).toBe('localhost:4100/app');
    expect(toolbar().closest('.rx-tb-wrap')!.contains(bar)).toBe(true);
    await user.click(bar);
    await user.clear(bar);
    await user.type(bar, 'http://localhost:4100/other{Enter}');
    expect(r.command).toHaveBeenCalledWith({ type: 'go', url: 'http://localhost:4100/other' });
    await user.click(within(toolbar()).getByRole('button', { name: 'Open in default browser' }));
    expect(r.command).toHaveBeenLastCalledWith({ type: 'external' });
  });
  // @req FR:reactor/app/pane.loading
  it('shows a loading screen from the moment a page starts to load, and removes it when the page has loaded or failed', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    expect(screen.queryByRole('status', { name: 'Loading the page' })).toBeNull();
    await r.push(state({ load: 'loading' }));
    expect(screen.getByRole('status', { name: 'Loading the page' })).toBeInTheDocument();
    await r.push(state({ load: 'loaded' }));
    expect(screen.queryByRole('status', { name: 'Loading the page' })).toBeNull();
    await r.push(state({ load: 'loading' }));
    await r.push(state({ load: 'failed' }));
    expect(screen.queryByRole('status', { name: 'Loading the page' })).toBeNull();
  });
});

