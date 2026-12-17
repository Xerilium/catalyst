import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type CatalystView, type ManagerView, type PolicyView, type QueueHost } from '../src';

const START: Record<string, string> = { 'queue.owners': 'acme' };

function rig(values: Record<string, string> = START, extra: Record<string, unknown> = {}) {
  let cur = { ...values };
  const puts: Record<string, string>[] = [];
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [{ repo: 'acme/app', collection: 'acme' }, { repo: 'acme/web', collection: 'acme' }, { repo: 'acme/lib', collection: 'acme' }] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) { puts.push(next); cur = { ...cur, ...next }; } return { file: '/x', values: { ...cur }, repos: [] }; }),
    searchRepos: vi.fn(async () => []),
    ...extra,
  } satisfies QueueHost & Record<string, unknown>;
  return { h, puts };
}
const show = async (r: ReturnType<typeof rig>) => { render(<SettingsView host={r.h} onDone={vi.fn()} />); await screen.findByRole('heading', { level: 2, name: 'Settings' }); };
const cat = (over: Partial<CatalystView> = {}): CatalystView => ({ current: '0.4.2-dev', repos: { 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/web': { catalyst: false }, 'acme/lib': { catalyst: true, version: '0.4.2' } }, ...over });
const mgr = (over: Partial<ManagerView> = {}): ManagerView => ({ status: 'not-found', folder: '/data/sweep-manager', defaultFolder: '/data/sweep-manager', maxWorkers: 3, ...over });

beforeEach(() => localStorage.clear());

/** Opens the folded Commands block of the Sweep section, then finds a repo block. */
const openCommands = async () => { const b = await screen.findByRole('button', { name: 'Show commands for other repos' }); await userEvent.click(b); };
const group = async (repo: string) => { await openCommands(); return screen.findByRole('group', { name: repo }); };
const cmd = (repo: string, step: string) => screen.getByRole('combobox', { name: `${step}, ${repo}` });

describe('commands for other repos', () => {
  /**
   * @req FR:reactor/board-page/settings.commands.repos
   * @req FR:reactor/board-page/settings.commands.fallback
   * @req FR:reactor/board-page/settings.commands.hint
   */
  it('lists the collection repos that do not use Catalyst, with empty fields that say the built-in guidance runs', async () => {
    await show(rig(START, { catalyst: async () => cat({ repos: { ...cat().repos, 'zed/stray': { catalyst: false } } }) }));
    const g = await group('acme/web');
    expect(screen.queryByRole('group', { name: 'acme/app' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'zed/stray' })).toBeNull();
    expect(within(g).getAllByRole('combobox').map((x) => x.getAttribute('aria-label'))).toEqual(['Sweep, acme/web', 'Review, acme/web', 'Update, acme/web']);
    for (const step of ['Sweep', 'Review', 'Update']) { expect(cmd('acme/web', step)).toHaveValue(''); expect(cmd('acme/web', step)).toHaveAttribute('placeholder', 'Built-in guidance'); }
    expect(cmd('acme/web', 'Update').closest('label')).toHaveAttribute('title', expect.stringContaining('best interest of acme/web users'));
    expect(screen.getByText(/Leave a field empty to run the built-in guidance/)).toBeInTheDocument();
    expect(screen.getByText(/\{pr\} for the PR number/)).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.commands.repos */
  it('folds the commands inside the Sweep card, shows the repo count, and nests the open repos like a collection', async () => {
    const user = userEvent.setup();
    await show(rig(START, { catalyst: async () => cat() }));
    await waitFor(() => expect(screen.getByTestId('commands-summary')).toHaveTextContent('1 repo'));
    expect(screen.queryByRole('group', { name: 'acme/web' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show commands for other repos' }).closest('section')).toHaveAttribute('aria-label', 'Sweep and Auto-run');
    await user.click(screen.getByRole('button', { name: 'Show commands for other repos' }));
    expect(screen.getByRole('group', { name: 'Commands for other repos' })).toHaveClass('rx-kids');
    expect(screen.queryByTestId('commands-summary')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/settings.card.fold */
  it('nests the open limits in the same block as the repos of a collection', async () => {
    await show(rig(START, { catalyst: async () => cat() }));
    await userEvent.click(await screen.findByRole('button', { name: 'Show limits' }));
    expect(screen.getByRole('group', { name: 'Limits' })).toHaveClass('rx-kids');
  });
  /** @req FR:reactor/board-page/settings.commands.repos */
  it('gives no row to a repo that the board leaves out', async () => {
    await show(rig({ ...START, 'queue.exclude-repos': 'acme/web' }, { catalyst: async () => cat() }));
    await waitFor(() => expect(screen.getByTestId('commands-summary')).toHaveTextContent('No other repos'));
    await openCommands();
    expect(await screen.findByText('Every repo in your collections uses Catalyst, so no command is needed.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'acme/web' })).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.commands.repos */
  it('saves one repo command as JSON text in queue.repo-commands, and keeps the others', async () => {
    const user = userEvent.setup();
    const r = rig({ ...START, 'queue.repo-commands': JSON.stringify({ 'acme/web': { sweep: '/old' } }) }, { catalyst: async () => cat() });
    await show(r);
    await group('acme/web');
    expect(cmd('acme/web', 'Sweep')).toHaveValue('/old');
    await user.type(cmd('acme/web', 'Review'), '/my-review {{pr}');
    await user.tab();
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)).toEqual({ 'acme/web': { sweep: '/old', review: '/my-review {pr}' } }));
  });
  /** @req FR:reactor/board-page/settings.commands.suggest */
  it('offers the commands the owner has, filters them as the owner types, and still takes free text', async () => {
    const user = userEvent.setup();
    const r = rig(START, { catalyst: async () => cat(), commands: async () => ['/ship', '/tidy', '/acme:review'] });
    await show(r);
    await group('acme/web');
    await user.click(cmd('acme/web', 'Review'));
    expect((await within(await screen.findByRole('listbox')).findAllByRole('option')).map((o) => o.textContent)).toEqual(['/ship', '/tidy', '/acme:review']);
    await user.type(cmd('acme/web', 'Review'), 'sh');
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['/ship']);
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: '/ship' }));
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)).toEqual({ 'acme/web': { review: '/ship' } }));
    await user.type(cmd('acme/web', 'Update'), 'my own {{repo}');
    await user.tab();
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)['acme/web'].update).toBe('my own {repo}'));
  });
  /** @req FR:reactor/board-page/settings.commands.none */
  it('says so with no table when every repo is a Catalyst repo', async () => {
    await show(rig(START, { catalyst: async () => cat({ repos: { 'acme/app': { catalyst: true, version: '0.4.2' } } }) }));
    await openCommands();
    expect(await screen.findByText('Every repo in your collections uses Catalyst, so no command is needed.')).toBeInTheDocument();
    expect(screen.queryAllByRole('group').filter((g) => /acme\//.test(g.getAttribute('aria-label') ?? ''))).toHaveLength(0);
  });
  /**
   * @req FR:reactor/board-page/settings.commands.install
   * @req FR:reactor/app/host.install.inputs
   */
  it('asks before it installs Catalyst, with the platforms, shows progress, and links the pull request', async () => {
    const user = userEvent.setup();
    let done!: (v: { number: number; url: string }) => void;
    const installCatalyst = vi.fn(() => new Promise<{ number: number; url: string }>((ok) => { done = ok; }));
    const r = rig(START, { catalyst: async () => cat(), installCatalyst });
    await show(r);
    const g = await group('acme/web');
    await user.click(within(g).getByRole('button', { name: 'More for acme/web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Install Catalyst…' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Install Catalyst in acme/web?' });
    expect(dlg).toHaveTextContent('npx catalyst init');
    expect(dlg).toHaveTextContent('No AI is used');
    expect(within(dlg).getByRole('checkbox', { name: 'Claude Code' })).toBeChecked();
    expect(installCatalyst).not.toHaveBeenCalled();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(installCatalyst).not.toHaveBeenCalled();
    await user.click(within(g).getByRole('button', { name: 'More for acme/web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Install Catalyst…' }));
    const again = await screen.findByRole('alertdialog');
    await user.click(within(again).getByRole('checkbox', { name: 'Cursor' }));
    await user.click(within(again).getByRole('button', { name: 'Install' }));
    expect(await within(g).findByText('Installing Catalyst in acme/web…')).toBeInTheDocument();
    expect(installCatalyst).toHaveBeenCalledWith({ repo: 'acme/web', platform: ['claude', 'cursor'], setup: 'auto' });
    done({ number: 7, url: 'https://github.test/acme/web/pull/7' });
    const link = await within(g).findByRole('link', { name: 'View PR' });
    await user.click(link);
    expect(r.h.open).toHaveBeenCalledWith('https://github.test/acme/web/pull/7', { external: true });
  });
  /** @req FR:reactor/app/host.install.inputs */
  it('will not install with no platform picked', async () => {
    const user = userEvent.setup();
    await show(rig(START, { catalyst: async () => cat(), installCatalyst: async () => ({ number: 1, url: 'u' }) }));
    const g = await group('acme/web');
    await user.click(within(g).getByRole('button', { name: 'More for acme/web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Install Catalyst…' }));
    const dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('checkbox', { name: 'Claude Code' }));
    expect(within(dlg).getByRole('button', { name: 'Install' })).toBeDisabled();
    expect(within(dlg).getByRole('alert')).toHaveTextContent('Pick at least one platform.');
  });
  /** @req FR:reactor/app/host.install.can */
  it('turns Install off with the reason when the tools are missing', async () => {
    const user = userEvent.setup();
    const installCatalyst = vi.fn(async () => ({ number: 1, url: 'u' }));
    await show(rig(START, { catalyst: async () => cat(), installCatalyst, canInstallCatalyst: async () => ({ ok: false, reason: 'Git is not installed, so Reactor cannot clone the repo. Install Git, then try again.' }) }));
    const g = await group('acme/web');
    await user.click(within(g).getByRole('button', { name: 'More for acme/web' }));
    const item = await screen.findByRole('menuitem', { name: 'Install Catalyst…' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveAttribute('title', expect.stringContaining('Git is not installed'));
    expect(await screen.findByText(/Install is off here\. Git is not installed/)).toBeInTheDocument();
    await user.click(item);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(installCatalyst).not.toHaveBeenCalled();
  });
  it('shows why an install failed', async () => {
    const user = userEvent.setup();
    const r = rig(START, { catalyst: async () => cat(), installCatalyst: async () => { throw new Error('Token has no write access.'); } });
    await show(r);
    const g = await group('acme/web');
    await user.click(within(g).getByRole('button', { name: 'More for acme/web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Install Catalyst…' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Install' }));
    expect(await within(g).findByRole('alert')).toHaveTextContent('Could not install Catalyst in acme/web. Token has no write access.');
  });
});

describe('menus', () => {
  /** @req FR:reactor/board-page/settings.menus */
  it('gives every item of a menu an icon when one has one, in the collection, repo, and commands menus', async () => {
    const user = userEvent.setup();
    await show(rig(START, { catalyst: async () => cat(), installCatalyst: async () => ({ number: 1, url: 'u' }) }));
    const check = async (open: () => Promise<void>) => {
      await open();
      const items = await screen.findAllByRole('menuitem');
      const icons = items.map((i) => !!i.querySelector('.fui-MenuItem__icon svg'));
      expect(new Set(icons).size, items.map((i) => i.textContent).join(',')).toBe(1);
      expect(icons[0]).toBe(true);
      await user.keyboard('{Escape}');
    };
    await check(() => user.click(within(screen.getByRole('region', { name: 'acme' })).getByRole('button', { name: 'More for acme' })));
    await group('acme/web');
    await check(() => user.click(within(screen.getByRole('group', { name: 'acme/web' })).getByRole('button', { name: 'More for acme/web' })));
  });
});

describe('Catalyst', () => {
  const dev = (over: Partial<CatalystView> = {}) => cat({ repos: { 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/lib': { catalyst: true, version: '0.4.2' }, 'acme/web': { catalyst: true, version: '0.4.2' }, 'beta/tool': { catalyst: true } }, ...over });
  /**
   * @req FR:reactor/board-page/settings.catalyst
   * @req FR:reactor/board-page/settings.catalyst.reactor
   * @req FR:reactor/board-page/settings.catalyst.align
   */
  it('is collapsed with the out-of-date repos in view, and a newer Reactor release', async () => {
    const r = rig({ ...START, 'queue.names': 'acme/app=Apps' }, { catalyst: async () => dev({ reactor: { latest: '0.5.0', url: 'https://example.test/r' } }) });
    await show(r);
    expect(await screen.findByText('1 repo is out of date.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Catalyst' })).toBeInTheDocument();
    const row = screen.getByText('Apps', { selector: '.rx-grow' }).closest('.rx-srow')!;
    expect(row.querySelector('.rx-mono')).toHaveTextContent('0.4.1');
    expect(row.querySelector('.rx-vst[data-tone=warn]')).toHaveTextContent('Latest is 0.4.2');
    expect(screen.queryByText('acme / lib')).toBeNull();
    expect(screen.getByText('Reactor 0.5.0 is available. Reactor offers the download when it starts.')).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.catalyst */
  it('lists every repo when opened, with spaces around the slash and a quiet line for an unknown version', async () => {
    const user = userEvent.setup();
    await show(rig(START, { catalyst: async () => dev() }));
    await screen.findByText('1 repo is out of date.');
    await user.click(screen.getByRole('button', { name: 'Show all 4 repos' }));
    expect([...document.querySelectorAll('.rx-cat .rx-srow .rx-grow')].map((e) => e.textContent).slice(1)).toEqual(['acme / app', 'acme / lib', 'acme / web', 'beta / tool']);
    expect(screen.getAllByText('Up to date')).toHaveLength(2);
    expect(screen.getAllByText('0.4.2', { selector: '.rx-mono' })).toHaveLength(2);
    expect(screen.getByText('No version found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide up-to-date repos' }));
    expect(screen.queryByText('acme / lib')).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.catalyst.dev */
  it('does not call a repo on the base of a -dev version out of date', async () => {
    await show(rig(START, { catalyst: async () => cat({ current: '0.4.2-dev', repos: { 'acme/app': { catalyst: true, version: '0.4.2' }, 'acme/lib': { catalyst: true, version: '0.4.3' } } }) }));
    expect(await screen.findByText('All repos are up to date.')).toBeInTheDocument();
    expect(screen.queryByText(/Latest is/)).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.catalyst.quiet */
  it('says one quiet line when none is out of date, and shows no alert for an unknown version', async () => {
    await show(rig(START, { catalyst: async () => cat({ repos: { 'acme/app': { catalyst: true }, 'acme/lib': { catalyst: true, version: '0.4.2' } } }) }));
    expect(await screen.findByText('All repos are up to date.')).toBeInTheDocument();
    expect(screen.queryByText(/out of date/)).toBeNull();
  });
});

describe('Sweep manager', () => {
  /**
   * @req FR:reactor/board-page/settings.manager
   * @req FR:reactor/board-page/settings.manager.start
   */
  it('shows the session name and the Running chip with no Start button while it runs, above the commands', async () => {
    await show(rig(START, { manager: async () => mgr({ status: 'running', session: 'abcdef123456', sessionName: 'Sweep Manager v7', maxWorkers: 4 }), pickFolder: async () => null }));
    expect(await screen.findByText('Sweep Manager v7')).toBeInTheDocument();
    expect(screen.getByText('Running')).toBeInTheDocument();
    expect(screen.getByText('Session abcdef12')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    // The commands are a folded block of the Sweep card, below the manager and the switch, and no section of their own.
    expect(screen.queryByRole('heading', { level: 3, name: 'Commands for other repos' })).toBeNull();
    expect(screen.getByText('Sweep Manager v7').compareDocumentPosition(screen.getByText('Commands for other repos'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByText(/never starts/)).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.manager.start */
  it('shows Start in place of the chip when nothing runs, and asks only before the first start', async () => {
    const user = userEvent.setup();
    const startManager = vi.fn(async () => mgr({ status: 'running', pinned: 'new-id', session: 'new-id' }));
    const confirm = vi.fn(async () => false);
    await show(rig(START, { manager: async () => mgr(), startManager, confirm }));
    const go = await screen.findByRole('button', { name: 'Start' });
    expect(screen.getByText('No manager running', { selector: '.rx-wn' })).toBeInTheDocument();
    expect(screen.getByText('Not started')).toBeInTheDocument();
    expect(screen.queryByText('Running')).toBeNull();
    await user.click(go);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'Start the sweep manager?', detail: expect.stringContaining('/data/sweep-manager') }));
    expect(startManager).not.toHaveBeenCalled();
    confirm.mockResolvedValueOnce(true);
    await user.click(go);
    await waitFor(() => expect(startManager).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Start' })).toBeNull());
    expect(screen.getByText('Running')).toBeInTheDocument();
  });
  it('starts with no question when a session was started before', async () => {
    const user = userEvent.setup();
    const startManager = vi.fn(async () => mgr({ status: 'running', pinned: 'old', session: 'old' }));
    const confirm = vi.fn(async () => false);
    await show(rig(START, { manager: async () => mgr({ pinned: 'old' }), startManager, confirm }));
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(startManager).toHaveBeenCalledOnce());
  });
  it('shows why a start failed', async () => {
    const user = userEvent.setup();
    await show(rig(START, { manager: async () => mgr({ pinned: 'old' }), startManager: async () => { throw new Error('Claude Code is not installed.'); }, confirm: async () => true }));
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Claude Code is not installed.');
  });
  /** @req FR:reactor/board-page/settings.manager.folder */
  it('opens the folder from its link, and changes it with the pencil and the shell picker', async () => {
    const user = userEvent.setup();
    const revealManager = vi.fn(async () => undefined);
    const r = rig(START, { manager: async () => mgr({ folder: '/mine' }), pickFolder: async () => '/picked', revealManager });
    await show(r);
    await user.click(await screen.findByRole('button', { name: '/mine' }));
    expect(revealManager).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Reveal' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change folder' }));
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.manager.repo': '/picked' }));
    await user.click(screen.getByRole('button', { name: 'Use default' }));
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.manager.repo': '' }));
  });
  it('shows a path field after the pencil in a browser, with no picker', async () => {
    const user = userEvent.setup();
    const r = rig(START, { manager: async () => mgr() });
    await show(r);
    await user.click(await screen.findByRole('button', { name: 'Change folder' }));
    const field = await screen.findByRole('textbox', { name: 'Working folder of the sweep manager' });
    expect(field).toHaveValue('/data/sweep-manager');
    await user.clear(field);
    await user.type(field, '/elsewhere');
    await user.tab();
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.manager.repo': '/elsewhere' }));
  });
  /** @req FR:reactor/sweep-driver/settings.card.slider */
  it('sets sessions at once with a slider in the limits of the same card, saved when the owner lets go', async () => {
    const user = userEvent.setup();
    const r = rig(START, { manager: async () => mgr() });
    await show(r);
    await user.click(await screen.findByRole('button', { name: 'Show limits' }));
    const slider = await screen.findByRole('slider', { name: 'Max sessions' });
    expect(slider).toHaveValue('3');
    expect(screen.getByLabelText('Max sessions value')).toHaveTextContent('3');
    fireEvent.change(slider, { target: { value: '4' } });
    expect(r.puts.filter((p) => 'queue.agent.maxSessions' in p)).toHaveLength(0);
    fireEvent.keyUp(slider);
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.maxSessions': '4' }));
    expect(screen.queryByText(/can slow your computer/)).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/settings.card.slider */
  it('takes a higher number in a Custom field with a gentle warning and no block at 10', async () => {
    const user = userEvent.setup();
    const r = rig(START, { manager: async () => mgr() });
    await show(r);
    await user.click(await screen.findByRole('button', { name: 'Show limits' }));
    await user.click((await screen.findAllByRole('button', { name: 'Custom…' }))[0]!);
    const n = screen.getByRole('spinbutton', { name: 'Custom Max sessions' });
    await user.clear(n);
    await user.type(n, '12');
    await user.tab();
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.maxSessions': '12' }));
  });
});
