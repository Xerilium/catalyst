import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type CatalystView, type PolicyView, type QueueHost } from '../src';

const START: Record<string, string> = { 'queue.owners': 'acme' };
const PR = 'https://github.test/acme/app/pull/6';

function rig(extra: Record<string, unknown> = {}, values: Record<string, string> = START) {
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [{ repo: 'acme/app', collection: 'acme' }, { repo: 'acme/web', collection: 'acme' }, { repo: 'acme/lib', collection: 'acme' }] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (): Promise<PolicyView> => ({ file: '/x', values: { ...values }, repos: [] })),
    searchRepos: vi.fn(async () => []),
    ...extra,
  } satisfies QueueHost & Record<string, unknown>;
  return h as typeof h & Record<string, ReturnType<typeof vi.fn>>;
}
const cat = (repos: CatalystView['repos'], current = '0.4.2'): CatalystView => ({ current, repos });
const show = async (h: ReturnType<typeof rig>) => {
  render(<SettingsView host={h} onDone={vi.fn()} />);
  await screen.findByRole('heading', { level: 2, name: 'Settings' });
  const b = await screen.findByRole('button', { name: /^(Show|Hide) Catalyst repos$/ });
  if (b.getAttribute('aria-expanded') !== 'true') await userEvent.click(b);
  return screen.getByRole('region', { name: 'Catalyst repos' });
};
const rowOf = (name: string) => screen.getByText(name, { selector: '.rx-catr .rx-grow' }).closest('.rx-catr') as HTMLElement;
beforeEach(() => localStorage.clear());

describe('the Catalyst repos rows', () => {
  /**
   * @req FR:reactor/board-page/settings.catalyst.cols
   * @req FR:reactor/board-page/settings.catalyst.summary
   */
  it('lines up name, version, action, and menu in each row, and drops the latest and up to date words', async () => {
    const user = userEvent.setup();
    const h = rig({ catalyst: async () => cat({ 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/web': { catalyst: true, version: '0.4.0' }, 'acme/lib': { catalyst: true, version: '0.4.2' } }), upgradeCatalyst: vi.fn(), refreshCatalyst: vi.fn() });
    const box = await show(h);
    await user.click(await within(box).findByRole('button', { name: 'Show Up to date' }));
    const app = rowOf('acme / app');
    expect([...app.children].map((c) => c.className.split(' ').find((n) => /^rx-cat(v|a|m)$/.test(n)) ?? '')).toEqual(['', '', 'rx-catv', 'rx-cata', 'rx-catm']);
    expect(app.querySelector('.rx-catv')).toHaveTextContent('0.4.1');
    expect(within(app).getByRole('button', { name: 'Upgrade' })).toBeInTheDocument();
    const lib = rowOf('acme / lib');
    expect([...lib.children].map((c) => c.className.split(' ').find((n) => /^rx-cat(v|a|m)$/.test(n)) ?? '')).toEqual(['', '', 'rx-catv', 'rx-cata', 'rx-catm']);
    expect(box).not.toHaveTextContent(/Latest is/);
    expect(lib).not.toHaveTextContent(/up to date/i);
    // Two versions repeat, newest first; the latest follows. The Up to date row names the latest.
    expect(screen.getByRole('button', { name: 'Hide Needs upgrade' }).closest('.rx-srow')).toHaveTextContent('1 on 0.4.1 · 1 on 0.4.0 · Latest: 0.4.2');
    expect(screen.getByRole('button', { name: 'Hide Up to date' }).closest('.rx-srow')).toHaveTextContent('1 on 0.4.2');
  });
  /** @req FR:reactor/board-page/settings.catalyst.summary */
  it('shows a range for three versions or more', async () => {
    await show(rig({ catalyst: async () => cat({ 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/web': { catalyst: true, version: '0.3.0' }, 'acme/lib': { catalyst: true, version: '0.4.0' } }, '0.5.0') }));
    expect(screen.getByRole('button', { name: 'Hide Needs upgrade' }).closest('.rx-srow')).toHaveTextContent('3 on 0.3.0-0.4.1 · Latest: 0.5.0');
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade.state */
  it('shows an open PR as a link that opens in Reactor, with a robot before the number when the PR has Autopilot', async () => {
    const user = userEvent.setup();
    const h = rig({ catalyst: async () => cat({ 'acme/app': { catalyst: true, version: '0.4.1', upgradePr: { number: 6, url: PR, state: 'open', autopilot: true } }, 'acme/web': { catalyst: true, version: '0.4.1', upgradePr: { number: 7, url: 'https://github.test/acme/web/pull/7', state: 'open' } } }), upgradeCatalyst: vi.fn() });
    await show(h);
    const app = rowOf('acme / app');
    const link = within(app).getByRole('link', { name: /PR #6/ });
    expect(link.querySelector('svg')).not.toBeNull();
    expect(within(rowOf('acme / web')).getByRole('link', { name: 'PR #7' }).querySelector('svg')).toBeNull();
    expect(within(app).queryByRole('button', { name: 'Upgrade' })).toBeNull();
    await user.click(link);
    expect(h.open).toHaveBeenCalledWith(PR);
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade.autopilot */
  it('offers Turn on Autopilot in the menu when the upgrade PR has none, and adds it to that PR', async () => {
    const user = userEvent.setup();
    let done!: () => void;
    const enableUpgradeAutopilot = vi.fn(() => new Promise<undefined>((ok) => { done = () => ok(undefined); }));
    const h = rig({ catalyst: async () => cat({ 'acme/app': { catalyst: true, version: '0.4.1', upgradePr: { number: 6, url: PR, state: 'open', autopilot: false } }, 'acme/web': { catalyst: true, version: '0.4.1', upgradePr: { number: 7, url: 'u', state: 'open', autopilot: true } } }), upgradeCatalyst: vi.fn(), refreshCatalyst: vi.fn(), enableUpgradeAutopilot });
    await show(h);
    await user.click(within(rowOf('acme / web')).getByRole('button', { name: 'More for acme / web' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Refresh']);
    await user.keyboard('{Escape}');
    await user.click(within(rowOf('acme / app')).getByRole('button', { name: 'More for acme / app' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Refresh', 'Turn on Autopilot']);
    items.forEach((i) => expect(i.querySelector('svg')).not.toBeNull());
    await user.click(items[1]!);
    expect(enableUpgradeAutopilot).toHaveBeenCalledWith({ repo: 'acme/app', number: 6 });
    // A spinner takes the place of the Autopilot icon while it runs. @req FR:reactor/board-page/settings.catalyst.upgrade.autopilot
    const act = rowOf('acme / app').querySelector('.rx-cata') as HTMLElement;
    await waitFor(() => expect(within(act).getByRole('progressbar')).toBeInTheDocument());
    expect(within(act).queryByRole('img', { name: /Autopilot/ })).toBeNull();
    done();
    await waitFor(() => expect(within(act).queryByRole('progressbar')).toBeNull());
    await waitFor(() => expect(within(rowOf('acme / app')).getByRole('link', { name: /PR #6/ }).querySelector('svg')).not.toBeNull());
  });
});

describe('the upgrade dialogs', () => {
  const one = (extra: Record<string, unknown> = {}) => rig({ catalyst: async () => cat({ 'acme/app': { catalyst: true, version: '0.4.1' } }), upgradeCatalyst: vi.fn(async () => ({ number: 3, url: 'u' })), ...extra });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade */
  it('titles the dialog by the repo and version, names no package manager, and turns Autopilot on by default', async () => {
    const user = userEvent.setup();
    const h = one({ catalystPm: async () => ({ pm: 'pnpm', from: 'repo' }) });
    await show(h);
    await user.click(within(rowOf('acme / app')).getByRole('button', { name: 'Upgrade' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Upgrade acme / app to Catalyst 0.4.2' });
    expect(dlg).not.toHaveTextContent(/npm|pnpm|yarn|bun|package manager|chore\(catalyst\)/i);
    const box = within(dlg).getByRole('checkbox', { name: 'Turn on Autopilot on the PR' });
    expect(box).toBeChecked();
    await user.click(within(dlg).getByRole('button', { name: 'Upgrade' }));
    expect(h.upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/app', version: '0.4.2', autopilot: true });
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade */
  it('passes autopilot false when the option is cleared', async () => {
    const user = userEvent.setup();
    const h = one();
    await show(h);
    await user.click(within(rowOf('acme / app')).getByRole('button', { name: 'Upgrade' }));
    const dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('checkbox', { name: 'Turn on Autopilot on the PR' }));
    await user.click(within(dlg).getByRole('button', { name: 'Upgrade' }));
    expect(h.upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/app', version: '0.4.2', autopilot: false });
  });
  /** @req FR:reactor/board-page/settings.catalyst.all.pick */
  it('titles Upgrade all by the repo count, offers Autopilot, and passes it to each repo', async () => {
    const user = userEvent.setup();
    const h = rig({ catalyst: async () => cat({ 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/web': { catalyst: true, version: '0.4.1' } }), upgradeCatalyst: vi.fn(async () => ({ number: 3, url: 'u' })) });
    await show(h);
    await user.click(await screen.findByRole('button', { name: 'Upgrade all…' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Upgrade 2 repos to Catalyst 0.4.2' });
    expect(dlg).not.toHaveTextContent(/npm|pnpm|yarn|bun|package manager/i);
    await user.click(within(dlg).getByRole('checkbox', { name: 'Turn on Autopilot on the PR' }));
    await user.click(within(dlg).getByRole('button', { name: 'Upgrade' }));
    await waitFor(() => expect(h.upgradeCatalyst).toHaveBeenCalledTimes(2));
    expect(h.upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/app', version: '0.4.2', autopilot: false });
  });
  /** @req FR:reactor/board-page/settings.catalyst.upgrade.branch */
  describe('with a branch and no PR', () => {
    const branched = (check: unknown, extra: Record<string, unknown> = {}) => rig({ catalyst: async () => cat({ 'acme/app': { catalyst: true, version: '0.4.1', upgradeBranch: 'chore/upgrade-catalyst-0.4.2' } }), upgradeCatalyst: vi.fn(async () => ({ number: 3, url: 'u' })), upgradeCheck: vi.fn(async () => check), ...extra });
    it('shows Upgrade, and when the branch targets the latest release explains it and offers Open PR and New branch', async () => {
      const user = userEvent.setup();
      const h = branched({ branch: 'chore/upgrade-catalyst-0.4.2', targetsLatest: true, version: '0.4.2' });
      await show(h);
      expect(within(rowOf('acme / app')).queryByText(/branch exists/)).toBeNull();
      await user.click(within(rowOf('acme / app')).getByRole('button', { name: 'Upgrade' }));
      const dlg = await screen.findByRole('alertdialog', { name: 'Upgrade acme / app to Catalyst 0.4.2' });
      expect(h.upgradeCheck).toHaveBeenCalledWith('acme/app');
      expect(await within(dlg).findByText(/already an upgrade branch/i)).toBeInTheDocument();
      expect(within(dlg).getByRole('checkbox', { name: 'Turn on Autopilot on the PR' })).toBeChecked();
      await user.click(within(dlg).getByRole('button', { name: 'Open PR' }));
      expect(h.upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/app', version: '0.4.2', autopilot: true, mode: 'reuse' });
    });
    it('offers Update branch when the branch is for an older release, which resets it', async () => {
      const user = userEvent.setup();
      const h = branched({ branch: 'chore/upgrade-catalyst-0.4.1', targetsLatest: false, version: '0.4.1' });
      await show(h);
      await user.click(within(rowOf('acme / app')).getByRole('button', { name: 'Upgrade' }));
      const dlg = await screen.findByRole('alertdialog');
      expect(await within(dlg).findByRole('button', { name: 'Update branch' })).toBeInTheDocument();
      expect(within(dlg).queryByRole('button', { name: 'Open PR' })).toBeNull();
      await user.click(within(dlg).getByRole('button', { name: 'Update branch' }));
      expect(h.upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/app', version: '0.4.2', autopilot: true, mode: 'reset' });
    });
    it('starts a new branch from New branch', async () => {
      const user = userEvent.setup();
      const h = branched({ branch: 'b', targetsLatest: true, version: '0.4.2' });
      await show(h);
      await user.click(within(rowOf('acme / app')).getByRole('button', { name: 'Upgrade' }));
      const dlg = await screen.findByRole('alertdialog');
      await user.click(await within(dlg).findByRole('button', { name: 'New branch' }));
      expect(h.upgradeCatalyst).toHaveBeenCalledWith({ repo: 'acme/app', version: '0.4.2', autopilot: true, mode: 'new' });
    });
    it('treats the branch as the latest when the host cannot check it', async () => {
      const user = userEvent.setup();
      const h = branched(null, { upgradeCheck: undefined });
      await show(h);
      await user.click(within(rowOf('acme / app')).getByRole('button', { name: 'Upgrade' }));
      await user.click(await within(await screen.findByRole('alertdialog')).findByRole('button', { name: 'Open PR' }));
      expect(h.upgradeCatalyst).toHaveBeenCalledWith(expect.objectContaining({ repo: 'acme/app', mode: 'reuse' }));
    });
  });
});

describe('Other repos names', () => {
  /** @req FR:reactor/board-page/settings.commands.repos @req FR:reactor/board-page/settings.commands.suggest.clone */
  it('shows the friendly name of each repo and no line about where commands are read from', async () => {
    const user = userEvent.setup();
    const h = rig({ catalyst: async () => cat({ 'acme/web': { catalyst: false } }), commands: async () => ({ platforms: [], commands: [], repos: { 'acme/web': { path: '/code/web', commands: [] } } }) }, { ...START, 'queue.names': 'acme/web=Website' });
    render(<SettingsView host={h} onDone={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Show other repos' }));
    const g = await screen.findByRole('group', { name: 'Website' });
    expect(g).toHaveTextContent('Website');
    expect(g).not.toHaveTextContent('acme/web');
    expect(within(g).getByRole('combobox', { name: 'Sweep, Website' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Reads commands from');
  });
});

describe('buttons never wrap', () => {
  const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');
  const nowrap = /^(\.fui-Button[^{\n]+)\{ white-space: nowrap; \}$/m.exec(css)?.[1]?.trim() ?? '';
  /** @req FR:reactor/board-page/look.nowrap */
  it('keeps one nowrap rule for every button, and lets a row of dialog buttons wrap by whole buttons', () => {
    expect(nowrap).toContain('.fui-Button');
    expect(nowrap).toContain('button');
    expect(css).toMatch(/\.fui-DialogActions \{ flex-wrap: wrap; \}/);
    expect(css).not.toMatch(/\.fui-Button[^{]*\{[^}]*white-space: (normal|pre-wrap)/);
  });
  /** @req FR:reactor/board-page/look.nowrap */
  it('covers every button of the Upgrade dialog', async () => {
    const user = userEvent.setup();
    const h = rig({ catalyst: async () => cat({ 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/web': { catalyst: true, version: '0.4.1' } }), upgradeCatalyst: vi.fn(async () => ({ number: 3, url: 'u' })) });
    await show(h);
    await user.click(await screen.findByRole('button', { name: 'Upgrade all…' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Upgrade 2 repos to Catalyst 0.4.2' });
    const buttons = [...dlg.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThan(1);
    for (const b of buttons) expect(b.matches(nowrap), b.textContent ?? '').toBe(true);
    expect(dlg.querySelector('.fui-DialogActions')).not.toBeNull();
  });
});
