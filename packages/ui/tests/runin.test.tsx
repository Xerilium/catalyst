import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type CloudSetupEvent, type CloudSetupState, type PolicyView, type QueueHost } from '../src';
import type { Preflight } from '../src/capacity';
import { firstFix } from '../src/autoRun';

const OK: Preflight = { ok: true, checks: [{ id: 'claude', ok: true, reason: '' }, { id: 'auth', ok: true, reason: '' }, { id: 'limits', ok: true, reason: '' }] };
const cloudFails = (reason: string): Preflight => ({ ok: false, checks: [...OK.checks, { id: 'cloud', ok: false, reason }] });

/** A host whose policy holds `values`; each save is kept. */
function rig(values: Record<string, string>, preflight?: () => Promise<Preflight>) {
  const puts: Record<string, string>[] = [];
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) { puts.push(next); Object.assign(values, next); } return { file: '/x', values: { 'queue.owners': 'acme', ...values }, repos: [] }; }),
    ...(preflight ? { preflight: vi.fn(preflight) } : {}),
  } satisfies QueueHost & Record<string, unknown>;
  return { h, puts };
}
const show = async (h: QueueHost) => { render(<SettingsView host={h} onDone={vi.fn()} />); return screen.findByRole('region', { name: 'Sweep' }); };

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the Run in row', () => {
  /** @req FR:reactor/sweep-driver/cloud.settings */
  it('shows This Mac by default, with an info balloon, and saves Cloud from a menu with an icon on each item', async () => {
    const user = userEvent.setup();
    const r = rig({}, async () => OK);
    const card = await show(r.h);
    const pick = within(card).getByRole('button', { name: 'Run in: This Mac' });
    expect(within(card).getByText('Run in')).toBeInTheDocument();
    expect(within(card.querySelector('.rx-runin') as HTMLElement).getByRole('button', { name: 'Information' })).toBeInTheDocument();
    await user.click(pick);
    const items = screen.getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['This Mac', 'Cloud']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    await user.click(screen.getByRole('menuitemradio', { name: 'Cloud' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.runIn': 'cloud' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.settings @req FR:reactor/sweep-driver/cloud.ready */
  it('says cloud runs are not ready with the reason and offers Check again, then Ready once the check passes', async () => {
    const user = userEvent.setup();
    let next = cloudFails('Sign in to the GitHub CLI (`gh auth login`) to run in the cloud.');
    const r = rig({ 'queue.agent.runIn': 'cloud' }, async () => next);
    const card = await show(r.h);
    expect(within(card).getByRole('button', { name: 'Run in: Cloud' })).toBeInTheDocument();
    expect(await within(card).findByText('Cloud runs: Not ready. Sign in to the GitHub CLI (`gh auth login`) to run in the cloud.')).toBeInTheDocument();
    next = OK;
    await user.click(within(card).getByRole('button', { name: 'Check again' }));
    expect(await within(card).findByText('Cloud runs: Ready')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Check again' })).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/cloud.settings */
  it('shows no row for a host that does not run AI actions', async () => {
    const r = rig({});
    const card = await show(r.h);
    expect(within(card).queryByText('Run in')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/cloud.ready */
  it('says the cloud fix when only the cloud check fails', () => {
    expect(firstFix(cloudFails('Update Claude Code to 2.1.215 or later to run in the cloud.'))).toBe('Update Claude Code to 2.1.215 or later to run in the cloud.');
  });
});

/** A fake xterm: it keeps what it shows and passes keys on. */
const xterm = vi.hoisted(() => ({ shown: [] as string[], key: (_d: string) => undefined as void }));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 100; rows = 24;
    open(el: HTMLElement) { el.setAttribute('data-xterm', '1'); }
    write(d: string) { xterm.shown.push(d); }
    onData(fn: (d: string) => void) { xterm.key = fn; }
    focus() { /* no focus in jsdom */ }
    dispose() { /* nothing to free */ }
  },
}));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

describe('Run in for a collection and a repo', () => {
  /** A host with one repo in the collection `acme`, the cloud state, and a scripted setup. */
  function repoRig(values: Record<string, string>, cloud: { repos: Record<string, { state: 'checking' | 'pass' | 'fail'; at: string; reason?: string }> } = { repos: {} }, first: CloudSetupState['step'] = 'trust') {
    const r = rig(values, async () => OK);
    let emit: (e: CloudSetupEvent) => void = () => undefined;
    const setup = vi.fn(async (repo: string): Promise<CloudSetupState> => ({ repo, step: first, ...(first === 'trust' ? { terminal: 'panel' as const, dir: '/d' } : { reason: 'Reactor cannot clone acme/app with the GitHub CLI.' }) }));
    const input = vi.fn(async () => undefined);
    const h = {
      ...r.h,
      policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) { r.puts.push(next); Object.assign(values, next); } return { file: '/x', values: { 'queue.owners': 'acme', ...values }, repos: [{ repo: 'acme/app', collection: 'acme', excluded: false }] }; }),
      cloud: vi.fn(async () => ({ repos: cloud.repos, waiting: [] })),
      setupCloud: setup,
      onCloudSetup: vi.fn((_repo: string, fn: (e: CloudSetupEvent) => void) => { const prev = emit; emit = (e) => { prev(e); fn(e); }; return () => undefined; }),
      cloudSetupInput: input,
      cloudSetupResize: vi.fn(async () => undefined),
      stopCloudSetup: vi.fn(async () => undefined),
    };
    return { h, puts: r.puts, setup, input, emit: (e: CloudSetupEvent) => emit(e) };
  }
  const openRepos = async (h: QueueHost, user: ReturnType<typeof userEvent.setup>) => {
    render(<SettingsView host={h} onDone={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Expand acme/ }));
  };

  /** @req FR:reactor/sweep-driver/cloud.settings.scope @req FR:reactor/sweep-driver/cloud.setup */
  it('sets Cloud on a collection from its menu, with Inherit, This Mac, and Cloud, each with an icon, and opens the setup of its repos', async () => {
    const user = userEvent.setup();
    const r = repoRig({});
    render(<SettingsView host={r.h} onDone={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'More for acme' }));
    await user.click(screen.getByRole('menuitem', { name: 'Run in' }));
    const items = await screen.findAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['Inherit', 'This Mac', 'Cloud']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    await user.click(screen.getByRole('menuitemradio', { name: 'Cloud' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.runIn.collections': 'acme=cloud' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Set up cloud' });
    await waitFor(() => expect(r.setup).toHaveBeenCalledWith('acme/app'));
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/cloud.settings.scope @req FR:reactor/sweep-driver/cloud.settings.check @req FR:reactor/sweep-driver/cloud.setup @req FR:reactor/sweep-driver/cloud.setup.terminal */
  it('sets up a repo from its menu: the owner answers the trust question in the terminal panel, then cloud is checked', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    await openRepos(r.h, user);
    expect(await screen.findByText('Cloud: Not set up')).toBeInTheDocument();
    expect(r.setup).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    const item = screen.getByRole('menuitem', { name: 'Set up cloud for this repo' });
    expect(item.querySelector('svg')).not.toBeNull();
    await user.click(item);
    const dlg = await screen.findByRole('alertdialog', { name: 'Set up cloud' });
    expect(within(dlg).getByText('Copy the repo')).toBeInTheDocument();
    expect(await within(dlg).findByText(/choose Yes, I trust this folder, and press Enter/)).toBeInTheDocument();
    await waitFor(() => expect(dlg.querySelector('[data-xterm]')).not.toBeNull());
    r.emit({ type: 'out', data: 'Quick safety check' });
    await waitFor(() => expect(xterm.shown).toContain('Quick safety check'));
    xterm.key('\r');
    expect(r.input).toHaveBeenCalledWith('acme/app', '\r');
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'check', dir: '/d' } });
    expect(await within(dlg).findByText(/short cloud session checks the repo/)).toBeInTheDocument();
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'done', dir: '/d', check: { state: 'pass', at: 'x' } } });
    expect(await within(dlg).findByText('Cloud is ready for acme/app.')).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Close' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup @req FR:reactor/sweep-driver/cloud.settings.check */
  it('says why a step failed and starts again on Try again, and shows the reason of a failed check on the row', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.collections': 'acme=cloud' }, { repos: { 'acme/app': { state: 'fail', at: 'x', reason: 'Folder not trusted yet.' } } }, 'fail');
    await openRepos(r.h, user);
    expect(await screen.findByText('Cloud: Folder not trusted yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    await user.click(screen.getByRole('menuitem', { name: 'Set up cloud for this repo' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Set up cloud' });
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Reactor cannot clone acme/app with the GitHub CLI.');
    await user.click(within(dlg).getByRole('button', { name: 'Try again' }));
    expect(r.setup).toHaveBeenCalledTimes(2);
    await user.click(within(dlg).getByRole('button', { name: 'Close' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.fallback */
  it('says what to answer in the terminal app when the panel cannot load', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    r.setup.mockImplementation(async (repo: string) => ({ repo, step: 'trust', terminal: 'app', dir: '/d' }));
    await openRepos(r.h, user);
    await user.click(await screen.findByRole('button', { name: 'More for acme/app' }));
    await user.click(screen.getByRole('menuitem', { name: 'Set up cloud for this repo' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Set up cloud' });
    expect(await within(dlg).findByText(/A Terminal window opened in the folder/)).toBeInTheDocument();
    expect(dlg.querySelector('[data-xterm]')).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
  });
});
