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
    expect(names).toEqual(['Back', 'Forward', 'Core', 'app', 'Copy link: #1 Title 1', 'Open in default browser', 'More']);
    expect(within(toolbar()).queryByRole('button', { name: 'Close pane' })).toBeNull();
    // Reload lives in the native menu, so the toolbar has no button for it. @req FR:reactor/app/pane.toolbar.menu.reload
    expect(within(toolbar()).queryByRole('button', { name: 'Reload' })).toBeNull();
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
    expect(r.h.open).toHaveBeenLastCalledWith(URL1, { external: true });
  });
  // @req FR:reactor/app/pane.toolbar.address
  // @req FR:reactor/app/pane.toolbar.chip
  it('shows the address as chips: collection, repo, then the PR number and title', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await r.push(state({ title: 'Page title by octocat · Pull Request #1 · acme/app' }));
    const addr = within(toolbar()).getByRole('group', { name: 'Address' });
    expect(addr.querySelector('.rx-gh')).not.toBeNull();
    const chips = [...addr.querySelectorAll('.rx-cr')].map((c) => c.getAttribute('data-kind'));
    expect(chips).toEqual(['collection', 'repo', 'pr']);
    expect(within(addr).getByText('Core')).toBeInTheDocument();
    const pr = addr.querySelector('[data-kind=pr]')!;
    expect(pr).toHaveTextContent('#1');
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
    expect(write).toHaveBeenCalledWith(URL1);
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
    await user.click(screen.getByRole('button', { name: 'Open in browser' }));
    expect(r.h.open).toHaveBeenCalledWith(URL1, { external: true });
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
  // @req FR:reactor/app/pane.layout.keep
  it('restores the saved pane on launch', async () => {
    const r = await show(rig({ saved: { pane: { open: true, width: 600, url: URL1 } } }));
    expect(toolbar()).toBeInTheDocument();
    await waitFor(() => expect(r.h.open).toHaveBeenCalledWith(URL1));
  });
  // @req FR:reactor/app/pane.layer
  it('hides the pane while a modal dialog is open, and shows it again when it closes', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    const d = document.createElement('div');
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    document.body.appendChild(d);
    await waitFor(() => expect(r.command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: null }));
    d.remove();
    await waitFor(() => expect(r.command.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'bounds', bounds: expect.any(Object) }));
  });
  // @req FR:reactor/app/pane.layer.flyout
  it('keeps the pane for a flyout clear of it, and hides it only while a flyout overlaps it', async () => {
    const user = userEvent.setup();
    const at = (x: number, w: number) => ({ x, y: 40, left: x, top: 40, width: w, height: 600, right: x + w, bottom: 640, toJSON: () => ({}) });
    const fly = document.createElement('div');
    fly.setAttribute('role', 'dialog');
    let flyX = 60;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return this === fly ? at(flyX, 340) as DOMRect : at(720, 700) as DOMRect; });
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await waitFor(() => expect(r.command).toHaveBeenCalledWith({ type: 'bounds', bounds: { x: 720, y: 40, width: 700, height: 600 } }));
    r.command.mockClear();
    document.body.appendChild(fly);
    await new Promise((f) => setTimeout(f, 50));
    expect(r.command).not.toHaveBeenCalledWith({ type: 'bounds', bounds: null });
    fly.remove();
    flyX = 600;
    document.body.appendChild(fly);
    await waitFor(() => expect(r.command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: null }));
    fly.remove();
    await waitFor(() => expect(r.command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: { x: 720, y: 40, width: 700, height: 600 } }));
    vi.restoreAllMocks();
  });
  /**
   * @req FR:reactor/app/host.bridge.pane
   * @req FR:reactor/app/pane.bounds.track
   */
  it('reports the pane slot bounds to the shell, and again when the slot moves', async () => {
    const user = userEvent.setup();
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 720, y: 40, left: 720, top: 40, width: 720, height: 700, right: 1440, bottom: 740, toJSON: () => ({}) });
    const r = await show();
    await user.click(within(rowOf(1)).getByRole('link', { name: '1' }));
    await waitFor(() => expect(r.command).toHaveBeenCalledWith({ type: 'bounds', bounds: { x: 720, y: 40, width: 720, height: 700 } }));
    rect.mockRestore();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 400, y: 40, left: 400, top: 40, width: 1040, height: 700, right: 1440, bottom: 740, toJSON: () => ({}) });
    await waitFor(() => expect(r.command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: { x: 400, y: 40, width: 1040, height: 700 } }));
    vi.restoreAllMocks();
  });
  // @req FR:reactor/app/pane.empty
  // @req FR:reactor/app/pane.empty.next
  it('shows an empty state with a button that loads the first PR', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ rows: [mk(7)], saved: { pane: { open: true } } }));
    expect(screen.getByText('Select a PR to read it here')).toBeInTheDocument();
    expect(screen.getByText('Select a PR number, or press Enter on a row.')).toBeInTheDocument();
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
    expect(screen.getByText('Reactor blocked evil.example. Allow it to load this page.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open in browser' }));
    expect(r.h.open).toHaveBeenLastCalledWith(URL1, { external: true });
    await r.push(state({ notice: { kind: 'error' } }));
    expect(screen.getByText("Could not reach GitHub. Check your network, then select Retry.")).toBeInTheDocument();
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

describe('pane layers of the app', () => {
  /**
   * Fluent dialogs mark themselves modal, so they hide the pane; the capacity popover does not.
   * @req FR:reactor/app/pane.layer
   * @req FR:reactor/app/pane.layer.flyout
   */
  it('reads a Fluent dialog as modal and the capacity popover as a flyout', async () => {
    const { Dialog, DialogSurface, DialogBody, DialogTitle } = await import('../src/genesis');
    const { Pop } = await import('../src/pop');
    const { layersOf } = await import('../src/pane');
    render(<><Dialog open modalType="modal"><DialogSurface><DialogBody><DialogTitle>Sheet</DialogTitle></DialogBody></DialogSurface></Dialog><Dialog open modalType="alert"><DialogSurface><DialogBody><DialogTitle>Ask</DialogTitle></DialogBody></DialogSurface></Dialog><Pop role="dialog" label="Capacity" className="rx-fly" anchor={null} onClose={() => undefined}>x</Pop></>);
    await waitFor(() => expect(layersOf(document).map((l) => l.modal).sort()).toEqual([false, true, true]));
    cleanup();
  });
});
