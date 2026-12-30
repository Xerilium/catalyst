import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type CatalystView, type PolicyView, type QueueHost } from '../src';
import type { Driver } from '../src/driver';
import type { DriverView, Preflight } from '../src/capacity';
import { S } from '../src/strings';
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
  return { host, view, runs: [], history: [], log: [], error: '', stopping: null, stopAndSave: vi.fn(), forceStop: vi.fn(), sweepNow: vi.fn(), now: Date.now, refresh: vi.fn(), setEnabled: vi.fn(), autoRun: {} as never, verify, clearFailed: vi.fn(), setPaused: vi.fn(async () => undefined), resumeBlock: '', recheck: vi.fn(), stop: vi.fn(), readUsage: vi.fn(), readQueued: vi.fn(), cancelQueued: vi.fn() } as unknown as Driver;
}
const show = async (h: QueueHost, d?: Driver) => { render(<SettingsView host={h} driver={d} onDone={vi.fn()} />); return screen.findByRole('region', { name: 'Sweep' }); };
/** The AI platform row and the line under its name. */
const row = (card: HTMLElement) => card.querySelector('.rx-airow') as HTMLElement;
/** The Auto-sweep row and its state button. */
const auto = (card: HTMLElement) => card.querySelector('.rx-capr') as HTMLElement;
const line = (card: HTMLElement) => row(card).querySelector('.rx-aid > .rx-m') as HTMLElement;
/** Opens the state menu of the Auto-sweep row and answers its items. */
const menu = async (user: ReturnType<typeof userEvent.setup>, card: HTMLElement) => { await user.click(within(auto(card)).getByRole('button', { name: /^Auto-sweep: .*Open menu$/ })); return screen.findAllByRole('menuitem'); };
const cat = (): CatalystView => ({ current: '1.0.0', repos: { 'acme/app': { catalyst: true, version: '0.9.0' }, 'acme/web': { catalyst: false } } });

beforeEach(() => localStorage.clear());

describe('the AI platform row of the Sweep card', () => {
  const details = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Show details' }));
  const options = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Show options' }));
  /**
   * @req FR:reactor/sweep-driver/settings.card
   * @req FR:reactor/sweep-driver/settings.card.platform
   * @req FR:reactor/sweep-driver/settings.card.status
   * @req FR:reactor/sweep-driver/settings.card.merge
   */
  it('shows the platform like the Account row: the name with no balloon, who it is signed in as, and the model menu, with no badge, no switch, and no more menu', async () => {
    const manager = vi.fn();
    const r = rig({ verifyAi: vi.fn(), manager });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, verify: { ok: true, at: new Date().toISOString(), durationMs: 900 }, agent: { email: 'me@example.org' } }));
    expect(row(card).querySelector('.rx-acav svg')).not.toBeNull();
    expect(within(row(card)).getByText('Claude Code')).toBeInTheDocument();
    expect(line(card)).toHaveTextContent('Signed in as me@example.org via Claude CLI');
    expect(within(row(card)).queryByRole('status')).toBeNull();
    expect(within(row(card)).queryByRole('button', { name: 'Information' })).toBeNull();
    expect(within(row(card)).getByRole('button', { name: /^Model and effort/ })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'More for Sweep' })).toBeNull();
    expect(within(card).queryByRole('switch')).toBeNull();
    expect(card).not.toHaveTextContent(/manager|Test\b|24|hour|expire/i);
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
    // No disc: the spark has its own orange as its SVG ships it, and is grey until a tool is connected. @req FR:reactor/sweep-driver/settings.card.platform.icon
    expect(av(card).querySelector('path')).toHaveStyle({ fill: 'hsl(14.8, 63.1%, 59.6%)' });
    cleanup();
    card = await show(r.h, driver(r.h as never, VIEW));
    expect(av(card).querySelector('path')).toHaveStyle({ fill: 'currentColor' });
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
  /** @req FR:reactor/sweep-driver/settings.card.auto */
  it('shows the state of Auto-sweep in its own row, in the component of the Sweep popover: Running, Paused, and Off', async () => {
    const r = rig();
    for (const [view, word] of [[VIEW, 'Running'], [{ ...VIEW, state: 'waiting' }, 'Running'], [{ ...VIEW, state: 'paused', pausedBy: 'owner' }, 'Paused']] as const) {
      const card = await show(r.h, driver(r.h as never, view as DriverView));
      expect(within(card.querySelector('.rx-sfold[aria-label="Auto-sweep"]') as HTMLElement).getAllByText('Auto-sweep').length).toBeGreaterThan(0);
      expect(card.querySelectorAll('.rx-capr .rx-capsd')).toHaveLength(0);
      expect(within(auto(card)).getByRole('button', { name: `Auto-sweep: ${word}. Open menu` })).toBeInTheDocument();
      cleanup();
    }
    const card = await show(r.h, driver(r.h as never, { ...VIEW, enabled: false, state: 'off' }));
    expect(within(auto(card)).getByRole('button', { name: 'Auto-sweep: Disabled. Open menu' })).toBeInTheDocument();
  });
  /** @req FR:reactor/sweep-driver/settings.card.runin */
  // @req FR:reactor/sweep-driver/settings.options.group
  it('puts Run in in the Options group as a toggle of This Mac and Cloud with an icon each, and saves the default', async () => {
    const user = userEvent.setup();
    const r = rig({ preflight: vi.fn(async () => ({ ok: true, checks: [] })) });
    const card = await show(r.h, driver(r.h as never, VIEW));
    await options(user);
    const group = within(card).getByRole('group', { name: 'Run in' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['This computer', 'Cloud']);
    for (const b of buttons) expect(b.querySelector('svg')).not.toBeNull();
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
    await user.click(buttons[1]!);
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.runIn': 'cloud' }));
  });
  /** @req FR:reactor/board-page/settings.adoptbots */
  it('offers Drive bot PRs in Options, off by default, with its info, and saves the switch', async () => {
    const user = userEvent.setup();
    const r = rig({ preflight: vi.fn(async () => ({ ok: true, checks: [] })) });
    const card = await show(r.h, driver(r.h as never, VIEW));
    await options(user);
    const sw = within(card).getByRole('switch', { name: 'Work on bot PRs (Dependabot, Renovate)' });
    expect(sw).not.toBeChecked();
    await user.click(sw);
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.adoptBots': 'true' }));
  });
  /** @req FR:reactor/sweep-driver/settings.card.cleanup */
  it('cleans up working folders on one click and says how many it removed', async () => {
    const user = userEvent.setup();
    const clean = vi.fn(async () => ({ worktrees: 3, kept: 1 }));
    const r = rig({ cleanWorktrees: clean, preflight: vi.fn(async () => ({ ok: true, checks: [] })) });
    const card = await show(r.h, driver(r.h as never, VIEW));
    await options(user);
    await user.click(within(card).getByRole('button', { name: 'Clean up now' }));
    expect(clean).toHaveBeenCalledTimes(1);
    expect(await within(card).findByText('Cleaned 3 working folders.')).toBeInTheDocument();
  });
  /** @req FR:reactor/sweep-driver/settings.card.autoresolve */
  it('offers the Resolve answered review threads switch, on when unset, and saves it off', async () => {
    const user = userEvent.setup();
    const r = rig({ preflight: vi.fn(async () => ({ ok: true, checks: [] })) });
    const card = await show(r.h, driver(r.h as never, VIEW));
    await options(user);
    const sw = within(card).getByRole('switch', { name: 'Resolve answered review threads' });
    expect(sw).toBeChecked();
    await user.click(sw);
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.autoResolve': 'false' }));
  });
  /** @req FR:reactor/sweep-driver/settings.card.web */
  it('offers Let agents read sites, off when unset, and shows the sites field only while it is on', async () => {
    const user = userEvent.setup();
    const puts: Record<string, string>[] = [];
    const vals: Record<string, string> = { 'queue.owners': 'acme' };
    const r = rig({ preflight: vi.fn(async () => ({ ok: true, checks: [] })), policy: vi.fn(async (next?: Record<string, string>) => { if (next) { puts.push(next); Object.assign(vals, next); } return { file: '/x', values: { ...vals }, repos: [] }; }) });
    const card = await show(r.h, driver(r.h as never, VIEW));
    await options(user);
    const sw = within(card).getByRole('switch', { name: 'Let agents read sites' });
    expect(sw).not.toBeChecked();
    expect(within(card).queryByRole('textbox', { name: 'Sites agents may read' })).toBeNull();
    await user.click(sw);
    await waitFor(() => expect(puts).toContainEqual({ 'queue.agent.web': 'true' }));
    await waitFor(() => expect(within(card).getByRole('switch', { name: 'Let agents read sites' })).toBeChecked());
    const box = await within(card).findByRole('textbox', { name: 'Sites agents may read' });
    await user.type(box, 'github.com');
    await user.tab();
    await waitFor(() => expect(puts).toContainEqual({ 'queue.agent.webSites': 'github.com' }));
  });
  /** @req FR:reactor/sweep-driver/settings.card.worktreedays */
  it('shows the cleanup age as a slider in Limits, 7 days by default', async () => {
    const user = userEvent.setup();
    const r = rig();
    const card = await show(r.h, driver(r.h as never, VIEW));
    await user.click(screen.getByRole('button', { name: /Show limits/ }));
    expect(within(card).getByRole('slider', { name: 'Cleanup age' })).toHaveValue('7');
  });
  /** @req FR:reactor/sweep-driver/settings.card.error */
  it('says the reason in place of Signed in, with Details that opens a flyout with Test connection', async () => {
    const user = userEvent.setup();
    const verify = vi.fn(async () => undefined);
    const r = rig({ verifyAi: vi.fn() });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, verify: { ok: false, at: new Date(Date.now() - 120_000).toISOString(), durationMs: 10, error: 'Claude Code is signed out.' }, agent: { email: 'me@example.org' } }, verify));
    expect(within(row(card)).getByRole('alert')).toHaveTextContent('Claude Code is signed out.');
    expect(row(card)).not.toHaveTextContent(/Signed in/);
    await user.click(within(row(card)).getByRole('button', { name: 'Details' }));
    const fly = await screen.findByRole('dialog', { name: 'AI connection' });
    expect(fly).toHaveTextContent('Claude Code is signed out.');
    expect(fly).toHaveTextContent('Checked 2 min ago.');
    await user.click(within(fly).getByRole('button', { name: 'Test connection' }));
    expect(verify).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: 'AI connection' })).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/settings.card.auto */
  it('puts Pause and Stop and save in the menu of the Auto-sweep row, each with an icon', async () => {
    const user = userEvent.setup();
    const r = rig({ preflight: vi.fn(async () => ({ ok: true, checks: [] })) });
    const d = driver(r.h as never, VIEW);
    const card = await show(r.h, d);
    const items = await menu(user, card);
    expect(items.map((i) => i.textContent)).toEqual(['Start sweep', 'Refresh all', 'Pause', 'Finish current work, then stop', 'Stop and save']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    await user.click(screen.getByRole('menuitem', { name: /^Pause/ }));
    expect(d.setPaused).toHaveBeenCalledWith(true);
  });
  /** @req FR:reactor/sweep-driver/settings.card.menu @req FR:reactor/sweep-driver/settings.card.status */
  it('offers Resume in the menu while paused, off with the reason when a check fails', async () => {
    const user = userEvent.setup();
    const r = rig();
    const d = driver(r.h as never, { ...VIEW, state: 'paused', pausedBy: 'owner' });
    const card = await show(r.h, d);
    await menu(user, card);
    await user.click(screen.getByRole('menuitem', { name: /^Resume/ }));
    expect(d.setPaused).toHaveBeenCalledWith(false);
    cleanup();
    const blocked = { ...driver(r.h as never, { ...VIEW, state: 'paused', pausedBy: 'driver' }), resumeBlock: 'You are not signed in to Claude Code.' } as Driver;
    const c2 = await show(r.h, blocked);
    expect(c2).toHaveTextContent('Cannot resume yet: You are not signed in to Claude Code.');
    await menu(user, c2);
    expect(screen.getByRole('menuitem', { name: /^Resume/ })).toHaveAttribute('aria-disabled', 'true');
  });
  /** @req FR:reactor/sweep-driver/settings.card.on */
  it('turns Auto-sweep on from its row only when the check passes, else says the first fix in one line', async () => {
    const user = userEvent.setup();
    let out: Preflight = { ok: false, checks: [{ id: 'auth', ok: false, reason: 'Sign in to Claude Code.' }] };
    const r = rig({ preflight: vi.fn(async () => out) });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, enabled: false, state: 'off' }));
    await user.click(within(auto(card)).getByRole('button', { name: /Disabled/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Start' }));
    expect(await within(card).findByText(/^Cannot turn on: /)).toBeInTheDocument();
    expect(r.puts).not.toContainEqual({ 'queue.agent.auto': 'true' });
    out = { ok: true, checks: [] };
    await user.click(within(auto(card)).getByRole('button', { name: /Disabled/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Start' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.auto': 'true' }));
  });
  /**
   * @req FR:reactor/sweep-driver/settings.card.details
   * @req FR:reactor/sweep-driver/verify.page
   * @req FR:reactor/sweep-driver/settings.options.group
   */
  it('keeps Test connection and the read-only working folders folder in Options', async () => {
    const user = userEvent.setup();
    let done!: () => void;
    const verify = vi.fn(() => new Promise<undefined>((ok) => { done = () => ok(undefined); }));
    const r = rig({ verifyAi: vi.fn() });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, workspace: { root: '~/.xe/reactor/worktrees', worktrees: 2, branches: 2, diskMB: 10 } }, verify));
    await options(user);
    const body = within(card).getByRole('group', { name: 'Options' });
    expect(within(body).getByText('~/.xe/reactor/worktrees')).toBeInTheDocument();
    expect(within(body).queryByRole('textbox')).toBeNull();
    expect(within(body).getAllByRole('button').map((b) => b.textContent).filter(Boolean)).toEqual(['Test connection']);
    await user.click(within(body).getByRole('button', { name: 'Test connection' }));
    expect(verify).toHaveBeenCalledOnce();
    expect(line(card)).toHaveTextContent('Checking the AI connection…');
    done();
    await waitFor(() => expect(line(card)).toHaveTextContent('Not checked yet'));
  });
  /** @req FR:reactor/sweep-driver/settings.card.details */
  it('keeps Test connection off with the reason when the host cannot run the test', async () => {
    const user = userEvent.setup();
    const r = rig();
    const verify = vi.fn(async () => undefined);
    await show(r.h, driver(r.h as never, VIEW, verify));
    await options(user);
    const test = screen.getByRole('button', { name: 'Test connection' });
    expect(test).toHaveAttribute('aria-disabled', 'true');
    expect(test).toHaveAttribute('title', 'This version of the Reactor host cannot run the test yet.');
    await user.click(test);
    expect(verify).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/sweep-driver/settings.card.interval */
  /** @req FR:reactor/sweep-driver/settings.autosweep.group */
  it('says how often Auto-sweep looks in the Details summary and in Details, and edits the minutes in place from 1 to 120', async () => {
    const user = userEvent.setup();
    const r = rig();
    await show(r.h, driver(r.h as never, VIEW));
    expect(screen.getByTestId('details-summary')).toHaveTextContent('Every 20 min');
    await details(user);
    const body = screen.getByRole('group', { name: 'Auto-sweep' });
    expect(within(body).getByTestId('auto-min')).toHaveTextContent('Auto-sweep runs every 20 min');
    await user.click(within(body).getByRole('button', { name: 'Edit Minutes between sweeps' }));
    const f = within(body).getByRole('spinbutton', { name: 'Minutes between sweeps' });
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
  /** @req FR:reactor/sweep-driver/settings.options.group */
  /** @req FR:reactor/sweep-driver/settings.autosweep.group */
  // @req FR:reactor/sweep-driver/status.defaults.sections
  it('folds Options, Auto-sweep, Limits, Catalyst repos, and Other repos by default, each with a one-line summary, and keeps an open fold open', async () => {
    const user = userEvent.setup();
    const r = rig({ catalyst: async () => cat() });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, workspace: { root: '/data/m', worktrees: 0, branches: 0, diskMB: 0 } }));
    await waitFor(() => expect(screen.getByTestId('health-summary')).toHaveTextContent('1 to upgrade'));
    expect([...card.querySelectorAll('.rx-sfold')].map((f) => f.getAttribute('aria-label'))).toEqual(['Options', 'Auto-sweep', 'Limits', 'Catalyst repos', 'Other repos']);
    expect([...card.querySelectorAll('.rx-chev2')].every((c) => c.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(screen.getByTestId('details-summary')).toHaveTextContent('Every 20 min');
    expect(screen.queryByText('/data/m', { selector: '.rx-kids *' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show options' }));
    expect(await screen.findByText('/data/m', { selector: '.rx-kids *' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('reactor.settings.folds')!)).toEqual({ options: true });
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
    await user.click(within(await screen.findByRole('group', { name: 'acme / web' })).getByRole('button', { name: 'More for acme / web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Install Catalyst…' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Install Catalyst in acme / web?' });
    const pm = within(dlg).getByRole('group', { name: 'Package manager' });
    expect(within(pm).getAllByRole('radio').map((x) => x.closest('label')!.textContent!.trim())).toEqual(['npm', 'pnpm', 'Yarn', 'Bun']);
    await waitFor(() => expect(within(pm).getByRole('radio', { name: 'pnpm' })).toBeChecked());
    expect(pm).toHaveTextContent('Most used in acme.');
    expect(catalystPm).toHaveBeenCalledWith('acme/web');
    await user.click(within(pm).getByRole('radio', { name: 'Bun' }));
    await user.click(within(dlg).getByRole('button', { name: 'Install' }));
    expect(installCatalyst).toHaveBeenCalledWith(expect.objectContaining({ repo: 'acme/web', pm: 'bun' }));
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
    await user.click(within(sheet).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Start Auto-sweep' })).toBeEnabled());
    await user.click(within(sheet).getByRole('button', { name: 'Start Auto-sweep' }));
    expect(onStart).toHaveBeenCalledOnce();
    expect(h.manager).not.toHaveBeenCalled();
  });
});

describe('the Settings summary by status', () => {
  const sections = (card: HTMLElement) => [...card.querySelectorAll('.rx-sfold')].map((f) => f.getAttribute('aria-label'));
  /** @req FR:reactor/sweep-driver/status.settings */
  it.each([
    ['1 disabled and never signed in', { enabled: false, state: 'off', signIn: 'none' }, 'Sign in to turn on AI actions'],
    ['7 sign-in expired', { state: 'waiting', hold: 'check', signIn: 'expired' }, 'Sign-in expired'],
  ])('%s: a simple error, a Sign in button instead of the model picker, and no Options, Auto-sweep, or Limits', async (_, over, text) => {
    const user = userEvent.setup();
    const r = rig();
    const d = driver(r.h as never, { ...VIEW, ...over } as DriverView);
    const card = await show(r.h, d);
    expect(within(row(card)).getByRole('alert')).toHaveTextContent(text);
    await user.click(within(row(card)).getByRole('button', { name: 'Sign in' }));
    expect(d.setPaused).toHaveBeenCalledWith(false);
    expect(within(row(card)).queryByRole('button', { name: /Model/ })).toBeNull();
    expect(sections(card)).not.toEqual(expect.arrayContaining(['Options']));
    expect(sections(card)).not.toEqual(expect.arrayContaining(['Limits']));
    expect(sections(card)).not.toEqual(expect.arrayContaining(['Auto-sweep']));
  });
  /** @req FR:reactor/sweep-driver/status.settings */
  it('2, 3, 4, 5, 6: signed in keeps the model picker and the Options, Auto-sweep, and Limits groups with no error', async () => {
    for (const over of [{ enabled: false, state: 'off' }, {}, { state: 'paused' }, { state: 'waiting', hold: 'load', reason: 'CPU 92% over 85%' }]) {
      cleanup();
      const r = rig();
      const card = await show(r.h, driver(r.h as never, { ...VIEW, ...over } as DriverView));
      expect(within(row(card)).queryByRole('alert')).toBeNull();
      expect(within(row(card)).getByRole('button', { name: /^Model/ })).toBeInTheDocument();
      expect(sections(card)).toEqual(expect.arrayContaining(['Options', 'Auto-sweep', 'Limits']));
    }
  });
  /** @req FR:reactor/sweep-driver/status.settings */
  it('8: a full setup block names the required action as the button; a partial one keeps the model picker and says what is needed', async () => {
    const r = rig();
    const full = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'full', label: 'Install Claude Code' } } as DriverView));
    expect(within(row(full)).getByRole('alert')).toHaveTextContent('Install Claude Code');
    expect(within(row(full)).getByRole('button', { name: 'Install Claude Code' })).toBeInTheDocument();
    cleanup();
    const part = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'partial', label: 'Set up cloud runs' } } as DriverView));
    expect(within(row(part)).getByRole('alert')).toHaveTextContent('Set up cloud runs');
    expect(within(row(part)).getByRole('button', { name: /^Model/ })).toBeInTheDocument();
  });
  /** @req FR:reactor/sweep-driver/status.quota.severity */
  it('the quota summary has the tone and the status icon', async () => {
    const r = rig();
    const card = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', quota: { resetAt: new Date(Date.now() + 40 * 60_000).toISOString() } } as DriverView));
    const line = within(row(card)).getByRole('alert');
    expect(line.closest('[data-tone]')?.getAttribute('data-tone')).toBe('error');
    expect(line.querySelector('.rx-si[data-tone=critical] svg')).toBeTruthy();
  });
  /** @req FR:reactor/sweep-driver/status.settings */
  it('9: the GitHub quota says when it resets in the summary', async () => {
    const r = rig();
    const card = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', quota: { resetAt: '2026-12-13T12:30:00Z' } } as DriverView));
    expect(within(row(card)).getByRole('alert')).toHaveTextContent(/^GitHub rate limit reached\. Resumes /);
  });
});

describe('the fixes behind the setup button and the quota', () => {
  /** @req FR:reactor/sweep-driver/status.settings.fix */
  it.each([
    ['Install Claude Code', 'claude', 'Install Claude Code, then try again.'],
    ['Set up cloud runs', 'cloud', 'Sign in to the GitHub CLI to run in the cloud.'],
  ])('%s opens Details with the fix text, as the %s check', async (label, check, fix) => {
    const user = userEvent.setup();
    const r = rig();
    const card = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'full', label, check, fix } } as DriverView));
    await user.click(within(row(card)).getByRole('button', { name: label }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(fix);
  });
  /** @req FR:reactor/sweep-driver/status.settings.fix */
  it('Fix the Auto-sweep limits opens the Limits group', async () => {
    const user = userEvent.setup();
    const r = rig();
    const card = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'full', label: 'Fix the Auto-sweep limits', check: 'limits' } } as DriverView));
    expect(within(card).getByRole('button', { name: 'Show limits' })).toBeInTheDocument();
    await user.click(within(row(card)).getByRole('button', { name: 'Fix the Auto-sweep limits' }));
    expect(await within(card).findByRole('button', { name: 'Hide limits' })).toBeInTheDocument();
  });
  /** @req FR:reactor/sweep-driver/status.settings.fix */
  it('Fix the AI test runs the connection test', async () => {
    const user = userEvent.setup();
    const r = rig({ verifyAi: vi.fn() });
    const verify = vi.fn(async () => undefined);
    const card = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'full', label: 'Fix the AI test', check: 'ai' } } as DriverView, verify));
    await user.click(within(row(card)).getByRole('button', { name: 'Fix the AI test' }));
    expect(verify).toHaveBeenCalledOnce();
  });
  /** @req FR:reactor/sweep-driver/status.quota */
  it('shows the host quota detail behind a Details link in Settings', async () => {
    const user = userEvent.setup();
    const r = rig();
    const card = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', quota: { resetAt: '2026-12-13T12:30:00Z', detail: 'GitHub allows 5,000 reads an hour; 3 are left.' } } as DriverView));
    await user.click(within(row(card)).getByRole('button', { name: 'Details' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('GitHub allows 5,000 reads an hour; 3 are left.');
  });
  /** @req FR:reactor/sweep-driver/status.settings.cloud */
  describe('the cloud folder', () => {
    const open = async (puts?: Record<string, string>[]) => {
      const user = userEvent.setup();
      const r = rig({ policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) puts?.push(next); return { file: '/x', values: { 'queue.owners': 'acme', 'queue.agent.runIn': 'cloud' }, repos: [] }; }) });
      const card = await show(r.h, driver(r.h as never, { ...VIEW, cloudDir: { path: '/work/cloud', default: '/work/cloud', custom: false } } as DriverView));
      await user.click(within(card).getByRole('button', { name: 'Show options' }));
      return { user, field: (await within(card).findByRole('textbox', { name: 'Cloud folder' })) as HTMLInputElement };
    };
    it('shows the folder in an editable field', async () => {
      const { field } = await open();
      expect(field.value).toBe('/work/cloud');
    });
    it.each([['/data/cloud'], ['~/cloud'], ['C:\\cloud'], ['']])('saves %j', async (path) => {
      const puts: Record<string, string>[] = [];
      const { user, field } = await open(puts);
      await user.clear(field);
      if (path) await user.type(field, path);
      await user.tab();
      await waitFor(() => expect(puts).toContainEqual({ 'queue.agent.cloudDir': path }));
    });
    it('flags a relative path and does not save it', async () => {
      const puts: Record<string, string>[] = [];
      const { user, field } = await open(puts);
      await user.clear(field);
      await user.type(field, 'cloud/here');
      await user.tab();
      expect(await screen.findByRole('alert')).toHaveTextContent('Use a full path');
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(puts).toEqual([]);
    });
  });
  /** @req FR:reactor/sweep-driver/status.settings.state */
  it('styles the state button of the Auto-sweep group as a rounded square tinted in the state color, with readable text', () => {
    const css = readFileSync(join(__dirname, '../src/page.css'), 'utf8');
    expect(css).toMatch(/\.rx-capr \.rx-capst \{[^}]*border-radius: var\(--gen-radius-m\)/);
    const fill = (tone: string, token: string) => expect(css).toMatch(new RegExp('\\.rx-capr \\.rx-capst\\[data-tone=' + tone + '\\] \\{[^}]*background: var\\(--gen-color-status-' + token + '-bg\\)[^}]*color: var\\(--gen-color-status-' + token + '-fg\\)'));
    fill('ok', 'success'); fill('warn', 'warning'); fill('over', 'warning'); fill('error', 'error');
  });
  /** @req FR:reactor/sweep-driver/status.settings.state */
  it.each([
    ['running', {}, 'ok'],
    ['a full block', { block: { kind: 'setup', level: 'full', label: 'Fix the AI test' } }, 'error'],
    ['a partial block', { block: { kind: 'setup', level: 'partial', label: 'Set up cloud runs' } }, 'warn'],
    ['the quota', { quota: { resetAt: '2026-12-13T12:30:00Z' } }, 'warn'],
    ['paused', { enabled: true, state: 'paused' }, 'paused'],
  ])('marks the state button by tone for %s', async (_n, extra, tone) => {
    const r = rig();
    const card = await show(r.h, driver(r.h as never, { ...VIEW, ...extra } as DriverView));
    await waitFor(() => expect(auto(card).querySelector('.rx-capst')).toHaveAttribute('data-tone', tone));
  });
  /** @req FR:reactor/sweep-driver/settings.limits.text */
  it('ends the CPU and memory limit info in the word limit', () => {
    expect(S.sCpuInfo).toMatch(/limit\.$/);
    expect(S.sMemInfo).toMatch(/limit\.$/);
  });
  /**
   * @req FR:reactor/sweep-driver/status.defaults.error
   * @req FR:reactor/sweep-driver/status.defaults.config
   * @req FR:reactor/sweep-driver/status.defaults.sections
   */
  it('shows the model picker, no error, and Options, Auto-sweep, and Limits when nothing is wrong', async () => {
    const r = rig();
    const card = await show(r.h, driver(r.h as never, VIEW));
    expect(within(row(card)).getByRole('button', { name: /^Model and effort/ })).toBeInTheDocument();
    expect(within(row(card)).queryByTestId('ai-simple')).toBeNull();
    expect([...card.querySelectorAll('.rx-sfold')].map((f) => f.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Options', 'Auto-sweep', 'Limits']));
  });
  /** @req FR:reactor/sweep-driver/status.defaults.error */
  it('puts the detailed error behind Details and shows the simple one for a known scenario', async () => {
    const r = rig();
    const card = await show(r.h, driver(r.h as never, { ...VIEW, state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'full', label: 'Fix the AI test', check: 'ai', fix: 'The AI test said: connection refused.' } } as DriverView));
    expect(within(row(card)).getByTestId('ai-simple')).not.toHaveTextContent('connection refused');
    await userEvent.setup().click(within(row(card)).getByRole('button', { name: 'Details' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('connection refused');
  });
});

describe('one Auto-sweep group', () => {
  /** @req FR:reactor/sweep-driver/settings.autosweep.group */
  it('holds the state button in the group header and shows no separate Auto-sweep row', async () => {
    const r = rig();
    const card = await show(r.h, driver(r.h as never, VIEW));
    const fold = card.querySelector('.rx-sfold[aria-label="Auto-sweep"]') as HTMLElement;
    expect(fold.querySelector('.rx-fold .rx-capst')).toBeTruthy();
    expect(card.querySelectorAll('.rx-capr')).toHaveLength(1);
    expect(card.querySelectorAll('.rx-capt')).toHaveLength(0);
  });
});
