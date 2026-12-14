import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupId, PageState, QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type PaneEvent, type PaneState, type QueueHost } from '../src';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const mk = (n: number, group: GroupId = 'review', over: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, project: 'Core', group,
  detail: { subject: `Subject ${n}` }, ...over,
});
const list = (rows: QueueRow[], over: Partial<QueueList> = {}): QueueList => ({ v: 1, at: new Date(NOW).toISOString(), rows, pendingLive: [], stalled: 0, hidden: 0, projects: [], ...over } as QueueList);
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
  await screen.findByRole('heading', { level: 1 });
  return r;
};
const rowOf = (n: number) => screen.getByRole('link', { name: String(n) }).closest('li') as HTMLElement;
const toolbar = () => screen.getByRole('toolbar', { name: 'PR pane' });
const state = (over: Partial<PaneState>): PaneEvent => ({ type: 'state', state: { ...idle, url: URL1, ...over } });
const wide = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); fireEvent(window, new Event('resize')); };

// The chip bar shows while the sidebar is hidden.
beforeEach(() => { localStorage.setItem('reactor.sidebar', JSON.stringify({ hidden: true, width: 208 })); wide(1440); });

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
  // @req FR:reactor/app/pane.load.footer
  it('loads footer links the same way', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ pending: [URL1] }));
    await user.click(within(document.querySelector('.rx-foot') as HTMLElement).getByRole('link', { name: '1' }));
    expect(r.h.open).toHaveBeenCalledWith(URL1);
    expect(toolbar()).toBeInTheDocument();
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
    const names = within(toolbar()).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Back', 'Forward', 'Reload', 'Open in default browser', 'More', 'Close pane']);
    expect(within(toolbar()).getByRole('button', { name: 'Back' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(toolbar()).getByRole('button', { name: 'Forward' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'forward' });
    await user.click(within(toolbar()).getByRole('button', { name: 'Reload' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'reload' });
    expect(screen.queryByRole('progressbar')).toBeNull();
    await r.push(state({ loading: true, canBack: true }));
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    await user.click(within(toolbar()).getByRole('button', { name: 'Stop' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'stop' });
    await user.click(within(toolbar()).getByRole('button', { name: 'Back' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'back' });
    await user.click(within(toolbar()).getByRole('button', { name: 'Open in default browser' }));
    expect(r.h.open).toHaveBeenLastCalledWith(URL1, { external: true });
  });
  // @req FR:reactor/app/pane.toolbar.address
  // @req FR:reactor/app/pane.toolbar.chip
  it('shows the address read-only with the host and a chip for the PR', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    const addr = within(toolbar()).getByLabelText('Address');
    expect(addr).toHaveTextContent('github.com/acme/app/pull/1');
    expect(addr.querySelector('[data-part=host]')).toHaveTextContent('github.com');
    expect(addr.querySelector('[data-part=path]')).toHaveTextContent('/acme/app/pull/1');
    expect(within(toolbar()).queryByRole('textbox')).toBeNull();
    expect(within(toolbar()).getByText('app #1')).toBeInTheDocument();
  });
  // @req FR:reactor/app/pane.toolbar.menu
  // @req FR:reactor/app/pane.session.clear
  it('offers copy, zoom, find, and sign out in the menu', async () => {
    const user = userEvent.setup();
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    const menu = async (name: string) => { await user.click(within(toolbar()).getByRole('button', { name: 'More' })); await user.click(await screen.findByRole('menuitem', { name })); };
    await menu('Copy link');
    expect(write).toHaveBeenCalledWith(URL1);
    await menu('Zoom in');
    expect(r.command).toHaveBeenCalledWith({ type: 'zoom', value: 'in' });
    await menu('Zoom out');
    expect(r.command).toHaveBeenCalledWith({ type: 'zoom', value: 'out' });
    await menu('Reset zoom');
    expect(r.command).toHaveBeenCalledWith({ type: 'zoom', value: 'reset' });
    await menu('Find in page');
    await user.type(screen.getByRole('searchbox', { name: 'Find in page' }), 'bug{Enter}');
    expect(r.command).toHaveBeenCalledWith({ type: 'find', text: 'bug', forward: true });
    await menu('Sign out');
    expect(r.command).toHaveBeenCalledWith({ type: 'clear' });
  });
  // @req FR:reactor/app/pane.layout.divider
  it('gives a divider that resizes by key and resets on double-click', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    const sep = screen.getByRole('separator', { name: 'Resize pane' });
    expect(sep).toHaveAttribute('aria-valuenow', '48');
    await user.click(sep);
    await user.keyboard('{ArrowLeft}');
    expect(Number(sep.getAttribute('aria-valuenow'))).toBeGreaterThan(48);
    await user.keyboard('{Home}');
    expect(sep).toHaveAttribute('aria-valuenow', '29');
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
  it('collapses on Close and Cmd+\\, reopens with the address, and saves open, width, and address', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    expect(r.saved.at(-1)?.pane).toMatchObject({ open: true, url: URL1 });
    await user.click(within(toolbar()).getByRole('button', { name: 'Close pane' }));
    expect(screen.queryByRole('toolbar', { name: 'PR pane' })).toBeNull();
    expect(r.saved.at(-1)?.pane).toMatchObject({ open: false, url: URL1 });
    fireEvent.keyDown(document.body, { key: '\\', metaKey: true });
    expect(toolbar()).toBeInTheDocument();
    expect(r.saved.at(-1)?.pane).toMatchObject({ open: true, url: URL1 });
    fireEvent.keyDown(document.body, { key: '\\', metaKey: true });
    expect(screen.queryByRole('toolbar', { name: 'PR pane' })).toBeNull();
  });
  // @req FR:reactor/app/pane.layout.keep
  it('restores the saved pane on launch', async () => {
    const r = await show(rig({ saved: { pane: { open: true, width: 600, url: URL1 } } }));
    expect(toolbar()).toBeInTheDocument();
    await waitFor(() => expect(r.h.open).toHaveBeenCalledWith(URL1));
  });
  // @req FR:reactor/app/pane.layer
  it('hides the pane while a board dialog is open', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    const d = document.createElement('div');
    d.setAttribute('role', 'dialog');
    document.body.appendChild(d);
    await waitFor(() => expect(r.command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: null }));
    d.remove();
  });
  // @req FR:reactor/app/host.bridge.pane
  it('reports the pane slot bounds to the shell', async () => {
    const user = userEvent.setup();
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 720, y: 40, left: 720, top: 40, width: 720, height: 700, right: 1440, bottom: 740, toJSON: () => ({}) });
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await waitFor(() => expect(r.command).toHaveBeenCalledWith({ type: 'bounds', bounds: { x: 720, y: 40, width: 720, height: 700 } }));
    rect.mockRestore();
  });
  // @req FR:reactor/app/pane.empty
  // @req FR:reactor/app/pane.empty.next
  it('shows an empty state with a button that loads the first PR', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(7)], saved: { pane: { open: true } } }));
    expect(screen.getByText('Select a PR to read it here')).toBeInTheDocument();
    expect(screen.getByText('Click a PR number, or press Enter on a row.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open next: app #7' }));
    expect(r.h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/7');
  });
  /**
   * @req FR:reactor/app/pane.notice
   * @req FR:reactor/app/pane.notice.error
   * @req FR:reactor/app/pane.notice.blocked
   */
  it('shows one notice line for sign-in, blocked, failure, and a stale PR', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ notice: { kind: 'signin' } }));
    expect(screen.getByText('Sign in to GitHub once. Reactor remembers it.')).toBeInTheDocument();
    await r.push(state({ notice: { kind: 'blocked', host: 'evil.example' } }));
    expect(screen.getByText('Blocked: evil.example.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open in browser' }));
    expect(r.h.open).toHaveBeenLastCalledWith(URL1, { external: true });
    await r.push(state({ notice: { kind: 'error' } }));
    expect(screen.getByText("Can't reach GitHub.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'reload' });
    expect(screen.getAllByRole('button', { name: 'Open in browser' })).toHaveLength(1);
    await r.push({ type: 'state', state: { ...idle, url: 'https://github.com/acme/app/pull/99' } });
    expect(screen.getByText('This PR is no longer in the list.')).toBeInTheDocument();
  });
  // @req FR:reactor/app/pane.secure.auth
  // @req FR:reactor/app/pane.secure.auth.keep
  it('allows a blocked sign-in host once, keeps it in the page state, and sends it again at launch', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ notice: { kind: 'blocked', host: 'login.microsoftonline.com' } }));
    await user.click(screen.getByRole('button', { name: 'Allow login.microsoftonline.com' }));
    expect(r.command).toHaveBeenCalledWith({ type: 'allow', host: 'login.microsoftonline.com' });
    await waitFor(() => expect(r.saved.at(-1)?.pane?.hosts).toEqual(['login.microsoftonline.com']));
    cleanup();
    const again = await show(rig({ saved: { pane: { open: true, url: URL1, hosts: ['login.microsoftonline.com', 'sso.example.org'] } } }));
    await waitFor(() => expect(again.command).toHaveBeenCalledWith({ type: 'allow', host: 'sso.example.org' }));
    expect(again.command).toHaveBeenCalledWith({ type: 'allow', host: 'login.microsoftonline.com' });
  });
  // @req FR:reactor/app/pane.keys
  it('goes back and forward with Cmd+[ and Cmd+], and cycles focus with F6', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({}));
    fireEvent.keyDown(document.body, { key: '[', metaKey: true });
    expect(r.command).toHaveBeenCalledWith({ type: 'back' });
    fireEvent.keyDown(document.body, { key: ']', metaKey: true });
    expect(r.command).toHaveBeenCalledWith({ type: 'forward' });
    await user.keyboard('{F6}');
    expect(r.command).toHaveBeenCalledWith({ type: 'focus' });
    // A key the pane view forwards goes through the same map: Esc returns focus to the active row.
    await r.push({ type: 'key', key: 'Escape', meta: false, ctrl: false, shift: false });
    expect(within(rowOf(1)).getByRole('link', { name: '1' })).toHaveFocus();
  });
});
