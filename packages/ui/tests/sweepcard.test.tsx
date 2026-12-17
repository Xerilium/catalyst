import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
const line = (card: HTMLElement) => card.querySelector('.rx-vline') as HTMLElement;
const cat = (): CatalystView => ({ current: '1.0.0', repos: { 'acme/app': { catalyst: true, version: '0.9.0' }, 'acme/web': { catalyst: false } } });

beforeEach(() => localStorage.clear());

describe('the health line of the runner', () => {
  /** @req FR:reactor/sweep-driver/settings.card.verify */
  it('says Not verified and keeps the dot neutral while Auto-run runs with no passing test', async () => {
    const r = rig({ verifyAi: vi.fn() });
    const card = await show(r.h, driver(r.h as never, VIEW));
    expect(line(card)).toHaveAttribute('data-health', 'none');
    expect(line(card)).toHaveTextContent('Not verified');
    expect(card.querySelector('.rx-runner .rx-mst')).not.toHaveAttribute('data-proven');
    expect(within(line(card)).getByRole('button', { name: 'Test' })).toBeEnabled();
  });
  /** @req FR:reactor/sweep-driver/settings.card.verify */
  it('says Verified with the time of the last passing test', async () => {
    const r = rig({ verifyAi: vi.fn() });
    const at = new Date(); at.setHours(9, 5, 0, 0);
    const card = await show(r.h, driver(r.h as never, { ...VIEW, verify: { ok: true, at: at.toISOString(), durationMs: 900 } }));
    expect(line(card)).toHaveAttribute('data-health', 'ok');
    expect(line(card)).toHaveTextContent(/^Verified 9:05/);
    expect(card.querySelector('.rx-runner .rx-mst')).toHaveAttribute('data-proven', 'true');
  });
  /** @req FR:reactor/sweep-driver/settings.card.verify */
  it('says Failing with the reason of the last test, never Verified', async () => {
    const r = rig({ verifyAi: vi.fn() });
    const card = await show(r.h, driver(r.h as never, { ...VIEW, verify: { ok: false, at: new Date().toISOString(), durationMs: 10, error: 'Claude Code is signed out.' } }));
    expect(line(card)).toHaveAttribute('data-health', 'fail');
    expect(line(card)).toHaveTextContent('Failing: Claude Code is signed out.');
    expect(within(card).queryByText(/^Verified/)).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/settings.card.verify */
  it('runs the test of the driver from Test, and says Testing… while it runs', async () => {
    const user = userEvent.setup();
    let done!: () => void;
    const verify = vi.fn(() => new Promise<undefined>((ok) => { done = () => ok(undefined); }));
    const r = rig({ verifyAi: vi.fn() });
    const card = await show(r.h, driver(r.h as never, VIEW, verify));
    await user.click(within(line(card)).getByRole('button', { name: 'Test' }));
    expect(verify).toHaveBeenCalledOnce();
    expect(line(card)).toHaveTextContent('Testing…');
    expect(within(line(card)).getByRole('button', { name: 'Test' })).toHaveAttribute('aria-disabled', 'true');
    done();
    await waitFor(() => expect(line(card)).toHaveTextContent('Not verified'));
  });
  /** @req FR:reactor/sweep-driver/settings.card.verify */
  it('keeps Test off with the reason when the host cannot run the test', async () => {
    const user = userEvent.setup();
    const r = rig();
    const verify = vi.fn(async () => undefined);
    const card = await show(r.h, driver(r.h as never, VIEW, verify));
    const test = within(line(card)).getByRole('button', { name: 'Test' });
    expect(test).toHaveAttribute('aria-disabled', 'true');
    expect(test).toHaveAttribute('title', 'This version of the Reactor host cannot run the test yet.');
    expect(within(card).getByText('This version of the Reactor host cannot run the test yet.')).toBeInTheDocument();
    await user.click(test);
    expect(verify).not.toHaveBeenCalled();
  });
});

describe('the folds of the Sweep card', () => {
  /**
   * @req FR:reactor/sweep-driver/settings.card.fold
   * @req FR:reactor/sweep-driver/settings.card.details
   */
  it('folds Details, Limits, Catalyst repo health, and Non-Catalyst repos by default, each with a one-line summary, and keeps an open fold open', async () => {
    const user = userEvent.setup();
    const r = rig({ catalyst: async () => cat(), manager: async () => ({ status: 'not-found', folder: '/data/m', defaultFolder: '/data/m', maxWorkers: 3 }) });
    const card = await show(r.h);
    await waitFor(() => expect(screen.getByTestId('health-summary')).toHaveTextContent('1 to upgrade · 1 without Catalyst'));
    expect([...card.querySelectorAll('.rx-sfold')].map((f) => f.getAttribute('aria-label'))).toEqual(['Details', 'Limits', 'Catalyst repo health', 'Non-Catalyst repos']);
    expect([...card.querySelectorAll('.rx-chev2')].every((c) => c.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(screen.getByTestId('details-summary')).toHaveTextContent('Sweep manager: Not started');
    expect(screen.queryByText('/data/m')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show details' }));
    expect(await screen.findByText('/data/m')).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: 'Show Catalyst repo health' }));
    const sk = document.querySelector('.rx-hskel') as HTMLElement;
    expect(sk).toHaveStyle({ minHeight: '220px' });
    expect(sk.querySelectorAll('.rx-hsk').length).toBeGreaterThanOrEqual(5);
  });
  /** @req FR:reactor/board-page/settings.nest.group */
  it('puts each repo row under its collection header, one step in, in the health block', async () => {
    const user = userEvent.setup();
    await show(rig({ catalyst: async () => cat(), upgradeCatalyst: vi.fn() }).h);
    await user.click(await screen.findByRole('button', { name: 'Show Catalyst repo health' }));
    const block = await screen.findByRole('group', { name: 'Needs upgrade' });
    expect([...block.children].map((c) => c.className.match(/rx-cat[gr]/)?.[0])).toEqual(['rx-catg', 'rx-catr']);
    // The header and the row each hold a 24px icon slot, so the row's icon starts where the header's name does.
    expect(block.querySelectorAll('.rx-cati')).toHaveLength(2);
  });
});

describe('the package manager of an install or an upgrade', () => {
  /** @req FR:reactor/board-page/settings.health.install.pm */
  it('picks the one the host finds, says where it came from, and passes the pick', async () => {
    const user = userEvent.setup();
    const installCatalyst = vi.fn(async () => ({ number: 1, url: 'u' }));
    const catalystPm = vi.fn(async () => ({ pm: 'pnpm', from: 'owner' }));
    await show(rig({ catalyst: async () => cat(), installCatalyst, catalystPm }).h);
    await user.click(await screen.findByRole('button', { name: 'Show Catalyst repo health' }));
    await user.click(await within(await screen.findByRole('group', { name: 'acme/web' })).findByRole('button', { name: 'Install…' }));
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
    await user.click(await screen.findByRole('button', { name: 'Show Catalyst repo health' }));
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
    await user.click(await screen.findByRole('button', { name: 'Show Catalyst repo health' }));
    await user.click(await screen.findByRole('button', { name: 'Upgrade via PR' }));
    const dlg = await screen.findByRole('alertdialog');
    await waitFor(() => expect(catalystPm).toHaveBeenCalled());
    expect(dlg).not.toHaveTextContent('Yarn');
    expect(dlg).not.toHaveTextContent('Package manager');
  });
});

describe('the setup of the gauge popover', () => {
  /** @req FR:reactor/sweep-driver/preflight.page.manager */
  it('offers the optional manager step first, with its folder, and starts Auto-run only once every required check passes', async () => {
    const user = userEvent.setup();
    const out: Preflight = { ok: false, checks: [{ id: 'auth', ok: false, reason: 'x' }, { id: 'manager', ok: false, optional: true, reason: 'No Sweep Manager runs.' }] };
    const startManager = vi.fn(async () => ({ status: 'running' as const, folder: '/work/m', defaultFolder: '/work/m', maxWorkers: 3 }));
    const h = { ...rig().h, preflight: vi.fn(async () => out), manager: vi.fn(async () => ({ status: 'not-found' as const, folder: '/work/m', defaultFolder: '/work/m', maxWorkers: 3 })), startManager, confirm: vi.fn(async () => true) };
    const onStart = vi.fn(async () => undefined);
    render(<AutoSetup host={h as never} onStart={onStart} onCancel={vi.fn()} />);
    const sheet = screen.getByRole('group', { name: 'Set up auto-run' });
    expect(await within(sheet).findByText('Folder: /work/m')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Start auto-run' })).toBeDisabled();
    await user.click(within(sheet).getByRole('button', { name: 'Start manager' }));
    await waitFor(() => expect(startManager).toHaveBeenCalled());
    h.preflight.mockResolvedValue({ ok: true, checks: [] });
    await user.click(within(sheet).getByRole('button', { name: 'Recheck' }));
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Start auto-run' })).toBeEnabled());
    await user.click(within(sheet).getByRole('button', { name: 'Start auto-run' }));
    expect(onStart).toHaveBeenCalledOnce();
  });
});
