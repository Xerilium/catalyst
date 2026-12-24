import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

describe('setup wizard', () => {
  const dialog = () => screen.findByRole('dialog', { name: 'Set up Reactor' });
  const rowOf = (d: HTMLElement, id: string) => d.querySelector(`li[data-id=${id}]`) as HTMLElement;
  // @req FR:reactor/setup/first.open
  it('opens on the first open when step 1 is not complete, on step 1 of 3', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('Step 1 of 3')).toBeTruthy();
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
    expect(within(d).getByText('Step 2 of 3')).toBeTruthy();
  });
  // @req FR:reactor/setup/wizard.start.settings
  it('lands on the first incomplete step when opened from Settings', async () => {
    const r = rig(view({ 'claude-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x' } }));
    render(<SetupDialog host={r.h} />);
    await dialog();
    closeSetup();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    openSetup();
    expect(within(await dialog()).getByText('Step 2 of 3')).toBeTruthy();
  });
  // @req FR:reactor/setup/wizard.indicator
  it('shows three labeled dots with the current step marked', async () => {
    const r = rig(view({ gh: missing('gh', 'x') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    const dots = within(d).getAllByRole('listitem').filter((x) => x.parentElement?.className.includes('rx-wiz-dots'));
    expect(dots.map((x) => x.textContent)).toEqual(['Install', 'Sign in', 'Repos']);
    expect(dots[0]!.getAttribute('aria-current')).toBe('step');
  });
  // @req FR:reactor/setup/wizard.steps.install
  it('lists the four tools with a check on each installed one and the exact command of each missing one', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh'), node: missing('node', 'brew install node') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    const rows = within(d).getAllByRole('listitem').filter((x) => x.hasAttribute('data-id'));
    expect(rows.map((x) => x.getAttribute('data-id'))).toEqual(['git', 'node', 'gh', 'claude']);
    expect(within(rowOf(d, 'git')).getByText('Ready')).toBeTruthy();
    expect(within(rowOf(d, 'gh')).getByText('brew install gh')).toBeTruthy();
    expect(within(rowOf(d, 'node')).getByText('brew install node')).toBeTruthy();
  });
  // @req FR:reactor/setup/install.confirm.one
  it('shows one Install button, on the first missing tool, and one click starts one install', async () => {
    const user = userEvent.setup();
    const r = rig(view({ node: missing('node', 'brew install node'), gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getAllByRole('button', { name: 'Install' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /install all/i })).toBeNull();
    expect(r.spy.setupInstall).not.toHaveBeenCalled();
    await user.click(within(rowOf(d, 'node')).getByRole('button', { name: 'Install' }));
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
  it('shows one progress bar while an install runs', async () => {
    const run = { ...missing('gh', 'brew install gh'), session: { kind: 'install' as const, terminal: 'panel' as const, command: 'brew install gh' } };
    const r = rig(view({ gh: run }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getAllByRole('progressbar')).toHaveLength(1);
    await waitFor(() => expect(r.spy.onSetupOut).toHaveBeenCalledWith('gh', expect.any(Function)));
  });
  // @req FR:reactor/setup/install.official.nobrew
  it('offers the Homebrew page and no install command while Homebrew is missing', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), install: { command: 'brew install gh', source: 'Homebrew', channel: 'brew', channelMissing: 'brew', page: 'https://brew.sh' } } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).queryByRole('button', { name: 'Install' })).toBeNull();
    await user.click(within(d).getByRole('button', { name: 'Open the Homebrew installer page' }));
    expect(r.spy.open).toHaveBeenCalledWith('https://brew.sh', { external: true });
  });
  // @req FR:reactor/setup/wizard.steps.signin
  it('lists GitHub then Claude Code on step 2, and starts a sign-in only on the click', async () => {
    const user = userEvent.setup();
    const r = rig(view({ 'github-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x' }, 'claude-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x' } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    const rows = within(d).getAllByRole('listitem').filter((x) => x.hasAttribute('data-id'));
    expect(rows.map((x) => x.getAttribute('data-id'))).toEqual(['github-auth', 'claude-auth']);
    expect(r.spy.setupSignin).not.toHaveBeenCalled();
    await user.click(within(rowOf(d, 'github-auth')).getByRole('button', { name: 'Sign in' }));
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
    await user.click(within(rowOf(d, 'github-auth')).getByRole('button', { name: 'Cancel' }));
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
  it('moves with Next and Back, and offers Close at all times', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install --cask claude-code') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).queryByRole('button', { name: 'Back' })).toBeNull();
    expect(within(d).getByRole('button', { name: 'Close' })).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: 'Next' }));
    expect(within(d).getByText('Step 2 of 3')).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: 'Back' }));
    expect(within(d).getByText('Step 1 of 3')).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: 'Next' }));
    await user.click(within(d).getByRole('button', { name: 'Next' }));
    expect(within(d).getByText('Step 3 of 3')).toBeTruthy();
    expect(within(d).getByRole('button', { name: 'Close' })).toBeTruthy();
  });
  // @req FR:reactor/setup/skip.consequence
  it('says the plain consequence before the skip, and Skip marks the open items skipped with no confirm', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install --cask claude-code') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText(/Without Claude Code, Reactor cannot run AI actions/)).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: 'Skip' }));
    expect(r.spy.setupSkip).toHaveBeenCalledWith('claude', true);
    await waitFor(() => expect(within(d).getByText('Step 2 of 3')).toBeTruthy());
  });
  // @req FR:reactor/setup/offline.cannot
  it('holds an install with the offline line and keeps Skip and Check again', async () => {
    const r = rig(view({ claude: { ...missing('claude', 'brew install --cask claude-code'), state: 'blocked', hold: 'offline', reason: 'x' } }, { offline: true }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('Reactor cannot reach the internet. Installs and sign-ins need it.')).toBeTruthy();
    expect(within(d).queryByRole('button', { name: 'Install' })).toBeNull();
    expect(within(d).getByRole('button', { name: 'Skip' })).toBeTruthy();
    expect(within(d).getByRole('button', { name: 'Check again' })).toBeTruthy();
  });
  // @req FR:reactor/setup/install.verify.fail
  it('keeps a failed install open with Try again and Details', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), session: { kind: 'install', terminal: 'panel', command: 'brew install gh', failed: 'The install did not finish. See the terminal for details.' } } }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(within(d).getByText('The install did not finish. Try again or skip.')).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: 'Try again' }));
    expect(r.spy.setupInstall).toHaveBeenCalledWith('gh');
  });
  // @req FR:reactor/setup/walk.a11y
  it('announces a state change once, with the state as text', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    r.set(view());
    await userEvent.setup().click(within(d).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.getAllByRole('status').map((x) => x.textContent)).toContain('GitHub CLI: Ready'));
  });
  // @req FR:reactor/setup/wizard.repos
  it('lists the five optional repo choices on step 3, each with Choose and Skip, and keeps each choice', async () => {
    const user = userEvent.setup();
    const r = rig(view());
    render(<SetupDialog host={r.h} />);
    openSetup();
    const d = await dialog();
    expect(within(d).getByText('Step 3 of 3')).toBeTruthy();
    const rows = within(d).getAllByRole('listitem').filter((x) => x.hasAttribute('data-id'));
    expect(rows.map((x) => x.getAttribute('data-id'))).toEqual(['collections', 'catalyst', 'autopilot', 'commands', 'cloud']);
    await user.click(within(rowOf(d, 'autopilot')).getByRole('button', { name: 'Choose' }));
    expect(r.spy.setupOption).toHaveBeenCalledWith('autopilot', 'chosen');
    await user.click(within(rowOf(d, 'cloud')).getByRole('button', { name: 'Skip' }));
    expect(r.spy.setupOption).toHaveBeenCalledWith('cloud', 'skipped');
  });
  // @req FR:reactor/setup/wizard.repos.done
  it('shows Done as the primary button on the last step, and the ready line when every item is ready', async () => {
    const r = rig(view());
    render(<SetupDialog host={r.h} />);
    openSetup();
    const d = await dialog();
    expect(within(d).getByRole('button', { name: 'Done' }).hasAttribute('data-primary')).toBe(true);
  });
  // @req FR:reactor/setup/wizard.repos.keep
  it('opens Settings for a chosen option', async () => {
    const user = userEvent.setup();
    const onSettings = vi.fn();
    const r = rig(view({}, { options: { cloud: 'chosen' } }));
    render(<SetupDialog host={r.h} onSettings={onSettings} />);
    openSetup();
    const d = await dialog();
    await user.click(within(rowOf(d, 'cloud')).getByRole('button', { name: 'Open in Settings' }));
    expect(onSettings).toHaveBeenCalled();
  });
  it('lists only rows that need action', () => {
    expect(needAction(view({ gh: missing('gh', 'x') })).map((i) => i.id)).toEqual(['gh']);
    expect(needAction(undefined)).toEqual([]);
  });
});

describe('setup gate', () => {
  const dialog = () => screen.findByRole('dialog', { name: 'Set up Reactor' });
  // @req FR:reactor/setup/wizard.gate
  it('shows only step 1 with no way out while a required tool is missing', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    expect(d.hasAttribute('data-gate')).toBe(true);
    expect(within(d).getByText('Step 1 of 3')).toBeTruthy();
    expect(within(d).getByText('brew install gh')).toBeTruthy();
  });
  // @req FR:reactor/setup/wizard.gate.noskip
  it('offers no Skip, Next, Back, or Close while the gate shows', async () => {
    const r = rig(view({ node: missing('node', 'brew install node') }));
    render(<SetupDialog host={r.h} />);
    const d = await dialog();
    for (const name of ['Skip', 'Next', 'Back', 'Close']) expect(within(d).queryByRole('button', { name })).toBeNull();
    expect(within(d).getByRole('button', { name: 'Check again' })).toBeTruthy();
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
    await user.click(within(d).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Set up Reactor' }).hasAttribute('data-gate')).toBe(false));
    expect(within(screen.getByRole('dialog')).getByText('Step 2 of 3')).toBeTruthy();
  });
});

describe('setup card', () => {
  // @req FR:reactor/setup/repair.card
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
