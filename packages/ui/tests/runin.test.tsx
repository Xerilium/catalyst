import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type CloudSetupEvent, type CloudSetupState, type PolicyView, type QueueHost } from '../src';
import type { Preflight } from '../src/capacity';
import { firstFix } from '../src/autoRun';
import { StepIcon, clock, fitCols, openCloudSetup } from '../src/CloudSetup';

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

describe('Run in in the Sweep menu', () => {
  /** Opens the `Run in` submenu of the Sweep menu. */
  const runIn = async (user: ReturnType<typeof userEvent.setup>, card: HTMLElement) => {
    await user.click(within(card).getByRole('button', { name: 'More for Sweep' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Run in' }));
    return screen.findAllByRole('menuitemradio');
  };
  /** @req FR:reactor/sweep-driver/cloud.settings @req FR:reactor/sweep-driver/settings.card.platform */
  it('sets the default in a Run in submenu of This Mac and Cloud, each with an icon, with no Run in row, and names the platform by it', async () => {
    const user = userEvent.setup();
    const r = rig({}, async () => OK);
    const card = await show(r.h);
    expect(within(card).queryByRole('button', { name: /^Run in/ })).toBeNull();
    expect(within(card).getByText('Claude Code (local)')).toBeInTheDocument();
    const items = await runIn(user, card);
    expect(items.map((i) => i.textContent)).toEqual(['This Mac', 'Cloud']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Run in' }).querySelector('svg')).not.toBeNull();
    await user.click(screen.getByRole('menuitemradio', { name: 'Cloud' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.runIn': 'cloud' }));
    expect(await within(card).findByText('Claude Code (cloud)')).toBeInTheDocument();
  });
  /** @req FR:reactor/sweep-driver/settings.card.error @req FR:reactor/sweep-driver/cloud.ready */
  it('says cloud runs are not ready with the reason in place of Signed in, and Check again in Details, then clears once the check passes', async () => {
    const user = userEvent.setup();
    let next = cloudFails('Sign in to the GitHub CLI (`gh auth login`) to run in the cloud.');
    const r = rig({ 'queue.agent.runIn': 'cloud' }, async () => next);
    const card = await show(r.h);
    const row = card.querySelector('.rx-airow') as HTMLElement;
    expect(await within(row).findByRole('alert')).toHaveTextContent('Cloud is not ready. Sign in to the GitHub CLI (`gh auth login`) to run in the cloud.');
    expect(within(row).getByRole('status')).toHaveTextContent('Failing');
    await user.click(within(row).getByRole('button', { name: 'Details' }));
    const fly = await screen.findByRole('dialog', { name: 'AI connection' });
    next = OK;
    await user.click(within(fly).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(within(row).queryByRole('alert')).toBeNull());
    expect(within(row).getByRole('status')).not.toHaveTextContent('Failing');
  });
  /** @req FR:reactor/sweep-driver/cloud.settings */
  it('offers no Run in for a host that does not run AI actions', async () => {
    const user = userEvent.setup();
    const r = rig({});
    const card = await show(r.h);
    await user.click(within(card).getByRole('button', { name: 'More for Sweep' }));
    await screen.findAllByRole('menuitem');
    expect(screen.queryByRole('menuitem', { name: 'Run in' })).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/cloud.ready */
  it('says the cloud fix when only the cloud check fails', () => {
    expect(firstFix(cloudFails('Update Claude Code to 2.1.215 or later to run in the cloud.'))).toBe('Update Claude Code to 2.1.215 or later to run in the cloud.');
  });
});

/** A fake xterm: like xterm.js, it takes keys in a hidden text area, keeps what it shows, and passes keys on. */
const xterm = vi.hoisted(() => ({ shown: [] as string[], key: (_d: string) => undefined as void }));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 100; rows = 24;
    area?: HTMLTextAreaElement;
    open(el: HTMLElement) {
      el.setAttribute('data-xterm', '1');
      this.area = document.createElement('textarea');
      this.area.className = 'xterm-helper-textarea';
      this.area.setAttribute('aria-label', 'Terminal input');
      this.area.addEventListener('keydown', (e) => { if (e.key.length === 1) xterm.key(e.key); });
      el.appendChild(this.area);
    }
    write(d: string) { xterm.shown.push(d); }
    onData(fn: (d: string) => void) { xterm.key = fn; }
    focus() { this.area?.focus(); }
    dispose() { this.area?.remove(); }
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
    const dlg = await screen.findByRole('alertdialog', { name: 'Enable cloud sessions for acme/app' });
    await waitFor(() => expect(r.setup).toHaveBeenCalledWith('acme/app'));
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/cloud.settings.scope @req FR:reactor/sweep-driver/cloud.settings.check @req FR:reactor/sweep-driver/cloud.setup @req FR:reactor/sweep-driver/cloud.setup.terminal */
  it('sets up a repo from its menu: the owner answers the trust question in the terminal panel, then cloud is checked', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    await openRepos(r.h, user);
    // The repo runs in the cloud and its collection does not, so its row says so, in words that do not cover its controls.
    const state = await screen.findByText('Cloud needs setup');
    expect(state.closest('.rx-c1')).not.toBeNull();
    expect(r.setup).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    const item = screen.getByRole('menuitem', { name: 'Set up cloud for this repo' });
    expect(item.querySelector('svg')).not.toBeNull();
    await user.click(item);
    const dlg = await screen.findByRole('alertdialog', { name: 'Enable cloud sessions for acme/app' });
    expect(within(dlg).getByText('Clone repo')).toBeInTheDocument();
    expect(await within(dlg).findByText(/Choose Yes, I trust this folder, then press Enter/)).toBeInTheDocument();
    await waitFor(() => expect(dlg.querySelector('[data-xterm]')).not.toBeNull());
    r.emit({ type: 'out', data: 'Quick safety check' });
    await waitFor(() => expect(xterm.shown).toContain('Quick safety check'));
    xterm.key('\r');
    expect(r.input).toHaveBeenCalledWith('acme/app', '\r');
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'check', dir: '/d' } });
    expect(await within(dlg).findByText('Testing in the cloud. This can take a few minutes.')).toBeInTheDocument();
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'done', dir: '/d', check: { state: 'pass', at: 'x' } } });
    expect(await within(dlg).findByText('Cloud sessions work for this repo.')).toBeInTheDocument();
    expect(within(dlg).getAllByText('Cloud sessions are ready for acme/app.').length).toBeGreaterThan(0);
    await user.click(within(dlg).getByRole('button', { name: 'Close' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.icons */
  it.each(['now', 'done', 'todo', 'fail'] as const)('shows the %s state of a step by its own icon, and only a running step spins', (state) => {
    const { container } = render(<StepIcon state={state} />);
    const box = container.querySelector('.rx-vic') as HTMLElement;
    expect(box).toHaveAttribute('data-icon', state);
    expect(box.querySelector('svg, .rx-num')).not.toBeNull();
    expect(!!box.querySelector('.rx-arc')).toBe(state === 'now');
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.icons */
  it('shows a spinner on the running step, a check on the done step, and an empty circle on the step to come', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    await openRepos(r.h, user);
    await user.click(await screen.findByRole('button', { name: 'More for acme/app' }));
    await user.click(screen.getByRole('menuitem', { name: 'Set up cloud for this repo' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Enable cloud sessions for acme/app' });
    const icon = (name: string) => within(dlg).getByText(name, { selector: '.rx-infoc' }).closest('li')!.querySelector('.rx-vic')!.getAttribute('data-icon');
    await waitFor(() => expect(icon('Allow access')).toBe('now'));
    expect(icon('Clone repo')).toBe('done');
    expect(icon('Verify connection')).toBe('todo');
    expect(within(dlg).getByText('Allow access', { selector: '.rx-infoc' }).closest('li')!.querySelector('.rx-arc')).not.toBeNull();
    expect(within(dlg).getByText('Allow access', { selector: '.rx-infoc' }).closest('li')).toHaveAttribute('aria-current', 'step');
    expect(within(dlg).getByText('Verify connection', { selector: '.rx-infoc' }).closest('li')!.querySelector('.rx-num')?.textContent).toBe('3');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.terminal.focus */
  it('gives the terminal the keyboard focus when it opens and on a click, and the focus trap of the dialog does not take it back', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    await openRepos(r.h, user);
    await user.click(await screen.findByRole('button', { name: 'More for acme/app' }));
    await user.click(screen.getByRole('menuitem', { name: 'Set up cloud for this repo' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Enable cloud sessions for acme/app' });
    const area = await within(dlg).findByRole('textbox', { name: 'Terminal input' });
    await waitFor(() => expect(area).toHaveFocus());
    // The panel is outside the control of the focus trap.
    expect(within(dlg).getByRole('group', { name: /terminal/i }).getAttribute('data-tabster')).toContain('uncontrolled');
    await user.keyboard('y');
    expect(r.input).toHaveBeenCalledWith('acme/app', 'y');
    // A click on a button takes the focus; a click on the panel gives it back to the terminal.
    within(dlg).getByRole('button', { name: 'Cancel' }).focus();
    expect(area).not.toHaveFocus();
    await user.click(within(dlg).getByRole('group', { name: /terminal/i }));
    expect(area).toHaveFocus();
    await user.keyboard('1');
    expect(r.input).toHaveBeenCalledWith('acme/app', '1');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup @req FR:reactor/sweep-driver/cloud.settings.check */
  it('says why a step failed and starts again on Try again, and shows the reason of a failed check in the tooltip of the collection place', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.collections': 'acme=cloud' }, { repos: { 'acme/app': { state: 'fail', at: 'x', reason: 'Folder not trusted yet.' } } }, 'fail');
    await openRepos(r.h, user);
    const head = (await screen.findByRole('region', { name: 'acme' })).querySelector('.rx-ph') as HTMLElement;
    await waitFor(() => expect(within(head).getByText('Cloud needs setup').closest('.rx-runst')).toHaveAttribute('title', 'Cloud needs setup. Folder not trusted yet.'));
    // The repo inherits the place of its collection, so its row says nothing.
    expect(screen.getAllByText('Cloud needs setup')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    await user.click(screen.getByRole('menuitem', { name: 'Set up cloud for this repo' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Enable cloud sessions for acme/app' });
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Reactor cannot clone acme/app with the GitHub CLI.');
    await user.click(within(dlg).getByRole('button', { name: 'Retry' }));
    expect(r.setup).toHaveBeenCalledTimes(2);
    await user.click(within(dlg).getByRole('button', { name: 'Close' }));
  });
  const openSetup = async (r: ReturnType<typeof repoRig>, user: ReturnType<typeof userEvent.setup>) => {
    await openRepos(r.h, user);
    await user.click(await screen.findByRole('button', { name: 'More for acme/app' }));
    await user.click(screen.getByRole('menuitem', { name: 'Set up cloud for this repo' }));
    return screen.findByRole('alertdialog', { name: /^(Enable cloud sessions|Cloud sessions are ready)/ });
  };
  /** @req FR:reactor/sweep-driver/cloud.setup.failure */
  it('says the typed cause of a failed step in red once as an alert, moves the focus to Retry, and keeps the raw message behind Details with Copy', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    const dlg = await openSetup(r, user);
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'fail', cause: 'no-claude', dir: '/d', reason: 'spawn claude ENOENT' } });
    const cause = await within(dlg).findByRole('alert');
    expect(cause).toHaveTextContent('Claude Code is not installed. Install it, then retry.');
    expect(within(dlg).getAllByRole('alert')).toHaveLength(1);
    await waitFor(() => expect(within(dlg).getByRole('button', { name: 'Retry' })).toHaveFocus());
    expect(within(dlg).queryByText('spawn claude ENOENT')).toBeNull();
    const more = within(dlg).getByRole('button', { name: 'Details' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    const code = dlg.querySelector('.rx-code pre')!;
    expect(code.textContent).toBe('acme/app\n/d\nspawn claude ENOENT');
    expect(within(dlg).getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(within(dlg).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: 'Close' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.failure */
  it('shows the host reason as is when the host gives no typed cause, and names the folder in the folder-exists cause', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    const dlg = await openSetup(r, user);
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'fail', reason: 'Something odd happened.' } });
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Something odd happened.');
    await user.click(within(dlg).getByRole('button', { name: 'Retry' }));
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'fail', cause: 'folder-exists', dir: '/d' } });
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('/d already exists and is not a copy of this repo. Move or delete it.');
    await user.click(within(dlg).getByRole('button', { name: 'Close' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup @req FR:reactor/sweep-driver/cloud.setup.footer */
  it('names the folder of a done clone, counts the repos, and offers Next repo and Close', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.collections': 'acme=cloud' });
    r.h.policy = vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) Object.assign(r.puts, next); return { file: '/x', values: { 'queue.owners': 'acme', 'queue.agent.runIn.collections': 'acme=cloud' }, repos: [{ repo: 'acme/app', collection: 'acme', sweep: true } as never, { repo: 'acme/web', collection: 'acme', sweep: true } as never] } as PolicyView; });
    await openRepos(r.h, user).catch(() => undefined);
    openCloudSetup(['acme/app', 'acme/web']);
    const dlg = await screen.findByRole('alertdialog', { name: 'Enable cloud sessions for acme/app' });
    expect(within(dlg).getByText('Repo 1 of 2')).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'check', dir: '/d/app' } });
    expect(await within(dlg).findByText('Cloned to /d/app.')).toBeInTheDocument();
    r.emit({ type: 'state', state: { repo: 'acme/app', step: 'done', dir: '/d/app', check: { state: 'pass', at: 'x' } } });
    expect(await within(dlg).findByRole('button', { name: 'Next repo' })).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Next repo' }));
    expect(await screen.findByRole('alertdialog', { name: 'Enable cloud sessions for acme/web' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.terminal.focus @req FR:reactor/sweep-driver/cloud.setup.terminal.fit */
  it('leaves the terminal for the footer on Ctrl+Shift+M, says so in the helper line, and tells the host its size', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    const dlg = await openSetup(r, user);
    const area = await within(dlg).findByRole('textbox', { name: 'Terminal input' });
    await waitFor(() => expect(area).toHaveFocus());
    expect(within(dlg).getByText(/Press Ctrl\+Shift\+M to leave the terminal/)).toBeInTheDocument();
    expect(r.h.cloudSetupResize).toHaveBeenCalledWith('acme/app', expect.any(Number), expect.any(Number));
    // The terminal places its focus once more on the next frame.
    await new Promise((res) => setTimeout(res, 60));
    await user.keyboard('{Control>}{Shift>}m{/Shift}{/Control}');
    await waitFor(() => expect(area).not.toHaveFocus());
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.terminal.fit */
  it('fits the columns to the width with a floor of 48, and formats the elapsed time', () => {
    expect(fitCols(200)).toBe(48);
    expect(fitCols(780)).toBe(100);
    expect(clock(42)).toBe('0:42');
    expect(clock(125)).toBe('2:05');
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.fallback */
  it('shows the command with Copy when no terminal is available', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    r.setup.mockImplementation(async (repo: string) => ({ repo, step: 'trust', terminal: 'none', dir: '/d' }));
    const dlg = await openSetup(r, user);
    expect(await within(dlg).findByText('Open a terminal and run this. Choose Yes, I trust this folder.')).toBeInTheDocument();
    expect(dlg.querySelector('.rx-code pre')?.textContent).toBe('cd /d && claude');
    expect(dlg.querySelector('[data-xterm]')).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.setup.fallback */
  it('says what to answer in the terminal app when the panel cannot load', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    r.setup.mockImplementation(async (repo: string) => ({ repo, step: 'trust', terminal: 'app', dir: '/d' }));
    await openRepos(r.h, user);
    await user.click(await screen.findByRole('button', { name: 'More for acme/app' }));
    await user.click(screen.getByRole('menuitem', { name: 'Set up cloud for this repo' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Enable cloud sessions for acme/app' });
    expect(await within(dlg).findByText(/A Terminal window opened in the folder/)).toBeInTheDocument();
    expect(dlg.querySelector('[data-xterm]')).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
  });
});
