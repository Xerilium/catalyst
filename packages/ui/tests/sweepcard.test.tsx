import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type CatalystView, type PolicyView, type QueueHost } from '../src';
import type { Driver } from '../src/driver';
import type { DriverView, Preflight } from '../src/capacity';
import { AutoSetup } from '../src/autoRun';

/** A host with no GitHub and no agent: every call is a mock. */
function rig(extra: Record<string, unknown> = {}) {
  const puts: Record<string, string>[] = [];
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [{ repo: 'acme/app', collection: 'acme' }, { repo: 'acme/web', collection: 'acme' }] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) puts.push(next); return { file: '/x', values: { 'queue.owners': 'acme' }, repos: [] }; }),
    ...extra,
  } satisfies QueueHost & Record<string, unknown>;
  return { h, puts };
}
const VIEW: DriverView = { enabled: true, state: 'running', capacity: { meters: [], binding: 'sessions' } };
/** A driver stub: the view it holds and its test. */
function driver(host: QueueHost, view: DriverView, verify = vi.fn(async () => undefined)): Driver {
  return { host, view, runs: [], history: [], log: [], error: '', now: Date.now, refresh: vi.fn(), setEnabled: vi.fn(), autoRun: {} as never, verify, clearFailed: vi.fn(), setPaused: vi.fn(async () => undefined), resumeBlock: '', recheck: vi.fn(), stop: vi.fn(), readUsage: vi.fn(), readQueued: vi.fn(), cancelQueued: vi.fn() } as unknown as Driver;
}
const show = async (h: QueueHost, d?: Driver) => { render(<SettingsView host={h} driver={d} onDone={vi.fn()} />); return screen.findByRole('region', { name: 'Sweep' }); };
/** The AI platform row, its state badge, and the line under its name. */
const row = (card: HTMLElement) => card.querySelector('.rx-airow') as HTMLElement;
const badge = (card: HTMLElement) => within(row(card)).getByRole('status');
const line = (card: HTMLElement) => row(card).querySelector('.rx-aid > .rx-m') as HTMLElement;
/** Opens the `⋯` menu of the Sweep row and answers its items. */
const menu = async (user: ReturnType<typeof userEvent.setup>, card: HTMLElement) => { await user.click(within(card).getByRole('button', { name: 'More for Sweep' })); return screen.findAllByRole('menuitem'); };
const cat = (): CatalystView => ({ current: '1.0.0', repos: { 'acme/app': { catalyst: true, version: '0.9.0' }, 'acme/web': { catalyst: false } } });

beforeEach(() => localStorage.clear());

describe('the AI platform row of the Sweep card', () => {
  const details = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Show details' }));
  /**
   * @req FR:reactor/sweep-driver/settings.card
   * @req FR:reactor/sweep-driver/settings.card.platform
   * @req FR:reactor/sweep-driver/settings.card.status
   * @req FR:reactor/sweep-driver/settings.card.merge
   */
  it('shows the platform like the Account row: the name with its balloon, who it is signed in as, one badge, and a menu, with no switch', async () => {
    const user = userEvent.setup();
    const manager = vi.fn();
    const r = rig({ verifyAi: vi.fn(), manager });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, verify: { ok: true, at: new Date().toISOString(), durationMs: 900 }, agent: { email: 'me@example.org' } }));
    expect(row(card).querySelector('.rx-av svg')).not.toBeNull();
    expect(within(row(card)).getByText('Claude Code (local)')).toBeInTheDocument();
    expect(line(card)).toHaveTextContent('Signed in as me@example.org via Claude CLI');
    expect(badge(card)).toHaveTextContent('Running');
    expect(badge(card).querySelector('svg')).not.toBeNull();
    expect(within(card).queryByRole('switch')).toBeNull();
    expect(card).not.toHaveTextContent(/manager|Test\b|24|hour|expire/i);
    await user.hover(within(row(card)).getByRole('button', { name: 'Information' }));
    expect(await screen.findByText('Sweeps your PRs in the background. Actions you click always run now.')).toBeTruthy();
    expect(manager).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/sweep-driver/settings.card.platform */
  it('says Signed in via Claude CLI after a pass with no email, and Not checked yet before any check', async () => {
    const r = rig({ verifyAi: vi.fn() });
    let card = await show(r.h, driver(r.h as never, { ...VIEW, verify: { ok: true, at: new Date().toISOString(), durationMs: 900 } }));
    expect(line(card).textContent).toBe('Signed in via Claude CLI');
    cleanup();
    card = await show(r.h, driver(r.h as never, VIEW));
    expect(line(card).textContent).toBe('Not checked yet');
  });
  /** @req FR:reactor/sweep-driver/settings.card.platform.icon */
  it('shows the icon of the AI tool, grey until a tool is connected', async () => {
    const r = rig({ verifyAi: vi.fn() });
    const av = (card: HTMLElement) => row(card).querySelector('.rx-aiav') as HTMLElement;
    let card = await show(r.h, driver(r.h as never, { ...VIEW, agent: { email: 'me@example.org', via: 'Claude CLI' } }));
    expect(av(card)).toHaveAttribute('data-tool', 'claude');
    expect(av(card)).toHaveAttribute('data-linked');
    // The official mark: the one path of the supplied Claude SVG, in its 100-unit box.
    expect(av(card).querySelector('svg')).toHaveAttribute('viewBox', '0 0 100 100');
    expect(av(card).querySelector('path')?.getAttribute('d')).toBe(readFileSync(join(__dirname, '../assets/icons/claude.svg'), 'utf8').match(/ d="([^"]+)"/)?.[1]);
    cleanup();
    card = await show(r.h, driver(r.h as never, VIEW));
    expect(av(card)).toHaveAttribute('data-tool', 'claude');
    expect(av(card)).not.toHaveAttribute('data-linked');
    cleanup();
    card = await show(r.h, driver(r.h as never, { ...VIEW, verify: { ok: false, at: new Date().toISOString(), durationMs: 10, error: 'Signed out.' }, agent: { email: 'me@example.org', via: 'Claude CLI' } }));
    expect(av(card)).not.toHaveAttribute('data-linked');
    cleanup();
    card = await show(r.h, driver(r.h as never, { ...VIEW, agent: { via: 'Some CLI' } }));
    expect(av(card)).toHaveAttribute('data-tool', 'other');
    expect(av(card).querySelector('svg')).not.toBeNull();
  });
  /** @req FR:reactor/sweep-driver/settings.card.status */
  it('shows one badge for each state: Running, Waiting, Paused, and Off', async () => {
    const r = rig();
    for (const [view, word] of [[VIEW, 'Running'], [{ ...VIEW, state: 'waiting' }, 'Waiting'], [{ ...VIEW, state: 'paused', pausedBy: 'owner' }, 'Paused'], [{ ...VIEW, enabled: false, state: 'off' }, 'Off']] as const) {
      const card = await show(r.h, driver(r.h as never, view as DriverView));
      expect(badge(card).textContent).toBe(word);
      expect(within(row(card)).getAllByRole('status')).toHaveLength(1);
      cleanup();
    }
  });
  /** @req FR:reactor/sweep-driver/settings.card.error */
  it('says the reason in place of Signed in, with Details that opens a flyout with Run a test', async () => {
    const user = userEvent.setup();
    const verify = vi.fn(async () => undefined);
    const r = rig({ verifyAi: vi.fn() });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, verify: { ok: false, at: new Date(Date.now() - 120_000).toISOString(), durationMs: 10, error: 'Claude Code is signed out.' }, agent: { email: 'me@example.org' } }, verify));
    expect(badge(card)).toHaveTextContent('Failing');
    expect(within(row(card)).getByRole('alert')).toHaveTextContent('Claude Code is signed out.');
    expect(row(card)).not.toHaveTextContent(/Signed in/);
    await user.click(within(row(card)).getByRole('button', { name: 'Details' }));
    const fly = await screen.findByRole('dialog', { name: 'AI connection' });
    expect(fly).toHaveTextContent('Claude Code is signed out.');
    expect(fly).toHaveTextContent('Checked 2 min ago.');
    await user.click(within(fly).getByRole('button', { name: 'Run a test' }));
    expect(verify).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: 'AI connection' })).toBeNull();
  });
  /**
   * @req FR:reactor/sweep-driver/settings.card.menu
   * @req FR:reactor/sweep-driver/settings.card.pause
   */
  it('puts Turn off Auto-sweep, Pause, and Run in in the menu, each with an icon, and says what Pause does on hover', async () => {
    const user = userEvent.setup();
    const r = rig({ preflight: vi.fn(async () => ({ ok: true, checks: [] })) });
    const d = driver(r.h as never, VIEW);
    const card = await show(r.h, d);
    const items = await menu(user, card);
    expect(items.map((i) => i.textContent)).toEqual(['Turn off Auto-sweep', 'Pause', 'Run in']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    await user.hover(screen.getByRole('menuitem', { name: 'Pause' }));
    expect(await screen.findByText('Pause stops new sweeps from starting. Running ones finish.')).toBeTruthy();
    await user.click(screen.getByRole('menuitem', { name: 'Pause' }));
    expect(d.setPaused).toHaveBeenCalledWith(true);
    await menu(user, card);
    await user.click(screen.getByRole('menuitem', { name: 'Turn off Auto-sweep' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.auto': 'false' }));
  });
  /** @req FR:reactor/sweep-driver/settings.card.menu @req FR:reactor/sweep-driver/settings.card.status */
  it('offers Resume in the menu while paused, off with the reason when a check fails', async () => {
    const user = userEvent.setup();
    const r = rig();
    const d = driver(r.h as never, { ...VIEW, state: 'paused', pausedBy: 'owner' });
    const card = await show(r.h, d);
    await menu(user, card);
    await user.click(screen.getByRole('menuitem', { name: 'Resume' }));
    expect(d.setPaused).toHaveBeenCalledWith(false);
    cleanup();
    const blocked = { ...driver(r.h as never, { ...VIEW, state: 'paused', pausedBy: 'driver' }), resumeBlock: 'You are not signed in to Claude Code.' } as Driver;
    const c2 = await show(r.h, blocked);
    expect(c2).toHaveTextContent('Cannot resume yet: You are not signed in to Claude Code.');
    await menu(user, c2);
    expect(screen.getByRole('menuitem', { name: 'Resume' })).toHaveAttribute('aria-disabled', 'true');
  });
  /** @req FR:reactor/sweep-driver/settings.card.on */
  it('turns Auto-sweep on from the menu only when the check passes, else says the first fix in one line', async () => {
    const user = userEvent.setup();
    let out: Preflight = { ok: false, checks: [{ id: 'auth', ok: false, reason: 'Sign in to Claude Code.' }] };
    const r = rig({ preflight: vi.fn(async () => out) });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, enabled: false, state: 'off' }));
    await menu(user, card);
    await user.click(screen.getByRole('menuitem', { name: 'Turn on Auto-sweep' }));
    expect(await within(card).findByText(/^Can't turn on: /)).toBeInTheDocument();
    expect(r.puts).not.toContainEqual({ 'queue.agent.auto': 'true' });
    out = { ok: true, checks: [] };
    await menu(user, card);
    await user.click(screen.getByRole('menuitem', { name: 'Turn on Auto-sweep' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.auto': 'true' }));
  });
  /**
   * @req FR:reactor/sweep-driver/settings.card.details
   * @req FR:reactor/sweep-driver/verify.page
   */
  it('keeps Run a test and the read-only worktrees folder in Details', async () => {
    const user = userEvent.setup();
    let done!: () => void;
    const verify = vi.fn(() => new Promise<undefined>((ok) => { done = () => ok(undefined); }));
    const r = rig({ verifyAi: vi.fn() });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, workspace: { root: '~/.xe/reactor/worktrees', worktrees: 2, branches: 2, diskMB: 10 } }, verify));
    await details(user);
    const body = within(card).getByRole('group', { name: 'Details' });
    expect(within(body).getByText('~/.xe/reactor/worktrees')).toBeInTheDocument();
    expect(within(body).queryByRole('textbox')).toBeNull();
    expect(within(body).getAllByRole('button').map((b) => b.textContent).filter(Boolean)).toEqual(['20 min', 'Run a test']);
    await user.click(within(body).getByRole('button', { name: 'Run a test' }));
    expect(verify).toHaveBeenCalledOnce();
    expect(badge(card)).toHaveTextContent('Checking');
    expect(line(card)).toHaveTextContent('Checking the AI connection…');
    done();
    await waitFor(() => expect(line(card)).toHaveTextContent('Not checked yet'));
  });
  /** @req FR:reactor/sweep-driver/settings.card.details */
  it('keeps Run a test off with the reason when the host cannot run the test', async () => {
    const user = userEvent.setup();
    const r = rig();
    const verify = vi.fn(async () => undefined);
    await show(r.h, driver(r.h as never, VIEW, verify));
    await details(user);
    const test = screen.getByRole('button', { name: 'Run a test' });
    expect(test).toHaveAttribute('aria-disabled', 'true');
    expect(test).toHaveAttribute('title', 'This version of the Reactor host cannot run the test yet.');
    await user.click(test);
    expect(verify).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/sweep-driver/settings.card.interval */
  it('says how often Auto-sweep looks in the Details summary and in Details, and edits the minutes in place from 1 to 120', async () => {
    const user = userEvent.setup();
    const r = rig();
    await show(r.h, driver(r.h as never, VIEW));
    expect(screen.getByTestId('details-summary')).toHaveTextContent('Every 20 min');
    await details(user);
    const body = screen.getByRole('group', { name: 'Details' });
    expect(within(body).getByTestId('auto-min')).toHaveTextContent('Looks every 20 min');
    await user.click(within(body).getByRole('button', { name: 'Edit Minutes between looks' }));
    const f = within(body).getByRole('spinbutton', { name: 'Minutes between looks' });
    await user.clear(f); await user.type(f, '0{Enter}');
    expect(await within(body).findByText('Enter a whole number from 1 to 120.')).toBeTruthy();
    expect(r.puts).not.toContainEqual({ 'queue.agent.autoMin': '0' });
    await user.clear(f); await user.type(f, '30{Enter}');
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.autoMin': '30' }));
  });
});

describe('the folds of the Sweep card', () => {
  /**
   * @req FR:reactor/sweep-driver/settings.card.fold
   * @req FR:reactor/sweep-driver/settings.card.details
   */
  it('folds Details, Limits, Catalyst repos, and Other repos by default, each with a one-line summary, and keeps an open fold open', async () => {
    const user = userEvent.setup();
    const r = rig({ catalyst: async () => cat() });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, workspace: { root: '/data/m', worktrees: 0, branches: 0, diskMB: 0 } }));
    await waitFor(() => expect(screen.getByTestId('health-summary')).toHaveTextContent('1 to upgrade'));
    expect([...card.querySelectorAll('.rx-sfold')].map((f) => f.getAttribute('aria-label'))).toEqual(['Details', 'Limits', 'Catalyst repos', 'Other repos']);
    expect([...card.querySelectorAll('.rx-chev2')].every((c) => c.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(screen.getByTestId('details-summary')).toHaveTextContent('Every 20 min');
    expect(screen.queryByText('/data/m', { selector: '.rx-kids *' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show details' }));
    expect(await screen.findByText('/data/m', { selector: '.rx-kids *' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('reactor.settings.folds')!)).toEqual({ details: true });
  });
  /** @req FR:reactor/board-page/settings.health */
  it('says all is well in the health summary when nothing needs the owner', async () => {
    const r = rig({ catalyst: async () => ({ current: '1.0.0', repos: { 'acme/app': { catalyst: true, version: '1.0.0' }, 'acme/web': { catalyst: true, version: '1.0.0' } } }) });
    await show(r.h);
    await waitFor(() => expect(screen.getByTestId('health-summary')).toHaveTextContent('All repos are healthy'));
  });
  /** @req FR:reactor/board-page/settings.health.size */
  it('holds the size of the last open health block with placeholder rows while it reads', async () => {
    const user = userEvent.setup();
    localStorage.setItem('reactor.settings.health.height', '220');
    const r = rig({ catalyst: () => new Promise(() => undefined) });
    await show(r.h);
    expect(screen.getByTestId('health-summary')).toHaveTextContent('Reading repos…');
    await user.click(screen.getByRole('button', { name: 'Show Catalyst repos' }));
    const sk = document.querySelector('.rx-hskel') as HTMLElement;
    expect(sk).toHaveStyle({ minHeight: '220px' });
    expect(sk.querySelectorAll('.rx-hsk').length).toBeGreaterThanOrEqual(5);
  });
  /** @req FR:reactor/board-page/settings.nest.group */
  it('puts each repo row under its collection header, one step in, in the health block', async () => {
    const user = userEvent.setup();
    await show(rig({ catalyst: async () => cat(), upgradeCatalyst: vi.fn() }).h);
    await user.click(await screen.findByRole('button', { name: 'Show Catalyst repos' }));
    const block = await screen.findByRole('group', { name: 'Needs upgrade' });
    expect([...block.children].map((c) => c.className.match(/rx-cat[gr]/)?.[0])).toEqual(['rx-catg', 'rx-catr']);
    // The header and the row each hold a 24px icon slot, so the row's icon starts where the header's name does.
    expect(block.querySelectorAll('.rx-cati')).toHaveLength(2);
  });
});

describe('the package manager of an install or an upgrade', () => {
  /** @req FR:reactor/board-page/settings.commands.repos.install.pm */
  it('picks the one the host finds, says where it came from, and passes the pick', async () => {
    const user = userEvent.setup();
    const installCatalyst = vi.fn(async () => ({ number: 1, url: 'u' }));
    const catalystPm = vi.fn(async () => ({ pm: 'pnpm', from: 'owner' }));
    await show(rig({ catalyst: async () => cat(), installCatalyst, catalystPm }).h);
    await user.click(await screen.findByRole('button', { name: 'Show other repos' }));
    await user.click(within(await screen.findByRole('group', { name: 'acme/web' })).getByRole('button', { name: 'More for acme/web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Install Catalyst…' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Install Catalyst in acme/web?' });
    const pm = within(dlg).getByRole('group', { name: 'Package manager' });
    expect(within(pm).getAllByRole('radio').map((x) => x.closest('label')!.textContent!.trim())).toEqual(['npm', 'pnpm', 'Yarn', 'Bun']);
    await waitFor(() => expect(within(pm).getByRole('radio', { name: 'pnpm' })).toBeChecked());
    expect(pm).toHaveTextContent('Most used in acme.');
    expect(catalystPm).toHaveBeenCalledWith('acme/web');
    await user.click(within(pm).getByRole('radio', { name: 'Bun' }));
    await user.click(within(dlg).getByRole('button', { name: 'Install' }));
    expect(installCatalyst).toHaveBeenCalledWith(expect.objectContaining({ repo: 'acme/web', pm: 'bun' }));
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade.pm */
  it('offers no pick in the upgrade dialog, names the package manager of the lock file, and leaves it to the host', async () => {
    const user = userEvent.setup();
    const upgradeCatalyst = vi.fn(async () => ({ number: 1, url: 'u' }));
    const catalystPm = vi.fn(async () => ({ pm: 'pnpm', from: 'repo' }));
    await show(rig({ catalyst: async () => cat(), upgradeCatalyst, catalystPm }).h);
    await user.click(await screen.findByRole('button', { name: 'Show Catalyst repos' }));
    await user.click(await screen.findByRole('button', { name: 'Upgrade via PR' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(within(dlg).queryAllByRole('radio')).toHaveLength(0);
    expect(within(dlg).queryByRole('group', { name: 'Package manager' })).toBeNull();
    expect(await within(dlg).findByText('pnpm')).toBeTruthy();
    expect(dlg).toHaveTextContent('Package manager');
    expect(dlg).not.toHaveTextContent('you pick');
    await user.click(within(dlg).getByRole('button', { name: 'Upgrade' }));
    expect(upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/app', version: '1.0.0' });
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade.pm */
  it('names no package manager in the upgrade dialog when the repo has no lock file', async () => {
    const user = userEvent.setup();
    const catalystPm = vi.fn(async () => ({ pm: 'yarn', from: 'owner' }));
    await show(rig({ catalyst: async () => cat(), upgradeCatalyst: vi.fn(async () => ({ number: 1, url: 'u' })), catalystPm }).h);
    await user.click(await screen.findByRole('button', { name: 'Show Catalyst repos' }));
    await user.click(await screen.findByRole('button', { name: 'Upgrade via PR' }));
    const dlg = await screen.findByRole('alertdialog');
    await waitFor(() => expect(catalystPm).toHaveBeenCalled());
    expect(dlg).not.toHaveTextContent('Yarn');
    expect(dlg).not.toHaveTextContent('Package manager');
  });
});

describe('the setup of the gauge popover', () => {
  /** @req FR:reactor/sweep-driver/settings.card.merge */
  it('shows no sweep manager step, and starts Auto-sweep only once every required check passes', async () => {
    const user = userEvent.setup();
    const out: Preflight = { ok: false, checks: [{ id: 'auth', ok: false, reason: 'x' }, { id: 'manager', ok: false, optional: true, reason: 'No Sweep Manager runs.' }] };
    const h = { ...rig().h, preflight: vi.fn(async () => out), manager: vi.fn(), startManager: vi.fn() };
    const onStart = vi.fn(async () => undefined);
    render(<AutoSetup host={h as never} onStart={onStart} onCancel={vi.fn()} />);
    const sheet = screen.getByRole('group', { name: 'Set up Auto-sweep' });
    expect(await within(sheet).findByText('You are not signed in to Claude Code.')).toBeInTheDocument();
    expect(within(sheet).queryByText(/manager|Optional/i)).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Start Auto-sweep' })).toBeDisabled();
    h.preflight.mockResolvedValue({ ok: true, checks: [] });
    await user.click(within(sheet).getByRole('button', { name: 'Recheck' }));
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Start Auto-sweep' })).toBeEnabled());
    await user.click(within(sheet).getByRole('button', { name: 'Start Auto-sweep' }));
    expect(onStart).toHaveBeenCalledOnce();
    expect(h.manager).not.toHaveBeenCalled();
  });
});
