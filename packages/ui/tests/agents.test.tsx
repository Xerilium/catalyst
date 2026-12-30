import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type CatalystView, type CommandsView, type PolicyView, type QueueHost } from '../src';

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
const found = (over: Partial<CommandsView> = {}): CommandsView => ({
  platforms: [{ id: 'claude', name: 'Claude Code', runs: true }, { id: 'cursor', name: 'Cursor', runs: false, reason: 'Reactor cannot run Cursor yet.' }, { id: 'copilot', name: 'GitHub Copilot', runs: false, reason: 'Reactor cannot run GitHub Copilot yet.' }],
  commands: [{ name: '/ship', source: 'user' }, { name: '/tidy', source: 'user' }, { name: '/acme:review', source: 'plugin', plugin: 'acme' }, { name: '/review', source: 'builtin' }],
  repos: { 'acme/web': { path: '/code/web', commands: [{ name: '/deploy', source: 'repo' }, { name: '/ship', source: 'repo' }] } },
  ...over,
});

beforeEach(() => localStorage.clear());

/** Opens the folded Other repos block of the Sweep card, then finds a repo block. */
const openCommands = async () => { const b = await screen.findByRole('button', { name: /^(Show|Hide) other repos$/ }); if (b.getAttribute('aria-expanded') !== 'true') await userEvent.click(b); };
/** The friendly name of a repo with no saved name. */
const fr = (repo: string) => repo.replace('/', ' / ');
const group = async (repo: string) => { await openCommands(); return screen.findByRole('group', { name: fr(repo) }); };
const cmd = (repo: string, step: string) => screen.getByRole('combobox', { name: `${step}, ${fr(repo)}` });
/** Opens the folded Catalyst repos block of the Sweep card, and returns it. */
const openHealth = async () => { const b = await screen.findByRole('button', { name: /^(Show|Hide) Catalyst repos$/ }); if (b.getAttribute('aria-expanded') !== 'true') await userEvent.click(b); return screen.getByRole('region', { name: 'Catalyst repos' }); };
/** Opens the `⋯` menu of a repo in Other repos, and answers its Install Catalyst… item. */
const installItem = async (repo: string) => { const g = await group(repo); await userEvent.click(within(g).getByRole('button', { name: `More for ${fr(repo)}` })); return screen.findByRole('menuitem', { name: 'Install Catalyst…' }); };
/** Selects Install Catalyst… in the menu of a repo in Other repos; returns the block of the repo. */
const install = async (repo: string) => { await userEvent.click(await installItem(repo)); return screen.getByRole('group', { name: fr(repo), hidden: true }); };

describe('Other repos', () => {
  /**
   * @req FR:reactor/board-page/settings.commands.repos
   * @req FR:reactor/board-page/settings.commands.fallback
   * @req FR:reactor/board-page/settings.commands.hint
   */
  it('lists the collection repos that do not use Catalyst, with empty fields that say the built-in guidance runs', async () => {
    await show(rig(START, { catalyst: async () => cat({ repos: { ...cat().repos, 'zed/stray': { catalyst: false } } }) }));
    const g = await group('acme/web');
    expect(screen.queryByRole('group', { name: 'acme / app' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'zed/stray' })).toBeNull();
    expect(within(g).getAllByRole('combobox').map((x) => x.getAttribute('aria-label'))).toEqual(['Sweep, acme / web', 'Review, acme / web', 'Update, acme / web', 'Loop, acme / web']);
    expect(screen.getByTestId('commands-catalyst-note')).toHaveTextContent("Catalyst repos use Catalyst's commands");
    for (const step of ['Sweep', 'Review', 'Update']) { expect(cmd('acme/web', step)).toHaveValue(''); expect(cmd('acme/web', step)).toHaveAttribute('placeholder', 'Built-in guidance'); }
    expect(cmd('acme/web', 'Update').closest('label')).toHaveAttribute('title', expect.stringContaining('best interest of acme/web users'));
    // One short line across the width, and the full words in an info tooltip.
    const hint = screen.getByText('Use {pr} and {repo} in a command, and ; between steps. An empty field uses built-in guidance.');
    expect(hint).not.toHaveClass('rx-hint');
    await userEvent.click(within(hint.closest('.rx-srow') as HTMLElement).getByRole('button', { name: /information/i }));
    expect(await screen.findByText(/\{pr\} is the PR number/)).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.commands.repos */
  it('folds the commands in an Other repos block of the Sweep card right after Catalyst repos, shows the repo count, and nests the open repos like a collection', async () => {
    const user = userEvent.setup();
    await show(rig(START, { catalyst: async () => cat() }));
    await waitFor(() => expect(screen.getByTestId('commands-summary')).toHaveTextContent('1 repo'));
    expect(screen.queryByRole('group', { name: 'acme / web' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show other repos' }).closest('section')).toHaveAttribute('aria-label', 'Other repos');
    const folds = [...screen.getByRole('region', { name: 'Sweep' }).querySelectorAll('.rx-sfold')].map((x) => x.getAttribute('aria-label'));
    expect(folds.slice(folds.indexOf('Catalyst repos'))).toEqual(['Catalyst repos', 'Other repos']);
    await user.click(screen.getByRole('button', { name: 'Show other repos' }));
    expect(screen.getByRole('group', { name: 'Other repos' })).toHaveClass('rx-kids');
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
    await waitFor(() => expect(screen.getByTestId('commands-summary')).toHaveTextContent('No repos'));
    await openCommands();
    expect(await screen.findByText('Every repo in your collections uses Catalyst, so no command is needed.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'acme / web' })).toBeNull();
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
  /**
   * @req FR:reactor/board-page/settings.commands.suggest
   * @req FR:reactor/board-page/settings.commands.suggest.source
   */
  it('offers the commands the owner has under their source, filters them as the owner types, and still takes free text', async () => {
    const user = userEvent.setup();
    const commands = vi.fn(async () => found());
    const r = rig(START, { catalyst: async () => cat(), commands });
    await show(r);
    await group('acme/web');
    expect(commands).toHaveBeenLastCalledWith(['acme/web']);
    await user.click(cmd('acme/web', 'Review'));
    const list = await screen.findByRole('listbox');
    expect(within(list).getAllByRole('group').map((g) => [g.getAttribute('aria-labelledby') && document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent, within(g).getAllByRole('option').map((o) => o.textContent)])).toEqual([
      ['This repo', ['/deploy', '/ship']],
      ['Your commands', ['/tidy']],
      ['Plugins', ['/acme:review']],
      ['Built-in', ['/review']],
    ]);
    await user.type(cmd('acme/web', 'Review'), 'sh');
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['/ship']);
    expect(within(screen.getByRole('listbox')).getAllByRole('group')).toHaveLength(1);
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: '/ship' }));
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)).toEqual({ 'acme/web': { review: '/ship' } }));
    await user.type(cmd('acme/web', 'Update'), 'my own {{repo}');
    await user.tab();
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)['acme/web'].update).toBe('my own {repo}'));
  });
  /** @req FR:reactor/board-page/settings.commands.suggest.free */
  it('keeps typed text on Tab and on blur even when an option is highlighted; only Enter picks it', async () => {
    const user = userEvent.setup();
    const r = rig(START, { catalyst: async () => cat(), commands: async () => found() });
    await show(r);
    await group('acme/web');
    await user.type(cmd('acme/web', 'Review'), '/sh');
    await user.keyboard('{ArrowDown}');
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: '/ship' })).toHaveAttribute('data-activedescendant-focusvisible');
    await user.tab();
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)['acme/web'].review).toBe('/sh'));
    expect(cmd('acme/web', 'Review')).toHaveValue('/sh');
    await user.type(cmd('acme/web', 'Update'), '/ti');
    await user.click(screen.getByText(/An empty field uses built-in/));
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)['acme/web'].update).toBe('/ti'));
    await user.type(cmd('acme/web', 'Sweep'), '/ti');
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)['acme/web'].sweep).toBe('/tidy'));
  });
  /**
   * @req FR:reactor/board-page/settings.commands.suggest.platform
   * @req FR:reactor/board-page/settings.commands.suggest.clone
   */
  it('names every platform the suggestions come from, tags an option Reactor cannot run yet, and says only when it finds no clone', async () => {
    const user = userEvent.setup();
    const r = rig({ ...START, 'queue.collections': 'Acme=acme' }, { queue: vi.fn(async () => ({ v: 1, at: '', user: 'me', rows: [], repos: [{ repo: 'acme/web', collection: 'Acme' }, { repo: 'acme/doc', collection: 'Acme' }, { repo: 'acme/api', collection: 'Acme' }] })), catalyst: async () => cat({ repos: { 'acme/web': { catalyst: false }, 'acme/doc': { catalyst: false }, 'acme/api': { catalyst: false } } }), commands: async () => found({ commands: [...found().commands, { name: '/polish', source: 'user', platform: 'cursor' }], repos: { ...found().repos, 'acme/doc': { clone: '/code/doc', commands: [] }, 'acme/api': { commands: [] } } }) });
    await show(r);
    const web = await group('acme/web');
    expect(screen.getByTestId('commands-source')).toHaveTextContent('Suggestions from Claude Code, Cursor, and GitHub Copilot.');
    expect(document.body.textContent).not.toMatch(/Claude Code only/);
    await user.click(cmd('acme/web', 'Review'));
    const polish = within(await screen.findByRole('listbox')).getByRole('option', { name: /\/polish/ });
    expect(within(polish).getByText('Cannot run yet')).toHaveAttribute('title', 'Reactor cannot run Cursor yet, so this command may not work.');
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: '/tidy' })).not.toHaveTextContent('Cannot run yet');
    await user.keyboard('{Escape}');
    expect(within(web).queryByTestId('commands-clone')).toBeNull();
    expect(within(screen.getByRole('group', { name: 'acme / doc' })).getByTestId('commands-clone')).toHaveTextContent('No local clone of acme / doc found, so its own commands are not listed. Clone it to /code/doc.');
    expect(within(screen.getByRole('group', { name: 'acme / api' })).getByTestId('commands-clone')).toHaveTextContent('set queue.checkouts in /x');
  });
  /** @req FR:reactor/board-page/settings.commands.repos */
  it('gives no row to a repo that only a row brings in, or that the policy ignores', async () => {
    const queue = vi.fn(async () => ({ v: 1, at: '', user: 'me', rows: [{ url: 'u', repo: 'acme/fork', number: 1, title: 't', action: 'review', group: 'needs-me', collection: 'acme', reason: '', minutes: 1, detail: {} }], repos: [{ repo: 'acme/web', collection: 'acme' }, { repo: 'acme/old', collection: 'acme' }] }) as never);
    await show(rig({ ...START, 'queue.ignore': 'acme/old' }, { queue, catalyst: async () => cat({ repos: { 'acme/web': { catalyst: false }, 'acme/fork': { catalyst: false }, 'acme/old': { catalyst: false } } }) }));
    await waitFor(() => expect(screen.getByTestId('commands-summary')).toHaveTextContent('1 repo'));
    await group('acme/web');
    expect(screen.queryByRole('group', { name: 'acme/fork' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'acme/old' })).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.commands.none */
  it('says so with no table when every repo is a Catalyst repo', async () => {
    await show(rig(START, { catalyst: async () => cat({ repos: { 'acme/app': { catalyst: true, version: '0.4.2' } } }) }));
    await openCommands();
    expect(await screen.findByText('Every repo in your collections uses Catalyst, so no command is needed.')).toBeInTheDocument();
    expect(screen.queryAllByRole('group').filter((g) => /acme\//.test(g.getAttribute('aria-label') ?? ''))).toHaveLength(0);
  });
  /**
   * @req FR:reactor/board-page/settings.commands.repos.install
   * @req FR:reactor/app/host.install.inputs
   */
  it('asks before it installs Catalyst, with the platforms', async () => {
    const user = userEvent.setup();
    const installCatalyst = vi.fn(async () => ({ number: 1, url: 'u' }));
    const r = rig(START, { catalyst: async () => cat(), installCatalyst });
    await show(r);
    await install('acme/web');
    const dlg = await screen.findByRole('alertdialog', { name: 'Install Catalyst in acme / web?' });
    expect(dlg).toHaveTextContent('sets up Catalyst');
    expect(dlg).toHaveTextContent('No AI is used');
    expect(within(dlg).getByRole('checkbox', { name: 'Claude Code' })).toBeChecked();
    expect(installCatalyst).not.toHaveBeenCalled();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(installCatalyst).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/settings.commands.repos.install */
  it('installs with the platforms picked, shows progress, and links the pull request', async () => {
    const user = userEvent.setup();
    let done!: (v: { number: number; url: string }) => void;
    const installCatalyst = vi.fn(() => new Promise<{ number: number; url: string }>((ok) => { done = ok; }));
    const r = rig(START, { catalyst: async () => cat(), installCatalyst });
    await show(r);
    const g = await install('acme/web');
    const again = await screen.findByRole('alertdialog', {}, { timeout: 5000 });
    await user.click(within(again).getByRole('checkbox', { name: 'Cursor' }));
    await user.click(within(again).getByRole('button', { name: 'Install' }));
    expect(await within(g).findByText('Installing Catalyst in acme / web…')).toBeInTheDocument();
    expect(installCatalyst).toHaveBeenCalledWith({ repo: 'acme/web', platform: ['claude', 'cursor'], setup: 'auto', labels: true, pm: 'npm' });
    done({ number: 7, url: 'https://github.test/acme/web/pull/7' });
    const link = await within(g).findByRole('link', { name: 'View PR' });
    // @req FR:reactor/board-page/settings.pr.done
    expect(within(g).getByRole('status')).toHaveTextContent('Opened an install PR for acme / web. View PR');
    await user.click(link);
    // With no board page, a click asks the host to load the PR in its pane, not the browser. @req FR:reactor/board-page/settings.pr.open
    expect(r.h.open).toHaveBeenCalledWith('https://github.test/acme/web/pull/7');
  });
  /**
   * @req FR:reactor/board-page/settings.pr.open
   * @req FR:reactor/board-page/settings.pr.compact
   */
  it('opens the pull request inside Reactor through the board, and shows the result lines as one compact block', async () => {
    const user = userEvent.setup();
    const onOpenPr = vi.fn();
    const installCatalyst = vi.fn(async () => ({ number: 7, url: 'https://github.test/acme/web/pull/7', labels: { applied: true, failed: [] } }));
    const r = rig(START, { catalyst: async () => cat(), installCatalyst });
    render(<SettingsView host={r.h} onDone={vi.fn()} onOpenPr={onOpenPr} />);
    await screen.findByRole('heading', { level: 2, name: 'Settings' });
    const g = await install('acme/web');
    await user.click(within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).getByRole('button', { name: 'Install' }));
    const link = await within(g).findByRole('link', { name: 'View PR' }, { timeout: 5000 });
    const block = link.closest('.rx-prdone') as HTMLElement;
    expect(block).not.toBeNull();
    expect(within(block).getByText('Applied the recommended labels.')).toBeInTheDocument();
    await user.click(link);
    expect(onOpenPr).toHaveBeenCalledWith('https://github.test/acme/web/pull/7');
    expect(r.h.open).not.toHaveBeenCalled();
  });
  /**
   * @req FR:reactor/board-page/settings.pr.open
   * @req FR:reactor/board-page/settings.pr.open.plain
   */
  it('opens a PR the host put on the board as a board PR, and one it could not as a plain page', async () => {
    for (const listed of [true, false]) {
      const user = userEvent.setup();
      const onOpenPr = vi.fn();
      const installCatalyst = vi.fn(async () => ({ number: 7, url: 'https://github.test/acme/web/pull/7', listed }));
      const r = rig(START, { catalyst: async () => cat(), installCatalyst });
      render(<SettingsView host={r.h} onDone={vi.fn()} onOpenPr={onOpenPr} />);
      await screen.findByRole('heading', { level: 2, name: 'Settings' });
      const g = await install('acme/web');
      await user.click(within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).getByRole('button', { name: 'Install' }));
      await user.click(await within(g).findByRole('link', { name: 'View PR' }, { timeout: 5000 }));
      if (listed) expect(onOpenPr.mock.calls).toEqual([['https://github.test/acme/web/pull/7']]);
      else expect(onOpenPr.mock.calls).toEqual([['https://github.test/acme/web/pull/7', { plain: true }]]);
      cleanup();
      localStorage.clear();
    }
  });
  /** @req FR:reactor/board-page/settings.commands.repos.install.labels */
  it('offers Apply recommended labels on by default, passes the choice, and lists each label that failed under the PR link', async () => {
    const user = userEvent.setup();
    const installCatalyst = vi.fn(async () => ({ number: 7, url: 'https://github.test/acme/web/pull/7', labels: { applied: true, failed: [{ label: 'Status: ✅ Ready', reason: 'HTTP 403' }] } }));
    await show(rig(START, { catalyst: async () => cat(), installCatalyst }));
    const g = await install('acme/web');
    const dlg = await screen.findByRole('alertdialog', {}, { timeout: 5000 });
    const box = within(dlg).getByRole('checkbox', { name: 'Apply recommended labels' });
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleDescription(/Labels change on GitHub when the install runs, before you merge/);
    await user.click(within(dlg).getByRole('button', { name: 'Install' }));
    expect(installCatalyst).toHaveBeenLastCalledWith(expect.objectContaining({ labels: true }));
    expect(await within(g).findByText('PR opened. 1 labels were not applied:', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(await within(g).findByText('Status: ✅ Ready')).toBeInTheDocument();
    expect(await within(g).findByText('HTTP 403')).toBeInTheDocument();
    expect(await within(g).findByRole('link', { name: 'View PR' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.commands.repos.install.labels */
  it('passes labels off when the owner clears the box, and says nothing about labels after', async () => {
    const user = userEvent.setup();
    const installCatalyst = vi.fn(async () => ({ number: 7, url: 'https://github.test/acme/web/pull/7' }));
    await show(rig(START, { catalyst: async () => cat(), installCatalyst }));
    const g = await install('acme/web');
    const dlg = await screen.findByRole('alertdialog', {}, { timeout: 5000 });
    await user.click(within(dlg).getByRole('checkbox', { name: 'Apply recommended labels' }));
    await user.click(within(dlg).getByRole('button', { name: 'Install' }));
    expect(installCatalyst).toHaveBeenLastCalledWith(expect.objectContaining({ labels: false }));
    expect(await within(g).findByRole('link', { name: 'View PR' }, { timeout: 5000 })).toBeInTheDocument();
    expect(within(g).queryByText(/labels/i)).toBeNull();
  });
  /**
   * Install Catalyst… must not vanish again: the item is in the `⋯` menu of each other repo, with an icon, beside Turn on Autopilot… for a repo without the label.
   * @req FR:reactor/board-page/settings.commands.repos.menu
   * @req FR:reactor/board-page/settings.commands.repos.install
   */
  it('offers Install Catalyst… in the menu of each other repo, with Turn on Autopilot… and No Autopilot for a repo without the label', async () => {
    const label = { name: 'Status: 🤖 Autopilot', color: '000000', description: 'd' };
    await show(rig(START, { catalyst: async () => cat({ repos: { ...cat().repos, 'acme/lib': { catalyst: false } } }), installCatalyst: async () => ({ number: 1, url: 'u' }), autopilot: async (repos: string[]) => ({ missing: repos.filter((x) => x === 'acme/web'), label }), enableAutopilot: async (repo: string) => ({ repo, label, created: true }) }));
    await waitFor(() => expect(screen.getByTestId('commands-summary')).toHaveTextContent('2 repos · 1 without Autopilot'));
    const web = await group('acme/web');
    expect(within(web).getByText('No Autopilot')).toBeInTheDocument();
    await userEvent.click(within(web).getByRole('button', { name: 'More for acme / web' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Install Catalyst…', 'Turn on Autopilot…']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    const lib = screen.getByRole('group', { name: 'acme / lib' });
    expect(within(lib).queryByText('No Autopilot')).toBeNull();
    await userEvent.click(within(lib).getByRole('button', { name: 'More for acme / lib' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Install Catalyst…']);
  });
  /** @req FR:reactor/board-page/settings.install.state */
  it('shows an open install PR or an install branch in place of Install, and Install only when neither is there', async () => {
    const openPr = vi.fn();
    const repos = { ...cat().repos, 'acme/web': { catalyst: false, installBranch: 'feat/install-catalyst', installPr: { number: 5, url: 'https://github.com/acme/web/pull/5', state: 'open' as const } }, 'acme/lib': { catalyst: false, installBranch: 'feat/install-catalyst' }, 'acme/app': { catalyst: false, installPr: { number: 2, url: 'https://github.com/acme/app/pull/2', state: 'merged' as const } } };
    const r = rig(START, { catalyst: async () => cat({ repos }), installCatalyst: async () => ({ number: 1, url: 'u' }), refreshCatalyst: async () => ({ catalyst: false }) });
    render(<SettingsView host={r.h} onDone={vi.fn()} onOpenPr={openPr} />);
    const web = await group('acme/web');
    expect(within(web).getByText('Install PR open:')).toBeInTheDocument();
    await userEvent.click(within(web).getByRole('link', { name: /\b5$/ }));
    expect(openPr).toHaveBeenCalledWith('https://github.com/acme/web/pull/5');
    await userEvent.click(within(web).getByRole('button', { name: 'More for acme / web' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Refresh']);
    await userEvent.keyboard('{Escape}');
    const lib = screen.getByRole('group', { name: 'acme / lib' });
    expect(within(lib).getByText('Install branch exists, no PR.')).toBeInTheDocument();
    expect(within(lib).getByRole('button', { name: 'Open PR from branch' })).toBeInTheDocument();
    await userEvent.click(within(lib).getByRole('button', { name: 'More for acme / lib' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Refresh']);
    await userEvent.keyboard('{Escape}');
    // A merged PR shows no state, and Install is offered.
    const app = screen.getByRole('group', { name: 'acme / app' });
    expect(within(app).queryByText(/Install PR open|Install branch/)).toBeNull();
    await userEvent.click(within(app).getByRole('button', { name: 'More for acme / app' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Install Catalyst…', 'Refresh']);
  });
  /** @req FR:reactor/board-page/settings.install.refresh */
  it('reads a repo again from Refresh, with its icon, and drops a repo that now has Catalyst', async () => {
    let next: Record<string, unknown> = { catalyst: false, installPr: { number: 7, url: 'https://github.com/acme/web/pull/7', state: 'open' } };
    const refreshCatalyst = vi.fn(async () => next);
    await show(rig(START, { catalyst: async () => cat(), installCatalyst: async () => ({ number: 1, url: 'u' }), refreshCatalyst }));
    const web = await group('acme/web');
    await userEvent.click(within(web).getByRole('button', { name: 'More for acme / web' }));
    const item = await screen.findByRole('menuitem', { name: 'Refresh' });
    expect(item.querySelector('svg')).not.toBeNull();
    await userEvent.click(item);
    expect(refreshCatalyst).toHaveBeenCalledWith('acme/web');
    expect(await within(web).findByText('Install PR open:')).toBeInTheDocument();
    next = { catalyst: true };
    await userEvent.click(within(web).getByRole('button', { name: 'More for acme / web' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'acme / web' })).toBeNull());
  });
  /** @req FR:reactor/app/host.install.inputs */
  it('will not install with no platform picked', async () => {
    const user = userEvent.setup();
    await show(rig(START, { catalyst: async () => cat(), installCatalyst: async () => ({ number: 1, url: 'u' }) }));
    const g = await install('acme/web');
    const dlg = await screen.findByRole('alertdialog', {}, { timeout: 5000 });
    await user.click(within(dlg).getByRole('checkbox', { name: 'Claude Code' }));
    expect(within(dlg).getByRole('button', { name: 'Install' })).toBeDisabled();
    expect(within(dlg).getByRole('alert')).toHaveTextContent('Pick at least one platform.');
  });
  /** @req FR:reactor/app/host.install.can @req FR:reactor/board-page/settings.commands.repos.install */
  it('keeps Install Catalyst… in the menu but off, with the reason, when the tools are missing', async () => {
    const user = userEvent.setup();
    const installCatalyst = vi.fn(async () => ({ number: 1, url: 'u' }));
    await show(rig(START, { catalyst: async () => cat(), installCatalyst, canInstallCatalyst: async () => ({ ok: false, reason: 'Git is not installed, so Reactor cannot clone the repo. Install Git, then try again.' }) }));
    const item = await installItem('acme/web');
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveAttribute('title', expect.stringContaining('Git is not installed'));
    expect(await screen.findByText(/Install is not available\. Git is not installed/)).toBeInTheDocument();
    await user.click(item);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(installCatalyst).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/settings.pr.error */
  it('shows why an install failed in short words, with the raw output only behind Details', async () => {
    const user = userEvent.setup();
    const r = rig(START, { catalyst: async () => cat(), installCatalyst: async () => { throw Object.assign(new Error('Your GitHub sign-in cannot push to it.'), { details: 'remote: Permission denied (403)' }); } });
    await show(r);
    const g = await install('acme/web');
    await user.click(within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).getByRole('button', { name: 'Install' }));
    expect(await within(g).findByRole('alert')).toHaveTextContent('Could not install Catalyst in acme / web. Your GitHub sign-in cannot push to it.');
    expect(within(g).queryByText(/Permission denied/)).toBeNull();
    await user.click(within(g).getByRole('button', { name: 'Details' }));
    expect(within(g).getByText('remote: Permission denied (403)')).toBeInTheDocument();
    await user.click(within(g).getByRole('button', { name: 'Details' }));
    expect(within(g).queryByText(/Permission denied/)).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.pr.branch */
  it('links the open PR of a leftover branch as the result, and offers to open a PR from a branch with none or start over', async () => {
    const user = userEvent.setup();
    const installCatalyst = vi.fn(async (i: { branch?: string }) => {
      if (!i.branch) throw Object.assign(new Error('The branch feat/install-catalyst is already in acme/web, with no pull request.'), { code: 'branch-exists', branch: 'feat/install-catalyst' });
      return { number: 15, url: 'https://github.test/acme/web/pull/15' };
    });
    const r = rig(START, { catalyst: async () => cat(), installCatalyst });
    await show(r);
    let g = await group('acme/web');
    const fresh = async () => { cleanup(); await show(r); g = await group('acme/web'); };
    // The dialog of the last run closes first, so the next open gets the click.
    const go = async () => { await waitFor(() => expect(screen.queryByRole('alertdialog', { hidden: true })).toBeNull()); g = await install('acme/web'); await user.click(await within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).findByRole('button', { name: 'Install' })); await waitFor(() => expect(screen.queryByRole('alertdialog', { hidden: true })).toBeNull()); };
    await go();
    expect(await within(g).findByText('The branch feat/install-catalyst is on GitHub with no PR.')).toBeInTheDocument();
    expect(within(g).queryByText(/Look for its pull request/)).toBeNull();
    await user.click(await within(g).findByRole('button', { name: 'Open PR from branch' }));
    expect(installCatalyst).toHaveBeenLastCalledWith({ repo: 'acme/web', platform: ['claude'], setup: 'auto', labels: true, pm: 'npm', branch: 'reuse' });
    expect(await within(g).findByRole('link', { name: 'View PR' })).toBeInTheDocument();
    expect(within(g).queryByRole('button', { name: 'More for acme / web' })).toBeNull();
    // An open PR from the branch is the result. Install Catalyst… leaves a repo once its PR is open, so each case starts on a new page.
    installCatalyst.mockImplementationOnce(async () => { throw Object.assign(new Error('A PR is already open.'), { code: 'pr-open', branch: 'feat/install-catalyst', pr: { number: 12, url: 'https://github.test/acme/web/pull/12' } }); });
    await fresh();
    await go();
    expect(await within(g).findByText('Already open:')).toBeInTheDocument();
    await user.click(await within(g).findByRole('link', { name: /\b12$/ }));
    expect(r.h.open).toHaveBeenCalledWith('https://github.test/acme/web/pull/12');
    expect(within(g).queryByRole('alert')).toBeNull();
    // Start over runs again on a new branch.
    installCatalyst.mockImplementationOnce(async () => { throw Object.assign(new Error('x'), { code: 'branch-exists', branch: 'feat/install-catalyst' }); });
    await fresh();
    await go();
    await user.click(await within(g).findByRole('button', { name: 'Start over on a new branch' }));
    expect(installCatalyst).toHaveBeenLastCalledWith(expect.objectContaining({ branch: 'new' }));
  });
});

describe('menus', () => {
  /** @req FR:reactor/board-page/settings.menus */
  it('gives every item of a menu an icon when one has one, in the collection menu', async () => {
    const user = userEvent.setup();
    const label = { name: 'Status: 🤖 Autopilot', color: '000000', description: 'd' };
    await show(rig(START, { catalyst: async () => cat(), installCatalyst: async () => ({ number: 1, url: 'u' }), autopilot: async (repos: string[]) => ({ missing: repos.filter((x) => x === 'acme/web'), label }), enableAutopilot: async (repo: string) => ({ repo, label, created: true }) }));
    const check = async (open: () => Promise<void>) => {
      await open();
      const items = await screen.findAllByRole('menuitem');
      const icons = items.map((i) => !!i.querySelector('.fui-MenuItem__icon svg'));
      expect(new Set(icons).size, items.map((i) => i.textContent).join(',')).toBe(1);
      expect(icons[0]).toBe(true);
      await user.keyboard('{Escape}');
    };
    await check(() => user.click(within(screen.getByRole('region', { name: 'acme' })).getByRole('button', { name: 'More for acme' })));
  });
});

describe('Catalyst repos', () => {
  const dev = (over: Partial<CatalystView> = {}) => cat({ repos: { 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/lib': { catalyst: true, version: '0.4.2' }, 'acme/web': { catalyst: true, version: '0.4.2' }, 'beta/tool': { catalyst: true } }, ...over });
  /**
   * @req FR:reactor/board-page/settings.catalyst
   * @req FR:reactor/board-page/settings.catalyst.reactor
   * @req FR:reactor/board-page/settings.catalyst.align
   */
  it('opens Needs upgrade and folds Up to date, each with its count and chevron, with a newer Reactor release', async () => {
    const r = rig({ ...START, 'queue.names': 'acme/app=Apps' }, { catalyst: async () => dev({ reactor: { latest: '0.5.0', url: 'https://example.test/r' } }) });
    await show(r);
    await openHealth();
    const needs = await screen.findByRole('button', { name: 'Hide Needs upgrade' });
    expect(needs).toHaveAttribute('aria-expanded', 'true');
    expect(needs.closest('.rx-srow')).toHaveTextContent('Needs upgrade1 on 0.4.1 · Latest: 0.4.2');
    const ok = screen.getByRole('button', { name: 'Show Up to date' });
    expect(ok).toHaveAttribute('aria-expanded', 'false');
    expect(ok.closest('.rx-srow')).toHaveTextContent('Up to date2 on 0.4.2');
    const row = screen.getByText('Apps', { selector: '.rx-grow' }).closest('.rx-srow')!;
    expect(row.querySelector('.rx-mono')).toHaveTextContent('0.4.1');
    expect(row.querySelector('.rx-catv[data-tone=warn]')).toHaveTextContent('0.4.1');
    expect(document.body).not.toHaveTextContent('Latest is');
    expect(screen.queryByText('acme / lib')).toBeNull();
    expect(screen.getByText('Reactor 0.5.0 is available. Reactor offers the download when it starts.')).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.catalyst */
  it('lists the up-to-date repos when that group opens, with spaces around the slash and a quiet line for an unknown version, in a nested block', async () => {
    const user = userEvent.setup();
    await show(rig(START, { catalyst: async () => dev() }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Show Up to date' }));
    expect([...document.querySelectorAll('.rx-cat .rx-srow .rx-grow')].map((e) => e.textContent)).toEqual(['Needs upgrade', 'acme', 'acme / app', 'Up to date', 'acme', 'acme / lib', 'acme / web', 'Not in a collection', 'beta / tool']);
    expect(screen.getByRole('group', { name: 'Up to date' })).toHaveClass('rx-hsub');
    expect(screen.getAllByText('0.4.2', { selector: '.rx-mono' })).toHaveLength(2);
    expect(screen.getByText('No version found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide Up to date' }));
    expect(screen.queryByText('acme / lib')).toBeNull();
    // Each group folds on its own.
    await user.click(screen.getByRole('button', { name: 'Hide Needs upgrade' }));
    expect(screen.queryByText('acme / app')).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.catalyst.group */
  it('sorts by collection in the order of the Collections list, then by friendly name, under a header for each', async () => {
    const user = userEvent.setup();
    const queue = vi.fn(async () => ({ v: 1, at: '', user: 'me', rows: [], repos: [{ repo: 'acme/app', collection: 'Zed' }, { repo: 'acme/lib', collection: 'Alpha' }, { repo: 'acme/web', collection: 'Zed' }] }) as never);
    await show(rig({ ...START, 'queue.collections': 'Zed=acme/app|acme/web;Alpha=acme/lib', 'queue.collection-icons': 'Zed=🦓', 'queue.names': 'acme/web=Aardvark' }, { queue, catalyst: async () => dev() }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Show Up to date' }));
    expect([...document.querySelectorAll('.rx-cat .rx-srow .rx-grow')].map((e) => e.textContent)).toEqual(['Needs upgrade', 'Zed', 'acme / app', 'Up to date', 'Zed', 'Aardvark', 'Alpha', 'acme / lib', 'Not in a collection', 'beta / tool']);
    // A collection header sits under its group, one level below the section title.
    expect(screen.getAllByRole('heading', { level: 4, name: /Zed/ })[0]).toHaveTextContent('🦓');
    expect(screen.getByRole('heading', { level: 4, name: /Alpha/ })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/settings.catalyst.upgrade
   * @req FR:reactor/app/host.upgrade
   */
  it('offers Upgrade via PR on out-of-date rows only, asks first, shows progress, and links the pull request', async () => {
    const user = userEvent.setup();
    let done!: (v: { number: number; url: string }) => void;
    const upgradeCatalyst = vi.fn(() => new Promise<{ number: number; url: string }>((ok) => { done = ok; }));
    const r = rig(START, { catalyst: async () => dev(), upgradeCatalyst });
    await show(r);
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Show Up to date' }));
    expect(screen.getAllByRole('button', { name: 'Upgrade' })).toHaveLength(1);
    // One out-of-date repo has its own button only. @req FR:reactor/board-page/settings.catalyst.all
    expect(screen.queryByRole('button', { name: /Upgrade all/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Upgrade' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Upgrade acme / app to Catalyst 0.4.2' });
    await user.click(within(dlg).getByRole('button', { name: 'Upgrade' }));
    expect(upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/app', version: '0.4.2', autopilot: true });
    // The text and the bar sit on their own lines, so the text never wraps beside the bar. @req FR:reactor/board-page/settings.pr
    const busy = await screen.findByText('Upgrading Catalyst in acme / app…');
    expect(busy.closest('.rx-prun')).not.toBeNull();
    expect(busy.contains(await within(busy.closest('.rx-prun') as HTMLElement).findByRole('progressbar'))).toBe(false);
    done({ number: 9, url: 'https://github.test/acme/app/pull/9' });
    await user.click(await screen.findByRole('link', { name: /\b9$/ }));
    expect(r.h.open).toHaveBeenCalledWith('https://github.test/acme/app/pull/9');
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade */
  it('runs no upgrade when the owner cancels', async () => {
    const user = userEvent.setup();
    const upgradeCatalyst = vi.fn();
    await show(rig(START, { catalyst: async () => dev(), upgradeCatalyst }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Upgrade' }));
    await user.click(within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).getByRole('button', { name: 'Cancel' }));
    expect(upgradeCatalyst).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade */
  /** @req FR:reactor/board-page/settings.pr.error */
  it('shows why an upgrade failed in one short sentence with no package manager words, with Retry, and the raw output behind Details', async () => {
    const user = userEvent.setup();
    const raw = 'ERR_PNPM_NO_MATCHING_VERSION No matching version found for @xerilium/catalyst@0.4.2';
    await show(rig(START, { catalyst: async () => dev(), upgradeCatalyst: async () => { throw Object.assign(new Error('Catalyst 0.4.2 is not published yet.'), { details: raw }); } }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Upgrade' }));
    await user.click(within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).getByRole('button', { name: 'Upgrade' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not upgrade acme / app. Catalyst 0.4.2 is not published yet.');
    expect(screen.getByRole('alert').textContent).not.toMatch(/pnpm|npm |yarn/);
    expect(screen.queryByText(raw)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText(raw)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.pr.done */
  it('says an upgrade PR opened with its link, and a repo already up to date with no failure', async () => {
    const user = userEvent.setup();
    let current = false;
    const upgradeCatalyst = vi.fn(async () => { if (current) throw Object.assign(new Error('acme/app is up to date.'), { code: 'up-to-date' }); return { number: 4, url: 'https://github.test/acme/app/pull/4' }; });
    await show(rig(START, { catalyst: async () => dev(), upgradeCatalyst }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Upgrade' }));
    await user.click(within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).getByRole('button', { name: 'Upgrade' }));
    expect(await screen.findByRole('link', { name: /\b4$/ })).toBeInTheDocument();
    cleanup();
    current = true;
    await show(rig(START, { catalyst: async () => dev(), upgradeCatalyst }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Upgrade' }));
    await user.click(within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).getByRole('button', { name: 'Upgrade' }));
    expect(await screen.findByText('acme / app is up to date.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.pr.error */
  it('says the plain sentence with the friendly name when the host saw no clear cause, and the error line behind Details', async () => {
    const user = userEvent.setup();
    await show(rig(START, { catalyst: async () => dev(), upgradeCatalyst: async () => { throw Object.assign(new Error('Could not upgrade Catalyst in acme/app.'), { generic: true, details: 'npm error something odd' }); } }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Upgrade' }));
    await user.click(within(await screen.findByRole('alertdialog', {}, { timeout: 5000 })).getByRole('button', { name: 'Upgrade' }));
    const alert = await screen.findByRole('alert');
    expect(alert.querySelector('.fui-MessageBarBody, [class*=MessageBarBody]')?.textContent ?? alert.textContent).toContain('Could not upgrade acme / app.');
    expect(alert).not.toHaveTextContent('acme/app');
    await user.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('npm error something odd')).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade.off */
  it('keeps Upgrade focusable but off, with the reason in its tooltip and once at the top of the block, when the tools do not run', async () => {
    const user = userEvent.setup();
    const upgradeCatalyst = vi.fn();
    await show(rig(START, { catalyst: async () => dev(), upgradeCatalyst, canInstallCatalyst: async () => ({ ok: false, reason: 'The GitHub CLI is not signed in. Run `gh auth login`, then try again.' }) }));
    await openHealth();
    expect(await screen.findByTestId('upgrade-off')).toHaveTextContent(/^Upgrade is not available\. The GitHub CLI is not signed in/);
    expect(screen.getAllByText(/Upgrade is not available/)).toHaveLength(1);
    const b = screen.getByRole('button', { name: 'Upgrade' });
    expect(b).toHaveAttribute('aria-disabled', 'true');
    expect(b).toHaveAttribute('title', expect.stringContaining('gh auth login'));
    await user.click(b);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(upgradeCatalyst).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/settings.catalyst.dev */
  it('does not call a repo on the base of a -dev version out of date', async () => {
    await show(rig(START, { catalyst: async () => cat({ current: '0.4.2-dev', repos: { 'acme/app': { catalyst: true, version: '0.4.2' }, 'acme/lib': { catalyst: true, version: '0.4.3' } } }) }));
    await openHealth();
    expect((await screen.findByRole('button', { name: 'Show Up to date' })).closest('.rx-srow')).toHaveTextContent('Up to date2 on 0.4.2');
    expect(screen.queryByText('Needs upgrade')).toBeNull();
    expect(screen.queryByText(/Latest is/)).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.catalyst.quiet */
  it('says one quiet line when none is out of date, and shows no alert for an unknown version', async () => {
    await show(rig(START, { catalyst: async () => cat({ repos: { 'acme/app': { catalyst: true }, 'acme/lib': { catalyst: true, version: '0.4.2' } } }) }));
    await openHealth();
    expect((await screen.findByRole('button', { name: 'Show Up to date' })).closest('.rx-srow')).toHaveTextContent('Up to date1 on 0.4.2');
    expect(screen.queryByText('Needs upgrade')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/settings.catalyst.all
   * @req FR:reactor/board-page/settings.catalyst.all.pick
   * @req FR:reactor/board-page/settings.catalyst.all.run
   * @req FR:reactor/board-page/settings.catalyst.all.retry
   */
  it('upgrades every picked out-of-date repo one at a time after one confirm, goes on past a failure, and names it at the end', async () => {
    const user = userEvent.setup();
    const repos = { 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/lib': { catalyst: true, version: '0.4.0' }, 'acme/web': { catalyst: true, version: '0.3.0' }, 'beta/tool': { catalyst: true, version: '0.4.2-dev' }, 'beta/new': { catalyst: true, version: '0.4.2' } };
    let busy = 0;
    let most = 0;
    const upgradeCatalyst = vi.fn(async ({ repo }: { repo: string }) => {
      most = Math.max(most, ++busy);
      await new Promise((r) => setTimeout(r, 5));
      busy--;
      if (repo === 'acme/lib') throw Object.assign(new Error('Could not push to acme/lib.'), { details: 'denied' });
      if (repo === 'acme/web') throw Object.assign(new Error('A PR is already open.'), { code: 'pr-open', branch: 'chore/upgrade-catalyst', pr: { number: 9, url: 'https://github.test/acme/web/pull/9' } });
      return { number: 3, url: `https://github.test/${repo}/pull/3` };
    });
    await show(rig(START, { catalyst: async () => cat({ current: '0.4.2', repos }), upgradeCatalyst }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Upgrade all…' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Upgrade 3 repos to Catalyst 0.4.2' });
    const boxes = within(dlg).getAllByRole('checkbox').filter((b) => !/Autopilot/.test(b.closest('label')!.textContent!));
    expect(boxes.map((b) => b.closest('label')!.textContent!.trim())).toEqual(['acme / app', 'acme / lib', 'acme / web']);
    expect(boxes.every((b) => (b as HTMLInputElement).checked)).toBe(true);
    expect(upgradeCatalyst).not.toHaveBeenCalled();
    await user.click(await within(dlg).findByRole('button', { name: 'Upgrade' }));
    expect(await screen.findByRole('button', { name: 'Try 1 again' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText(/^Upgraded \d/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upgrade all…' })).toBeNull();
    expect(upgradeCatalyst.mock.calls.map(([i]) => i.repo)).toEqual(['acme/app', 'acme/lib', 'acme/web']);
    expect(most).toBe(1);
    expect(await screen.findByRole('link', { name: /\b9$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Details' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.catalyst.all.retry */
  it('retries only the failed repos in order, one at a time, updates the summary, and keeps the error of a repo that fails again', async () => {
    const user = userEvent.setup();
    const repos = { 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/lib': { catalyst: true, version: '0.4.0' }, 'acme/web': { catalyst: true, version: '0.3.0' } };
    let round = 0;
    let busy = 0;
    let most = 0;
    const upgradeCatalyst = vi.fn(async ({ repo }: { repo: string }) => {
      most = Math.max(most, ++busy);
      await new Promise((r) => setTimeout(r, 5));
      busy--;
      if (repo === 'acme/web') throw Object.assign(new Error('The disk is full. Free some space.'), { details: 'npm error code ENOSPC' });
      if (repo === 'acme/lib' && round === 0) throw new Error('GitHub could not be reached.');
      return { number: 3, url: `https://github.test/${repo}/pull/3` };
    });
    await show(rig(START, { catalyst: async () => cat({ current: '0.4.2', repos }), upgradeCatalyst }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Upgrade all…' }));
    await user.click(await within(await screen.findByRole('alertdialog')).findByRole('button', { name: 'Upgrade' }));
    expect(await screen.findByRole('button', { name: 'Try 2 again' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText(/^Upgraded \d/)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2);
    round = 1;
    upgradeCatalyst.mockClear();
    await user.click(screen.getByRole('button', { name: 'Try 2 again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try 1 again' })).toBeEnabled(), { timeout: 5000 });
    expect(upgradeCatalyst.mock.calls.map(([i]) => i.repo)).toEqual(['acme/lib', 'acme/web']);
    expect(most).toBe(1);
    expect(screen.getByRole('alert')).toHaveTextContent('The disk is full. Free some space.');
    // A repo with an open PR since then is not upgraded again.
    upgradeCatalyst.mockClear();
    upgradeCatalyst.mockImplementationOnce(async () => { throw Object.assign(new Error('open'), { code: 'pr-open', pr: { number: 9, url: 'https://github.test/acme/web/pull/9' } }); });
    await user.click(screen.getByRole('button', { name: 'Try 1 again' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Try again \d/ })).toBeNull(), { timeout: 5000 });
  });
  /**
   * @req FR:reactor/board-page/settings.catalyst.upgrade.state
   * @req FR:reactor/board-page/settings.catalyst.upgrade.refresh
   */
  it('shows an upgrade PR or branch it found in place of Upgrade, leaves those out of Upgrade all, and reads a repo again from Refresh', async () => {
    const user = userEvent.setup();
    const repos = {
      'acme/app': { catalyst: true, version: '0.4.1', upgradePr: { number: 6, url: 'https://github.test/acme/app/pull/6', state: 'open' as const } },
      'acme/lib': { catalyst: true, version: '0.4.0', upgradeBranch: 'chore/upgrade-catalyst-0.4.2' },
      'acme/web': { catalyst: true, version: '0.3.0' },
      'acme/cli': { catalyst: true, version: '0.3.1' },
    };
    const refreshCatalyst = vi.fn(async () => ({ catalyst: true, version: '0.3.0', upgradePr: { number: 8, url: 'https://github.test/acme/web/pull/8', state: 'open' as const } }));
    const upgradeCatalyst = vi.fn(async () => ({ number: 3, url: 'u' }));
    await show(rig(START, { catalyst: async () => cat({ current: '0.4.2', repos }), upgradeCatalyst, refreshCatalyst }));
    const box = await openHealth();
    expect(within(box).getByRole('link', { name: /\b6$/ })).toBeInTheDocument();
    expect(within(box).queryByText(/branch exists/)).toBeNull();
    expect(within(box).getAllByRole('button', { name: 'Upgrade' })).toHaveLength(3);
    await user.click(within(box).getByRole('button', { name: 'Upgrade all…' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(within(dlg).getAllByRole('checkbox').filter((b) => !/Autopilot/.test(b.closest('label')!.textContent!)).map((b) => b.closest('label')!.textContent!.trim()).sort()).toEqual(['acme / cli', 'acme / web']);
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await user.click(await within(box).findByRole('button', { name: 'More for acme / web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Refresh' }));
    expect(refreshCatalyst).toHaveBeenCalledWith('acme/web');
    expect(await within(box).findByRole('link', { name: /\b8$/ })).toBeInTheDocument();
    expect(within(box).getAllByRole('button', { name: 'Upgrade' })).toHaveLength(2);
    expect(upgradeCatalyst).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/settings.catalyst.all.pick */
  it('upgrades only the repos left checked', async () => {
    const user = userEvent.setup();
    const upgradeCatalyst = vi.fn(async () => ({ number: 3, url: 'u' }));
    await show(rig(START, { catalyst: async () => cat({ current: '0.4.2', repos: { 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/lib': { catalyst: true, version: '0.4.0' } } }), upgradeCatalyst }));
    await openHealth();
    await user.click(await screen.findByRole('button', { name: 'Upgrade all…' }));
    const dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('checkbox', { name: 'acme / app' }));
    await user.click(within(dlg).getByRole('button', { name: 'Upgrade' }));
    await waitFor(() => expect(upgradeCatalyst).toHaveBeenCalledTimes(1));
    expect(upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/lib', version: '0.4.2', autopilot: true });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Upgrade all…' })).toBeNull());
  });
});

describe('Sweep limits', () => {
  /** @req FR:reactor/sweep-driver/settings.card.edit */
  it('sets sessions at once with a slider in the limits of the same card, saved when the owner lets go', async () => {
    const user = userEvent.setup();
    const r = rig(START);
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
  /**
   * @req FR:reactor/sweep-driver/settings.card.edit.field
   * @req FR:reactor/sweep-driver/settings.card.edit.nest
   */
  it('takes a higher number in the value field, with a gentle warning nested under the limit and no block', async () => {
    const user = userEvent.setup();
    const r = rig(START);
    await show(r);
    await user.click(await screen.findByRole('button', { name: 'Show limits' }));
    expect(screen.queryByRole('button', { name: /Custom/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit Max sessions' }));
    const n = screen.getByRole('spinbutton', { name: 'Max sessions' });
    await user.clear(n);
    await user.type(n, '12{Enter}');
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.maxSessions': '12' }));
    const warn = await screen.findByText(/sessions at once can slow your computer/);
    expect(warn.closest('.rx-kids')).toHaveAttribute('aria-label', 'Limits');
  });
});
