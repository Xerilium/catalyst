import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
    onSetupOut: vi.fn(() => () => undefined),
    setupInput: vi.fn(async () => undefined),
    setupResize: vi.fn(async () => undefined),
  };
  return { h: h as unknown as QueueHost, spy: h, set: (n: SetupView) => { cur = n; } };
}
afterEach(() => { cleanup(); closeSetup(); });

describe('setup dialog', () => {
  // @req FR:reactor/setup/first.open
  it('opens on the first open when an item needs action, and shows how many are ready', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await screen.findByRole('dialog', { name: 'Set up Reactor' });
    expect(within(d).getByText('6 of 7 ready')).toBeTruthy();
  });
  // @req FR:reactor/setup/first.open.none
  it('does not open when every item is ready or skipped', async () => {
    const r = rig(view());
    render(<SetupDialog host={r.h} />);
    await waitFor(() => expect(r.spy.setup).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  // @req FR:reactor/setup/walk.dialog.order
  it('lists the rows in order with one named state each', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await screen.findByRole('dialog');
    const rows = within(d).getAllByRole('listitem');
    expect(rows.map((x) => x.getAttribute('data-id'))).toEqual(IDS);
    expect(within(rows[2]!).getByText('Needs install')).toBeTruthy();
    expect(within(rows[0]!).getByText('Ready')).toBeTruthy();
  });
  // @req FR:reactor/setup/install.confirm
  it('shows the exact command and source before the click, and starts one install on one click', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const row = (await screen.findByRole('dialog')).querySelector('li[data-id=gh]') as HTMLElement;
    expect(within(row).getByText('brew install gh')).toBeTruthy();
    expect(row.textContent).toContain('From Homebrew');
    expect(r.spy.setupInstall).not.toHaveBeenCalled();
    await user.click(within(row).getByRole('button', { name: 'Install' }));
    expect(r.spy.setupInstall).toHaveBeenCalledTimes(1);
    expect(r.spy.setupInstall).toHaveBeenCalledWith('gh');
  });
  // @req FR:reactor/setup/install.confirm.one
  it('has no Install all button', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh'), node: missing('node', 'brew install node') }));
    render(<SetupDialog host={r.h} />);
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: /install all/i })).toBeNull();
  });
  // @req FR:reactor/setup/install.confirm.copy
  it('offers Copy command', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    expect(await screen.findByRole('button', { name: 'Copy command' })).toBeTruthy();
  });
  // @req FR:reactor/setup/walk.dialog.next
  it('gives the primary button to the first row that is not ready only', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh'), node: missing('node', 'brew install node') }));
    render(<SetupDialog host={r.h} />);
    const d = await screen.findByRole('dialog');
    const node = d.querySelector('li[data-id=node]') as HTMLElement;
    const gh = d.querySelector('li[data-id=gh]') as HTMLElement;
    expect(within(node).getByRole('button', { name: 'Install' }).hasAttribute('data-primary')).toBe(true);
    expect(within(gh).getByRole('button', { name: 'Install' }).hasAttribute('data-primary')).toBe(false);
  });
  // @req FR:reactor/setup/install.official.nobrew
  it('offers the Homebrew page and no install command while Homebrew is missing', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), install: { command: 'brew install gh', source: 'Homebrew', channel: 'brew', channelMissing: 'brew', page: 'https://brew.sh' } } }));
    render(<SetupDialog host={r.h} />);
    const d = await screen.findByRole('dialog');
    expect(within(d).queryByRole('button', { name: 'Install' })).toBeNull();
    await user.click(within(d).getByRole('button', { name: 'Open the Homebrew installer page' }));
    expect(r.spy.open).toHaveBeenCalledWith('https://brew.sh', { external: true });
  });
  // @req FR:reactor/setup/signin.start
  it('starts the sign-in only on the Sign in click', async () => {
    const user = userEvent.setup();
    const r = rig(view({ 'github-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x' } }));
    render(<SetupDialog host={r.h} />);
    const row = (await screen.findByRole('dialog')).querySelector('li[data-id=github-auth]') as HTMLElement;
    expect(r.spy.setupSignin).not.toHaveBeenCalled();
    await user.click(within(row).getByRole('button', { name: 'Sign in' }));
    expect(r.spy.setupSignin).toHaveBeenCalledWith('github-auth');
  });
  // @req FR:reactor/setup/signin.expired
  it('says Sign in expired on an expired sign-in', () => {
    expect(firstLine(item('github-auth', { state: 'needs-signin', actual: 'needs-signin', expired: true }))).toMatch(/Sign in expired/);
  });
  // @req FR:reactor/setup/signin.token
  it('says a ready GitHub sign-in comes from GITHUB_TOKEN', () => {
    expect(firstLine(item('github-auth', { via: 'GITHUB_TOKEN' }))).toBe('Signed in with GITHUB_TOKEN.');
  });
  // @req FR:reactor/setup/walk.copy
  it('words a missing tool by its name and the next action with no blame or error code', () => {
    expect(firstLine(item('gh', missing('gh', 'brew install gh')))).toBe('GitHub CLI is not installed. Install it with Homebrew.');
    expect(firstLine(item('claude-auth', { state: 'needs-signin', actual: 'needs-signin' }))).toBe('Claude Code sign-in is not signed in. Sign in.');
  });
  // @req FR:reactor/setup/signin.start.helper
  it('shows a terminal and a helper line while a sign-in runs, and Cancel ends it', async () => {
    const user = userEvent.setup();
    const r = rig(view({ 'github-auth': { state: 'needs-signin', actual: 'needs-signin', reason: 'x', session: { kind: 'signin', terminal: 'panel', command: 'gh auth login --web' } } }));
    render(<SetupDialog host={r.h} />);
    const row = (await screen.findByRole('dialog')).querySelector('li[data-id=github-auth]') as HTMLElement;
    await waitFor(() => expect(r.spy.onSetupOut).toHaveBeenCalledWith('github-auth', expect.any(Function)));
    expect(within(row).getByText('Copy the one-time code, then finish in your browser.')).toBeTruthy();
    await user.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(r.spy.setupStop).toHaveBeenCalledWith('github-auth');
  });
  // @req FR:reactor/setup/skip.consequence
  it('says the plain consequence before the click, skips with no confirm, and offers Set up on a skipped row', async () => {
    const user = userEvent.setup();
    const r = rig(view({ claude: missing('claude', 'brew install --cask claude-code') }));
    render(<SetupDialog host={r.h} />);
    const d = await screen.findByRole('dialog');
    const row = d.querySelector('li[data-id=claude]') as HTMLElement;
    expect(within(row).getByText('Without Claude Code, Reactor cannot run AI actions. The board still works.')).toBeTruthy();
    await user.click(within(row).getByRole('button', { name: 'Skip' }));
    expect(r.spy.setupSkip).toHaveBeenCalledWith('claude', true);
    await waitFor(() => expect(within(d.querySelector('li[data-id=claude]') as HTMLElement).getByRole('button', { name: 'Set up' })).toBeTruthy());
    expect(within(d.querySelector('li[data-id=claude]') as HTMLElement).getByText('Skipped')).toBeTruthy();
  });
  // @req FR:reactor/setup/walk.dialog.done
  it('shows one ready line with Done as the primary button when every item is ready or skipped', async () => {
    const r = rig(view());
    render(<SetupDialog host={r.h} />);
    openSetup();
    const d = await screen.findByRole('dialog');
    expect(within(d).getByText('Reactor is ready.')).toBeTruthy();
    expect(within(d).getByRole('button', { name: 'Done' }).hasAttribute('data-primary')).toBe(true);
  });
  // @req FR:reactor/setup/offline.cannot
  it('holds a row with the offline line and keeps Skip and Check again', async () => {
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), state: 'blocked', hold: 'offline', reason: 'x' } }, { offline: true }));
    render(<SetupDialog host={r.h} />);
    const d = await screen.findByRole('dialog');
    const row = d.querySelector('li[data-id=gh]') as HTMLElement;
    expect(within(row).getByText('Reactor cannot reach the internet. Installs and sign-ins need it.')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Install' })).toBeNull();
    expect(within(row).getByRole('button', { name: 'Skip' })).toBeTruthy();
    expect(within(d).getByRole('button', { name: 'Check again' })).toBeTruthy();
  });
  // @req FR:reactor/setup/walk.dialog.order
  it('names the row to finish first on a held row', () => {
    expect(firstLine(item('github-auth', { state: 'blocked', actual: 'needs-signin', hold: 'gh' }))).toBe('Finish GitHub CLI first.');
  });
  // @req FR:reactor/setup/install.verify.fail
  it('keeps a failed install open with Try again and Details', async () => {
    const user = userEvent.setup();
    const r = rig(view({ gh: { ...missing('gh', 'brew install gh'), session: { kind: 'install', terminal: 'panel', command: 'brew install gh', failed: 'The install did not finish. See the terminal for details.' } } }));
    render(<SetupDialog host={r.h} />);
    const row = (await screen.findByRole('dialog')).querySelector('li[data-id=gh]') as HTMLElement;
    expect(within(row).getByText('The install did not finish. Try again or skip.')).toBeTruthy();
    await user.click(within(row).getByRole('button', { name: 'Try again' }));
    expect(r.spy.setupInstall).toHaveBeenCalledWith('gh');
    expect(within(row).getByRole('button', { name: 'Skip' })).toBeTruthy();
  });
  // @req FR:reactor/setup/walk.a11y
  it('announces a state change once, with the state as text', async () => {
    const r = rig(view({ gh: missing('gh', 'brew install gh') }));
    render(<SetupDialog host={r.h} />);
    const d = await screen.findByRole('dialog');
    r.set(view());
    await userEvent.setup().click(within(d).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(within(d).getByRole('status').textContent).toBe('GitHub CLI: Ready'));
  });
  it('lists only rows that need action', () => {
    expect(needAction(view({ gh: missing('gh', 'x') })).map((i) => i.id)).toEqual(['gh']);
    expect(needAction(undefined)).toEqual([]);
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
  // @req FR:reactor/setup/repair.card.summary
  it('says All set when every item is ready', async () => {
    render(<SetupCard host={rig(view()).h} />);
    await waitFor(() => expect(screen.getByText('All set')).toBeTruthy());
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
