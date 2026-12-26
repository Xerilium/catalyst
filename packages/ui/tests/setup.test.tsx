import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { a11yFaults } from './a11y';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueHost, SetupId, SetupItem, SetupView } from '../src';
import { SetupCard, SetupDialog, closeSetup, firstLine, needAction, openSetup, startStep } from '../src/SetupDialog';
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

/** The step in view as a screen reader reads it. */
const stepOf = (d: HTMLElement) => d.querySelector('.rx-sp [aria-current=step]')?.textContent ?? '';
const footBtn = (d: HTMLElement, name: string | RegExp) => within(d.querySelector('.rx-setup-foot') as HTMLElement).getByRole('button', { name });

describe('setup wizard', () => {
  const dialog = async () => { await screen.findByRole('dialog', { name: 'Set up Reactor' }); await waitFor(() => expect(document.querySelector('[aria-busy]')).toBeNull()); return screen.getByRole('dialog', { name: 'Set up Reactor' }); };
  const rowOf = (d: HTMLElement, id: string) => d.querySelector(`li[data-id=${id}]`) as HTMLElement;
  // @req FR:reactor/board-page/look.a11y
  it('names every control of the setup dialog', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    await dialog();
    expect(a11yFaults()).toEqual([]);
  });
  // @req FR:reactor/setup/first.open
  it('opens on the first open when step 1 is not complete, on step 1 of 3', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(stepOf(d)).toBe('Step 1 of 3: Install');
    expect(within(d).queryByText(/of 7/)).toBeNull();
  });
  // @req FR:reactor/setup/first.open.none
  it('does not open when steps 1 and 2 are complete', async () => {
    const r = rig(view());
    render(<SetupDialog host={r.h} />);
    await waitFor(() => expect(r.spy.setup).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  // @req FR:reactor/setup/wizard.start
  it('starts on the first step that is not complete, and passes a complete step with no click', async () => {
    expect(startStep(view())).toBe(3);
    expect(startStep(view({ gh: missing('gh', 'x') }))).toBe(1);
    expect(startStep(view({ 'claude-auth': { state: 'needs-signin', actual: 'needs-signin' } }))).toBe(2);
    expect(startStep(view({ gh: { state: 'skipped', actual: 'missing', skipped: true } }))).toBe(3);
    const r = rig(view({ 'github-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x' } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(stepOf(d)).toBe('Step 2 of 3: Sign in');
  });
  // @req FR:reactor/setup/wizard.start.settings
  it('lands on the first incomplete step when opened from Settings', async () => {
    const r = rig(view({ 'claude-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x' } }));
    render(<SetupDialog host={r.h} />);
    await dialog();
    closeSetup();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    openSetup();
    expect(stepOf(await dialog())).toBe('Step 2 of 3: Sign in');
  });
  // @req FR:reactor/setup/wizard.indicator
  it('shows three labeled steps with the current step marked and the count for screen readers only', async () => {
    const r = rig(view({ gh: missing('gh', 'x') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    const dots = [...d.querySelectorAll('.rx-sp > li')];
    expect(dots.map((x) => x.querySelector('.rx-sp-name')!.lastChild!.textContent)).toEqual(['Install', 'Sign in', 'Repos']);
    expect(d.querySelector('.rx-sp .rx-sr')).not.toBeNull();
    expect(dots[0]!.getAttribute('aria-current')).toBe('step');
  });
  // @req FR:reactor/setup/wizard.steps.install
  // @req FR:reactor/setup/wizard.steps
  // @req FR:reactor/setup/walk.dialog.states
  it('lists the four tools with a check on each installed one and the exact command of the next missing one only', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh'), node: missing('node', 'brew install node') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    const rows = within(d).getAllByRole('listitem').filter((x) => x.hasAttribute('data-id'));
    expect(rows.map((x) => x.getAttribute('data-id'))).toEqual(['git', 'node', 'gh', 'claude']);
    expect(within(rowOf(d, 'git')).getByText('Ready')).toBeTruthy();
    expect(within(rowOf(d, 'node')).getByText('brew install node')).toBeTruthy();
    expect(within(rowOf(d, 'gh')).queryByText('brew install gh')).toBeNull();
    expect(within(rowOf(d, 'gh')).getByText('Needs install')).toBeTruthy();
  });
  // @req FR:reactor/setup/install.confirm.one
  // @req FR:reactor/setup/install.confirm
  it('shows one main button in the footer that names the first missing tool, and one click starts one install', async () => {
    const user = userEvent.setup();
    const r = rig(view({ node: missing('node', 'brew install node'), gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getAllByRole('button', { name: /^Install / })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /install all/i })).toBeNull();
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
  // @req FR:reactor/setup/wizard.steps.progress
  it('shows a spinning mark on the row while an install runs, and no progress bar', async () => {
    const run = { ...missing('gh', 'brew install gh'), session: { kind: 'install' as const, terminal: 'panel' as const, command: 'brew install gh' } };
    const r = rig(view({ gh: run }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).queryByRole('progressbar')).toBeNull();
    expect(rowOf(d, 'gh').querySelector('[data-icon=now]')).not.toBeNull();
    expect(within(rowOf(d, 'gh')).getByText('Installing')).toBeTruthy();
    await waitFor(() => expect(r.spy.onSetupOut).toHaveBeenCalledWith('gh', expect.any(Function)));
  });
  // @req FR:reactor/setup/install.verify.path
  it('says Installed. Reactor needs to restart to see it, with Restart Reactor as the main button', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), restart: true } }));
    const restart = vi.fn(async () => undefined);
    (r.h as unknown as { setupRestart: unknown }).setupRestart = restart;
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(rowOf(d, 'gh')).getByText('Installed. Reactor needs to restart to see it.')).toBeTruthy();
    expect(within(d).queryByRole('button', { name: /^Install / })).toBeNull();
    await user.click(footBtn(d, 'Restart Reactor'));
    expect(restart).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/setup/walk.dialog
  it('shows the heading at once and skeleton rows only after 300 ms while the first check runs', async () => {
    vi.useFakeTimers();
    try {
      const r = rig(view({ gh: missing('gh', 'brew install gh') }));
      let release: (v: SetupView) => void = () => undefined;
      (r.h as unknown as { setup: unknown }).setup = vi.fn(() => new Promise<SetupView>((res) => { release = res; }));
      render(<SetupDialog host={r.h} />);
      act(() => openSetup());
      expect(screen.getByRole('heading', { name: 'Install the tools' })).toBeTruthy();
      expect(document.querySelector('.fui-Skeleton')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(350); });
      expect(document.querySelector('.fui-Skeleton')).not.toBeNull();
      expect(screen.getByRole('status').textContent).toBe('Checking');
      await act(async () => { release(view()); });
    } finally { vi.useRealTimers(); closeSetup(); }
  });
  // @req FR:reactor/setup/wizard.steps.main
  it('runs the main button on Return, unless the focus is on another button', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install --cask claude-code') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    d.querySelector<HTMLElement>('h1')!.focus();
    await user.keyboard('{Enter}');
    expect(r.spy.setupInstall).toHaveBeenCalledWith('claude');
    r.spy.setupInstall.mockClear();
    footBtn(d, 'Skip for now').focus();
    await user.keyboard('{Enter}');
    expect(r.spy.setupInstall).not.toHaveBeenCalled();
  });
  // @req FR:reactor/setup/install.official.nobrew
  it('offers the Homebrew page and no install command while Homebrew is missing', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), install: { command: 'brew install gh', source: 'Homebrew', channel: 'brew', channelMissing: 'brew', page: 'https://brew.sh' } } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).queryByRole('button', { name: /^Install / })).toBeNull();
    await user.click(footBtn(d, 'Open GitHub CLI page'));
    expect(r.spy.open).toHaveBeenCalledWith('https://brew.sh', { external: true });
  });
  // @req FR:reactor/setup/wizard.steps.signin
  // @req FR:reactor/setup/wizard.steps
  it('lists GitHub then Claude Code on step 2, and starts a sign-in only on the click', async () => {
    const user = userEvent.setup();
    const r = rig(view({ 'github-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x' }, 'claude-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x' } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    const rows = within(d).getAllByRole('listitem').filter((x) => x.hasAttribute('data-id'));
    expect(rows.map((x) => x.getAttribute('data-id'))).toEqual(['github-auth', 'claude-auth']);
    expect(r.spy.setupSignin).not.toHaveBeenCalled();
    await user.click(footBtn(d, 'Sign in to GitHub'));
    expect(r.spy.setupSignin).toHaveBeenCalledWith('github-auth');
  });
  // @req FR:reactor/setup/signin.start.helper
  it('shows a terminal and a helper line while a sign-in runs, and Cancel ends it', async () => {
    const user = userEvent.setup();
    const r = rig(view({ 'github-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x', session: { kind: 'signin', terminal: 'panel', command: 'gh auth login --web' } } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    await waitFor(() => expect(r.spy.onSetupOut).toHaveBeenCalledWith('github-auth', expect.any(Function)));
    expect(within(d).getByText('Copy the one-time code, then finish in your browser.')).toBeTruthy();
    await user.click(footBtn(d, 'Cancel'));
    expect(r.spy.setupStop).toHaveBeenCalledWith('github-auth');
  });
  // @req FR:reactor/setup/signin.expired
  it('says Sign-in expired on an expired sign-in', () => {
    expect(firstLine(item('github-auth', { state: 'needs-signin', actual: 'needs-signin', expired: true }))).toMatch(/Sign-in expired/);
  });
  // @req FR:reactor/setup/signin.token
  it('says a ready GitHub sign-in comes from GITHUB_TOKEN', () => {
    expect(firstLine(item('github-auth', { via: 'GITHUB_TOKEN' }))).toBe('Signed in with GITHUB_TOKEN.');
  });
  // @req FR:reactor/setup/walk.copy
  it('words a missing tool by its name and the next action with no blame or error code', () => {
    expect(firstLine(item('gh', missing('gh', 'brew install gh')))).toBe('GitHub CLI is not installed. Install it with Homebrew.');
  });
  // @req FR:reactor/setup/walk.dialog.order
  it('names the item to finish first on a held item', () => {
    expect(firstLine(item('github-auth', { state: 'blocked', actual: 'needs-signin', hold: 'gh' }))).toBe('Finish GitHub CLI first.');
  });
  // @req FR:reactor/setup/wizard.nav
  it('moves with Continue and Back, and offers Close at all times', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install --cask claude-code') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).queryByRole('button', { name: 'Back' })).toBeNull();
    expect(within(d).getByRole('button', { name: 'Close' })).toBeTruthy();
    await user.click(footBtn(d, 'Skip for now'));
    expect(stepOf(d)).toBe('Step 2 of 3: Sign in');
    await user.click(within(d).getByRole('button', { name: 'Back' }));
    expect(stepOf(d)).toBe('Step 1 of 3: Install');
    await user.click(footBtn(d, 'Continue'));
    await user.click(footBtn(d, 'Continue'));
    expect(stepOf(d)).toBe('Step 3 of 3: Repos');
    expect(within(d).getByRole('button', { name: 'Close' })).toBeTruthy();
  });
  // @req FR:reactor/setup/skip.consequence
  // @req FR:reactor/setup/wizard.nav.skip
  // @req FR:reactor/setup/walk.why
  it('says the plain consequence in the line of the row, and Skip for now marks the open items skipped with no confirm', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install --cask claude-code') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(rowOf(d, 'claude')).getByText(/Needed for AI actions. The board works without it./)).toBeTruthy();
    await user.click(footBtn(d, 'Skip for now'));
    expect(r.spy.setupSkip).toHaveBeenCalledWith('claude', true);
    await waitFor(() => expect(stepOf(d)).toBe('Step 2 of 3: Sign in'));
  });
  // @req FR:reactor/setup/offline.cannot
  it('holds an install with one offline notice and keeps Skip for now and Check again', async () => {
    const r = rig(view({ claude: { ...missing('claude', 'brew install --cask claude-code'), state: 'blocked', hold: 'offline', reason: 'x' } }, { offline: true }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getAllByText('Reactor cannot reach the internet. Installs and sign-ins need it.')).toHaveLength(1);
    expect(within(d).queryByRole('button', { name: /^Install / })).toBeNull();
    expect(within(d).getByRole('button', { name: 'Skip for now' })).toBeTruthy();
    expect(within(d).getAllByRole('button', { name: 'Check again' }).length).toBeGreaterThan(0);
  });
  // @req FR:reactor/setup/install.verify.fail
  it('keeps a failed install open with Try again and Details', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), session: { kind: 'install', terminal: 'panel', command: 'brew install gh', failed: 'The install did not finish. See the terminal for details.' } } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('The install did not finish. Try again or skip.')).toBeTruthy();
    expect(rowOf(d, 'gh').querySelector('.rx-si[data-tone=critical]')).not.toBeNull();
    await user.click(footBtn(d, 'Try again'));
    expect(r.spy.setupInstall).toHaveBeenCalledWith('gh');
  });
  // @req FR:reactor/setup/walk.a11y
  it('announces a state change once, with the state as text', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    r.set(view());
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(screen.getAllByRole('status').map((x) => x.textContent)).toContain('GitHub CLI: Ready'));
  });
  // @req FR:reactor/setup/wizard.repos
  it('lists at most three rows on step 3, with the count of repos that lack Catalyst and never their names, each with one Set up button and no Skip', async () => {
    const user = userEvent.setup();
    const r = rig(view({ catalyst: { state: 'missing', actual: 'missing', repos: ['acme/a', 'acme/b', 'acme/c', 'acme/d'] } }));
    render(<SetupDialog host={r.h} />);
    openSetup();
    const d = await dialog();
    expect(stepOf(d)).toBe('Step 3 of 3: Repos');
    const shown = () => [...d.querySelectorAll('.rx-cl:not(.rx-cl-sub) > li[data-id]')].map((x) => x.getAttribute('data-id'));
    expect(shown()).toEqual(['collections', 'catalyst']);
    expect(within(rowOf(d, 'catalyst')).getByText(/4 repos lack Catalyst/)).toBeTruthy();
    expect(d.textContent).not.toMatch(/acme\/a/);
    expect(within(d).queryByRole('button', { name: /^Skip/ })).toBeNull();
    const more = within(d).getByRole('button', { name: 'More options' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await user.click(more);
    expect([...d.querySelectorAll('.rx-cl-sub > li[data-id]')].map((x) => x.getAttribute('data-id'))).toEqual(['autopilot', 'commands', 'cloud']);
    await user.click(within(rowOf(d, 'autopilot')).getByRole('button', { name: /Set up/ }));
    expect(r.spy.setupOption).toHaveBeenCalledWith('autopilot', 'chosen');
  });
  // @req FR:reactor/setup/wizard.repos
  it('hides Catalyst, Autopilot, and Commands while no repo lacks Catalyst', async () => {
    const user = userEvent.setup();
    const r = rig(view());
    render(<SetupDialog host={r.h} />);
    openSetup();
    const d = await dialog();
    expect([...d.querySelectorAll('.rx-cl:not(.rx-cl-sub) > li[data-id]')].map((x) => x.getAttribute('data-id'))).toEqual(['collections']);
    await user.click(within(d).getByRole('button', { name: 'More options' }));
    expect([...d.querySelectorAll('.rx-cl-sub > li[data-id]')].map((x) => x.getAttribute('data-id'))).toEqual(['cloud']);
  });
  // @req FR:reactor/setup/wizard.repos.done
  it('shows Done as the main button on the last step, with Back, and no Skip', async () => {
    const r = rig(view());
    render(<SetupDialog host={r.h} />);
    openSetup();
    const d = await dialog();
    expect(within(d).getByRole('button', { name: 'Done' }).hasAttribute('data-primary')).toBe(true);
    expect(within(d).getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(within(d).queryByRole('button', { name: /Skip/ })).toBeNull();
  });
  // @req FR:reactor/setup/wizard.repos.set
  it('opens Settings from Set up and keeps the choice', async () => {
    const user = userEvent.setup();
    const onSettings = vi.fn();
    const r = rig(view({}, { options: { collections: 'chosen' } }));
    render(<SetupDialog host={r.h} onSettings={onSettings} />);
    openSetup();
    const d = await dialog();
    expect(within(rowOf(d, 'collections')).getByRole('button', { name: /Edit/ })).toBeTruthy();
    await user.click(within(rowOf(d, 'collections')).getByRole('button', { name: /Edit/ }));
    expect(r.spy.setupOption).toHaveBeenCalledWith('collections', 'chosen');
    expect(onSettings).toHaveBeenCalled();
  });
  // @req FR:reactor/setup/wizard.nav.recheck
  it('checks again when the window gets the focus, with no Check again in the footer', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh'), 'github-auth': { state: 'needs-signin', actual: 'needs-signin' } }));
    r.set(view({ 'github-auth': { state: 'needs-signin', actual: 'needs-signin' } }));
    render(<SetupDialog host={r.h} />);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    const calls = r.spy.setup.mock.calls.length;
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(r.spy.setup.mock.calls.length).toBeGreaterThan(calls));
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Check again' })).toBeNull();
  });
  it('lists only rows that need action', () => {
    expect(needAction(view({ gh: missing('gh', 'x') })).map((i) => i.id)).toEqual(['gh']);
    expect(needAction(undefined)).toEqual([]);
  });
});

describe('setup gate', () => {
  const dialog = async () => { await screen.findByRole('dialog', { name: 'Set up Reactor' }); await waitFor(() => expect(document.querySelector('[aria-busy]')).toBeNull()); return screen.getByRole('dialog', { name: 'Set up Reactor' }); };
  // @req FR:reactor/setup/wizard.gate
  it('shows only step 1 with no way out while a required tool is missing', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.hasAttribute('data-gate')).toBe(true);
    expect(stepOf(d)).toBe('Step 1 of 3: Install');
    expect(within(d).getByText('brew install gh')).toBeTruthy();
    expect(d.hasAttribute('data-rx-modal')).toBe(true);
  });
  // @req FR:reactor/setup/wizard.gate.noskip
  it('offers no Skip, Next, Back, or Close while the gate shows', async () => {
    const r = rig(view({ node: missing('node', 'brew install node') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    for (const name of ['Skip for now', 'Continue', 'Back', 'Close']) expect(within(d).queryByRole('button', { name })).toBeNull();
    expect(footBtn(d, 'Install Node')).toBeTruthy();
  });
  // @req FR:reactor/setup/wizard.gate.optional
  it('does not gate the app for Claude Code or a sign-in', async () => {
    for (const o of [{ claude: missing('claude', 'x') }, { 'github-auth': { state: 'needs-signin' as const, actual: 'needs-signin' as const } }, { 'claude-auth': { state: 'needs-signin' as const, actual: 'needs-signin' as const } }]) {
      const r = rig(view(o));
      render(<SetupDialog host={r.h} />);
      const d = await dialog();
      expect(d.hasAttribute('data-gate')).toBe(false);
      expect(within(d).getByRole('button', { name: 'Close' })).toBeTruthy();
      cleanup(); closeSetup();
    }
  });
  // @req FR:reactor/setup/wizard.gate
  it('continues to the dialog by itself once every required tool is ready', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: missing('gh', 'brew install gh'), 'github-auth': { state: 'needs-signin', actual: 'needs-signin' } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.hasAttribute('data-gate')).toBe(true);
    r.set(view({ 'github-auth': { state: 'needs-signin', actual: 'needs-signin' } }));
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Set up Reactor' }).hasAttribute('data-gate')).toBe(false));
    expect(stepOf(screen.getByRole('dialog'))).toBe('Step 2 of 3: Sign in');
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
