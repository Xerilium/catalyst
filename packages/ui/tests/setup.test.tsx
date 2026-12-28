import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { a11yFaults } from './a11y';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueHost, SetupId, SetupItem, SetupView } from '../src';
import { SetupCard, SetupDialog, closeSetup, firstLine, needAction, openSetup } from '../src/SetupDialog';
import { AccountCard } from '../src/AccountCard';

vi.mock('@xterm/xterm', () => ({ Terminal: class { cols = 80; rows = 24; open() {} write() {} onData() {} dispose() {} focus() {} resize() {} attachCustomKeyEventHandler() {} } }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

const IDS: SetupId[] = ['git', 'node', 'gh', 'claude', 'github-auth', 'claude-auth', 'catalyst'];
const item = (id: SetupId, o: Partial<SetupItem> = {}): SetupItem => ({ id, state: 'ready', actual: 'ready', needs: [], purpose: 'board', reason: '', skipped: false, ...o });
const view = (over: Partial<Record<SetupId, Partial<SetupItem>>> = {}, extra: Partial<SetupView> = {}): SetupView => {
  const items = IDS.map((id) => item(id, over[id]));
  return { platform: 'darwin', offline: false, items, ready: items.filter((i) => i.state === 'ready').length, done: items.every((i) => i.state === 'ready' || i.state === 'skipped'), ...extra };
};
const missing = (id: SetupId, command: string, source = 'Homebrew'): Partial<SetupItem> => ({ state: 'missing', actual: 'missing', install: { command, source, channel: 'brew', page: 'https://cli.github.com' }, reason: 'x' });

function rig(v: SetupView) {
  let cur = v;
  const h = {
    open: vi.fn(),
    setup: vi.fn(async () => cur),
    setupRecheck: vi.fn(async () => cur),
    setupSkip: vi.fn(async (id: SetupId, on: boolean) => { cur = { ...cur, items: cur.items.map((i) => (i.id === id ? { ...i, skipped: on, state: on ? 'skipped' : i.actual } : i)) }; cur.done = cur.items.every((i) => i.state === 'ready' || i.state === 'skipped'); return cur; }),
    setupInstall: vi.fn(async () => cur),
    setupSignin: vi.fn(async () => cur),
    setupStop: vi.fn(async () => undefined),
    setupStep: vi.fn(async () => undefined),
    setupOption: vi.fn(async () => cur),
    onSetupOut: vi.fn(() => () => undefined),
    setupInput: vi.fn(async () => undefined),
    setupResize: vi.fn(async () => undefined),
  };
  return { h: h as unknown as QueueHost, spy: h, set: (n: SetupView) => { cur = n; } };
}
afterEach(() => { cleanup(); closeSetup(); });

const footOf = (d: HTMLElement) => d.querySelector('.rx-setup-foot') as HTMLElement;
const footBtn = (d: HTMLElement, name: string | RegExp) => within(footOf(d)).getByRole('button', { name });

const dialog = async () => { await screen.findByRole('dialog', { name: 'Set up Reactor' }); await waitFor(() => expect(screen.queryByText('Reactor checks this computer.')).toBeNull()); return screen.getByRole('dialog', { name: 'Set up Reactor' }); };
const nameOf = (d: HTMLElement) => d.querySelector('h1')?.textContent ?? '';
const signin = (o: Partial<SetupItem> = {}): Partial<SetupItem> => ({ state: 'needs-signin', actual: 'needs-signin', reason: 'x', ...o });

describe('setup screens', () => {
  // @req FR:reactor/board-page/look.a11y
  it('names every control of the setup dialog', async () => {
    const r = rig(view({ claude: missing('claude', 'brew install claude') }));
    render(<SetupDialog host={r.h} />);
    await dialog();
    expect(a11yFaults()).toEqual([]);
  });
  // @req FR:reactor/setup/wizard.need.none
  // @req FR:reactor/setup/first.open.none
  it('opens no screen when every need is ready or skipped', async () => {
    const r = rig(view({ claude: { state: 'skipped', actual: 'missing', skipped: true } }));
    render(<SetupDialog host={r.h} />);
    await waitFor(() => expect(r.spy.setup).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  // @req FR:reactor/setup/wizard.need
  // @req FR:reactor/setup/wizard.need.one
  // @req FR:reactor/setup/wizard.start
  it('shows one screen for the first need that is not ready, with its name, line, state mark and one main button', async () => {
    const r = rig(view({ claude: missing('claude', 'brew install claude'), 'github-auth': signin() }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(nameOf(d)).toBe('Claude Code');
    expect(within(d).getByText('Needs install')).toBeTruthy();
    expect(within(d).getByText('Claude Code is not installed. Reactor installs it from Homebrew. The board works without it.')).toBeTruthy();
    expect(d.querySelectorAll('.rx-sm').length).toBe(1);
    expect(within(footOf(d)).getAllByRole('button').filter((b) => (b as HTMLElement).hasAttribute('data-primary'))).toHaveLength(1);
    expect(within(d).queryByRole('list')).toBeNull();
    expect(within(d).queryByText('GitHub')).toBeNull();
  });
  // @req FR:reactor/setup/wizard.words
  it('names each need by its product name, with none of the words auth, item, path, or token', async () => {
    for (const [o, name] of [[{ git: missing('git', 'x') }, 'Git'], [{ gh: missing('gh', 'x') }, 'GitHub CLI'], [{ 'github-auth': signin() }, 'GitHub'], [{ 'claude-auth': signin() }, 'Claude Code']] as const) {
      const r = rig(view(o as never));
      render(<SetupDialog host={r.h} />);
      const d = await dialog();
      expect(nameOf(d)).toBe(name);
      expect(d.textContent).not.toMatch(/\b(auth|item|path|token)\b/i);
      cleanup(); closeSetup();
    }
  });
  // @req FR:reactor/setup/wizard.main.command
  // @req FR:reactor/setup/install.confirm.one
  // @req FR:reactor/setup/install.confirm
  it('shows the command of its own tool only, and one click starts one install', async () => {
    const user = userEvent.setup();
    const r = rig(view({ node: missing('node', 'brew install node'), gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('brew install node')).toBeTruthy();
    expect(within(d).queryByText('brew install gh')).toBeNull();
    expect(within(d).getAllByRole('button', { name: /^Install / })).toHaveLength(1);
    expect(r.spy.setupInstall).not.toHaveBeenCalled();
    await user.click(footBtn(d, 'Install Node'));
    expect(r.spy.setupInstall).toHaveBeenCalledTimes(1);
    expect(r.spy.setupInstall).toHaveBeenCalledWith('node');
  });
  // @req FR:reactor/setup/install.confirm.copy
  it('offers Copy command', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    expect(await screen.findByRole('button', { name: 'Copy command' })).toBeTruthy();
  });
  // @req FR:reactor/setup/wizard.need.auto
  it('moves to the next need by itself when the check shows the tool ready, with no click', async () => {
    const r = rig(view({ node: missing('node', 'brew install node'), claude: missing('claude', 'brew install claude') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(nameOf(d)).toBe('Node');
    r.set(view({ claude: missing('claude', 'brew install claude') }));
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(nameOf(screen.getByRole('dialog'))).toBe('Claude Code'));
  });
  // @req FR:reactor/setup/wizard.progress
  it('shows progress as one thin line with the count for assistive tools only, and no step list', async () => {
    const r = rig(view({ node: missing('node', 'x'), claude: missing('claude', 'x') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    const bar = within(d).getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuetext', '4 of 6 ready');
    expect(d.textContent).not.toMatch(/\bStep\b|of 6/);
    expect(d.querySelector('.rx-sp')).toBeNull();
  });
  // @req FR:reactor/setup/wizard.quiet
  it('shows no card, list, chip, or log, and keeps the terminal folded until it is opened', async () => {
    const run = { ...missing('claude', 'x'), session: { kind: 'install' as const, terminal: 'panel' as const, command: 'x' } };
    const r = rig(view({ claude: run }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.querySelector('.rx-card, .rx-chip, ol, ul')).toBeNull();
    const fold = within(d).getByRole('button', { name: 'Show terminal' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
  });
  // @req FR:reactor/setup/wizard.main.work
  it('spins the mark while an install runs, with no progress bar of its own and only Cancel', async () => {
    const user = userEvent.setup();
    const run = { ...missing('gh', 'brew install gh'), session: { kind: 'install' as const, terminal: 'panel' as const, command: 'brew install gh' } };
    const r = rig(view({ gh: run }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.querySelector('.rx-sm')).toHaveAttribute('data-ring', 'work');
    expect(within(d).getByText('Installing')).toBeTruthy();
    expect(within(d).getByText('Homebrew installs it. Type your Mac password in the terminal if asked.')).toBeTruthy();
    expect(within(d).getAllByRole('progressbar')).toHaveLength(1);
    await waitFor(() => expect(r.spy.onSetupOut).toHaveBeenCalledWith('gh', expect.any(Function)));
    await user.click(footBtn(d, 'Cancel'));
    expect(r.spy.setupStop).toHaveBeenCalledWith('gh');
  });
  // @req FR:reactor/setup/install.verify.path
  it('says Installed. Reactor needs to restart to see it, with Restart Reactor as the main button', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), restart: true } }));
    const restart = vi.fn(async () => undefined);
    (r.h as unknown as { setupRestart: unknown }).setupRestart = restart;
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('Installed. Reactor needs to restart to see it.')).toBeTruthy();
    expect(within(d).queryByRole('button', { name: /^Install / })).toBeNull();
    await user.click(footBtn(d, 'Restart Reactor'));
    expect(restart).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/setup/walk.dialog
  it('shows the Checking screen at once while the first check runs', async () => {
    let ok: (v: SetupView) => void = () => undefined;
    const r = rig(view({ claude: missing('claude', 'x') }));
    r.spy.setup.mockImplementationOnce(() => new Promise<SetupView>((res) => { ok = res; }));
    r.spy.setup.mockImplementationOnce(() => new Promise<SetupView>(() => undefined));
    render(<SetupDialog host={r.h} />);
    act(() => openSetup());
    expect(await screen.findByText('Setting up Reactor')).toBeTruthy();
    expect(screen.getByText('Reactor checks this computer.')).toBeTruthy();
    void ok;
  });
  // @req FR:reactor/setup/wizard.main
  it('runs the main button on Return, unless the focus is on another button', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install claude') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    await user.keyboard('{Enter}');
    expect(r.spy.setupInstall).toHaveBeenCalledWith('claude');
    r.spy.setupInstall.mockClear();
    within(d).getByRole('button', { name: 'Skip for now' }).focus();
    await user.keyboard('{Enter}');
    expect(r.spy.setupInstall).not.toHaveBeenCalled();
  });
  it('offers the Homebrew page and no install command while Homebrew is missing', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { state: 'missing', actual: 'missing', install: { command: '', source: 'Homebrew', channel: 'brew', channelMissing: 'brew', page: 'https://brew.sh' } } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(nameOf(d)).toBe('Homebrew');
    expect(within(d).getByText('Needs Homebrew')).toBeTruthy();
    expect(within(d).queryByText(/brew install/)).toBeNull();
    await user.click(footBtn(d, 'Open Homebrew page'));
    expect(r.spy.open).toHaveBeenCalledWith('https://brew.sh', { external: true });
  });
  it('starts a sign-in only on the click, and shows the terminal of GitHub open for its one-time code', async () => {
    const user = userEvent.setup();
    const r = rig(view({ 'github-auth': signin() }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('Needs sign-in')).toBeTruthy();
    expect(r.spy.setupSignin).not.toHaveBeenCalled();
    await user.click(footBtn(d, 'Sign in to GitHub'));
    expect(r.spy.setupSignin).toHaveBeenCalledWith('github-auth');
    const sess = { kind: 'signin' as const, terminal: 'panel' as const, command: 'gh auth login' };
    r.set(view({ 'github-auth': signin({ session: sess }) }));
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByText('Signing in')).toBeTruthy());
    expect(within(screen.getByRole('dialog')).getByText('Finish in your browser. Reactor continues by itself.')).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Show terminal' })).toHaveAttribute('aria-expanded', 'true');
  });
  // @req FR:reactor/setup/wizard.skip
  // @req FR:reactor/setup/skip.consequence
  it('offers one Skip for now on an optional need, says its cost, and skips with no confirm', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install claude'), 'claude-auth': signin() }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getAllByRole('button', { name: 'Skip for now' })).toHaveLength(1);
    await user.click(within(d).getByRole('button', { name: 'Skip for now' }));
    expect(r.spy.setupSkip).toHaveBeenCalledWith('claude', true);
    await waitFor(() => expect(nameOf(screen.getByRole('dialog'))).toBe('Claude Code'));
    expect(within(screen.getByRole('dialog')).getByText(/Sign in so Reactor can run AI actions\. The board works without it\./)).toBeTruthy();
  });
  // @req FR:reactor/setup/wizard.nav
  it('offers Back after a skip, which brings the skipped need back, and Close in the header', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install claude'), 'claude-auth': signin() }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).queryByRole('button', { name: 'Back' })).toBeNull();
    expect(within(d).getByRole('button', { name: 'Close' })).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: 'Skip for now' }));
    await user.click(await within(screen.getByRole('dialog')).findByRole('button', { name: 'Back' }));
    await waitFor(() => expect(r.spy.setupSkip).toHaveBeenCalledWith('claude', false));
    await waitFor(() => expect(nameOf(screen.getByRole('dialog'))).toBe('Claude Code'));
  });
  // @req FR:reactor/setup/offline.cannot
  it('holds an install with one offline line and offers Check again as the main button', async () => {
    const r = rig(view({ claude: missing('claude', 'brew install claude') }, { offline: true }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('Cannot do now')).toBeTruthy();
    expect(within(d).getByText('Reactor cannot reach the internet. Installs and sign-ins need it.')).toBeTruthy();
    expect(within(d).queryByRole('button', { name: /^Install / })).toBeNull();
    expect(footBtn(d, 'Check again')).toBeTruthy();
  });
  // @req FR:reactor/setup/install.verify.fail
  it('keeps a failed install on its screen with Did not finish, Details, and Try again', async () => {
    const user = userEvent.setup();
    const bad = { ...missing('claude', 'brew install claude'), session: { kind: 'install' as const, terminal: 'panel' as const, command: 'brew install claude', failed: 'exit 1' } };
    const r = rig(view({ claude: bad }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('Did not finish')).toBeTruthy();
    expect(within(d).getByText('The install did not finish. Try again or skip.')).toBeTruthy();
    expect(within(d).getByRole('button', { name: 'Details' })).toHaveAttribute('aria-expanded', 'false');
    await user.click(footBtn(d, 'Try again'));
    expect(r.spy.setupInstall).toHaveBeenCalledWith('claude');
  });
  // @req FR:reactor/setup/walk.a11y
  it('announces a state change once, with the product name and the state as text', async () => {
    const r = rig(view({ node: missing('node', 'x'), claude: missing('claude', 'x') }));
    render(<SetupDialog host={r.h} />);
    await dialog();
    r.set(view({ claude: missing('claude', 'x') }));
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Node: Ready'));
  });
  // @req FR:reactor/setup/wizard.done
  it('shows Reactor is ready for 600 ms when the last need is met, then closes', async () => {
    const r = rig(view({ claude: missing('claude', 'x') }));
    render(<SetupDialog host={r.h} />);
    await dialog();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      r.set(view());
      await act(async () => { fireEvent(window, new Event('focus')); await Promise.resolve(); await Promise.resolve(); });
      expect(screen.getByText('Reactor is ready')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(500); });
      expect(screen.getByText('Reactor is ready')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(150); });
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('checks again when the window gets the focus, with no Check again in the footer', async () => {
    const r = rig(view({ claude: missing('claude', 'x') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    const calls = r.spy.setup.mock.calls.length;
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(r.spy.setup.mock.calls.length).toBeGreaterThan(calls));
    expect(within(d).queryByRole('button', { name: 'Check again' })).toBeNull();
  });
  // @req FR:reactor/setup/wizard.start.settings
  it('opens on the first need when opened from Settings', async () => {
    const r = rig(view({ 'claude-auth': signin() }));
    render(<SetupDialog host={r.h} />);
    await dialog();
    closeSetup();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    openSetup();
    expect(nameOf(await dialog())).toBe('Claude Code');
  });
  // @req FR:reactor/setup/wizard.defaults.later
  it('never asks about repos, Catalyst, Autopilot, commands, or the cloud', async () => {
    const r = rig(view({ claude: missing('claude', 'x') }, {}));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.textContent).not.toMatch(/repos|Catalyst|Autopilot|commands|cloud/i);
  });
  it('words a missing tool by its name and the next action with no blame or error code', () => {
    expect(firstLine(item('gh', { state: 'missing', actual: 'missing', install: { command: 'brew install gh', source: 'Homebrew', channel: 'brew' } }))).toBe('GitHub CLI is not installed. Install it with Homebrew.');
    expect(firstLine(item('claude-auth', { state: 'needs-signin', actual: 'needs-signin', expired: true }))).toBe('Sign-in expired. Sign in again.');
    expect(firstLine(item('github-auth', { via: 'GITHUB_TOKEN' }))).toBe('Signed in with GITHUB_TOKEN.');
  });
  it('lists only rows that need action', () => {
    expect(needAction(view({ gh: missing('gh', 'x') })).map((i) => i.id)).toEqual(['gh']);
    expect(needAction(undefined)).toEqual([]);
  });
});

describe('setup gate', () => {
  // @req FR:reactor/setup/wizard.gate
  it('shows only the screen of the first required need, in the whole window, with no way out', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.hasAttribute('data-gate')).toBe(true);
    expect(nameOf(d)).toBe('GitHub CLI');
    expect(within(d).getByText('brew install gh')).toBeTruthy();
    expect(d.hasAttribute('data-rx-modal')).toBe(true);
  });
  // @req FR:reactor/setup/wizard.gate.noskip
  it('offers no Skip, Back, or Close while the gate shows', async () => {
    const r = rig(view({ node: missing('node', 'brew install node') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    for (const name of ['Skip for now', 'Back', 'Close']) expect(within(d).queryByRole('button', { name })).toBeNull();
    expect(footBtn(d, 'Install Node')).toBeTruthy();
  });
  // @req FR:reactor/setup/wizard.gate.optional
  it('does not gate the app for Claude Code or a sign-in', async () => {
    for (const o of [{ claude: missing('claude', 'x') }, { 'github-auth': signin() }, { 'claude-auth': signin() }]) {
      const r = rig(view(o));
      render(<SetupDialog host={r.h} />);
      const d = await dialog();
      expect(d.hasAttribute('data-gate')).toBe(false);
      expect(within(d).getByRole('button', { name: 'Close' })).toBeTruthy();
      cleanup(); closeSetup();
    }
  });
  // @req FR:reactor/setup/wizard.gate
  it('continues to the sheet by itself once every required tool is ready', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh'), 'github-auth': signin() }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.hasAttribute('data-gate')).toBe(true);
    r.set(view({ 'github-auth': signin() }));
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Set up Reactor' }).hasAttribute('data-gate')).toBe(false));
    expect(nameOf(screen.getByRole('dialog'))).toBe('GitHub');
  });
});


describe('setup card', () => {
  // @req FR:reactor/setup/repair.card
  // @req FR:reactor/setup/repair.card.summary
  it('lists each item with its state and Check again, and a summary', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupCard host={r.h} />);
    const card = await screen.findByRole('region', { name: 'Setup check' });
    await waitFor(() => expect(within(card).getByText('1 needs action')).toBeTruthy());
    expect(card.querySelectorAll('[data-id]')).toHaveLength(7);
    await user.click(within(card).getByRole('button', { name: 'Check again' }));
    expect(r.spy.setupRecheck).toHaveBeenCalled();
  });
  // @req FR:reactor/setup/repair.card.gate
  it('shows only while a required tool is missing, and hides when every required tool is ready', async () => {
    const none = rig(view({ claude: missing('claude', 'x') }));
    render(<SetupCard host={none.h} />);
    await waitFor(() => expect(none.spy.setup).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Setup check' })).toBeNull();
    cleanup();
    render(<SetupCard host={rig(view({ git: missing('git', 'x') })).h} />);
    expect(await screen.findByRole('region', { name: 'Setup check' })).toBeTruthy();
  });
  // @req FR:reactor/setup/repair.fix
  // @req FR:reactor/setup/skip.quiet
  // @req FR:reactor/setup/repair.card.open
  it('opens the dialog from Fix on the row, and keeps one calm line for skipped items', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: missing('gh', 'brew install gh'), claude: { state: 'skipped', actual: 'missing', skipped: true } }));
    render(<><SetupCard host={r.h} /><SetupDialog host={r.h} /></>);
    await waitFor(() => expect(screen.getByText('Skipped: Claude Code')).toBeTruthy());
    expect(r.spy.setupStep).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Fix' }));
    expect(r.spy.setupStep).toHaveBeenCalledWith('gh');
  });
});

describe('account sign out', () => {
  const acct = (source: 'gh' | null) => ({ source, picked: 'auto', order: ['env', 'gh'], sources: [{ id: 'env', label: 'GITHUB_TOKEN', has: false }, { id: 'gh', label: 'GitHub CLI', has: source === 'gh' }] });
  const host = (source: 'gh' | null) => ({ account: vi.fn(async () => acct(source)), pane: { command: vi.fn() } }) as unknown as QueueHost;
  // @req FR:reactor/board-page/settings.account.signout
  it('offers Sign out only while a GitHub sign-in is there', async () => {
    const user = userEvent.setup();
    const out = host(null);
    render(<AccountCard host={out} user="" onDone={() => undefined} />);
    await waitFor(() => expect((out.account as ReturnType<typeof vi.fn>)).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'More for account' }));
    expect(screen.getByRole('menuitem', { name: 'Sign out' }).getAttribute('aria-disabled')).toBe('true');
    cleanup();
    const inn = host('gh');
    render(<AccountCard host={inn} user="me" onDone={() => undefined} />);
    await waitFor(() => expect((inn.account as ReturnType<typeof vi.fn>)).toHaveBeenCalled());
    await user.click(await screen.findByRole('button', { name: 'More for account' }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Sign out' }).getAttribute('aria-disabled')).not.toBe('true'));
  });
});

/**
 * The Needs repos screen shows only when the sign-in reads no repo; the owner adds repos by name.
 * @req FR:reactor/setup/repos.screen
 */
describe('the Needs repos screen', () => {
  afterEach(() => { localStorage.clear(); });
  const withRepos = (repos?: SetupView['repos']) => view({}, repos ? { repos } : {});
  const rigRepos = (v: SetupView) => {
    const r = rig(v);
    (r.spy as unknown as Record<string, unknown>).setupRepos = vi.fn(async () => { r.set({ ...v, repos: { found: 2 } }); return { ...v, repos: { found: 2 } }; });
    return r;
  };
  it('opens when every need is met and the sign-in reads no repo, and asks for names', async () => {
    const r = rigRepos(withRepos({ found: 0 }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(nameOf(d)).toBe('Choose your repos');
    expect(d.textContent).toContain('Your GitHub account shows no repos. Add one by name.');
    expect(within(footOf(d)).getByRole('button', { name: 'Use 0 repos' })).toBeDisabled();
  });
  it('stays closed when the sign-in reads repos, or says nothing about them', async () => {
    for (const v of [withRepos({ found: 3 }), withRepos()]) {
      const r = rigRepos(v);
      render(<SetupDialog host={r.h} />);
      await waitFor(() => expect(r.spy.setup).toHaveBeenCalled());
      expect(screen.queryByRole('dialog')).toBeNull();
      cleanup();
    }
  });
  it('sends the names that were typed, once each, and closes when the host reads repos', async () => {
    const user = userEvent.setup();
    const r = rigRepos(withRepos({ found: 0 }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    await user.type(within(d).getByRole('textbox', { name: /repos/i }), 'acme/app, acme, acme/app');
    await user.click(within(footOf(d)).getByRole('button', { name: 'Use 2 repos' }));
    expect((r.spy as unknown as { setupRepos: ReturnType<typeof vi.fn> }).setupRepos).toHaveBeenCalledWith(['acme/app', 'acme']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
  });
  it('shows the plain reason when the host refuses a name, and keeps the screen', async () => {
    const user = userEvent.setup();
    const r = rigRepos(withRepos({ found: 0 }));
    (r.spy as unknown as { setupRepos: ReturnType<typeof vi.fn> }).setupRepos.mockRejectedValueOnce(new Error('"a b" is not a repo name'));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    await user.type(within(d).getByRole('textbox', { name: /repos/i }), 'acme/app');
    await user.click(within(footOf(d)).getByRole('button', { name: 'Use 1 repo' }));
    expect(await within(d).findByText('"a b" is not a repo name')).toBeInTheDocument();
  });
  it('says why when the read failed, and keeps Skip for now quiet on the next open', async () => {
    const user = userEvent.setup();
    const r = rigRepos(withRepos({ found: 0, error: 'GitHub is rate limited' }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.textContent).toContain('GitHub is rate limited');
    await user.click(within(footOf(d)).getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    cleanup();
    render(<SetupDialog host={r.h} />);
    await waitFor(() => expect(r.spy.setup.mock.calls.length).toBeGreaterThan(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
