import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CLAUDE_BUILT_INS, createCommands, findClone } from '../src/host/commands';

const home = mkdtempSync(join(tmpdir(), 'rx-commands-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const put = (...p: string[]) => { mkdirSync(join(home, ...p.slice(0, -1)), { recursive: true }); writeFileSync(join(home, ...p), 'body that is never read'); };
const json = (value: unknown, ...p: string[]) => { mkdirSync(join(home, ...p.slice(0, -1)), { recursive: true }); writeFileSync(join(home, ...p), JSON.stringify(value)); };
const origin = (url: string, ...p: string[]) => { mkdirSync(join(home, ...p, '.git'), { recursive: true }); writeFileSync(join(home, ...p, '.git', 'config'), `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`); };
const plugin = (market: string, name: string, version: string) => join(home, '.claude', 'plugins', 'cache', market, name, version);

describe('commands the owner has', () => {
  // User commands and skills, the enabled plugins only, and the built-ins, each with its source.
  // @req FR:reactor/app/host.commands
  // @req FR:reactor/app/host.commands.claude
  it('lists user commands and skills, enabled plugins from their install path, and the built-ins, each with its source', () => {
    put('.claude', 'commands', 'ship.md');
    put('.claude', 'commands', 'notes.txt');
    put('.claude', 'skills', 'tidy', 'SKILL.md');
    put('.claude', 'skills', 'empty', 'README.md');
    // The install path names 1.0.0, so a newer folder in the cache is not read.
    put('.claude', 'plugins', 'cache', 'm', 'acme', '1.0.0', 'skills', 'review', 'SKILL.md');
    put('.claude', 'plugins', 'cache', 'm', 'acme', '1.0.0', 'commands', 'fix.md');
    put('.claude', 'plugins', 'cache', 'm', 'acme', '9.9.9', 'skills', 'stale', 'SKILL.md');
    put('.claude', 'plugins', 'cache', 'm', 'off', '1.0.0', 'skills', 'hidden', 'SKILL.md');
    json({ version: 2, plugins: { 'acme@m': [{ scope: 'user', installPath: plugin('m', 'acme', '1.0.0') }], 'off@m': [{ scope: 'user', installPath: plugin('m', 'off', '1.0.0') }] } }, '.claude', 'plugins', 'installed_plugins.json');
    json({ enabledPlugins: { 'acme@m': true, 'off@m': false } }, '.claude', 'settings.json');
    const v = createCommands({ env: {}, home }).list();
    expect(v.commands).toEqual([
      { name: '/ship', source: 'user' },
      { name: '/tidy', source: 'user' },
      { name: '/acme:fix', source: 'plugin', plugin: 'acme' },
      { name: '/acme:review', source: 'plugin', plugin: 'acme' },
      ...CLAUDE_BUILT_INS.map((name) => ({ name, source: 'builtin' })),
    ]);
  });
  // @req FR:reactor/app/host.commands.platform
  it('answers the platform it read and names the platforms with no provider, with the reason', () => {
    const v = createCommands({ env: {}, home }).list();
    expect(v.platform).toEqual({ id: 'claude', name: 'Claude Code', available: true });
    const off = v.platforms.filter((p) => !p.available);
    expect(off.map((p) => p.name)).toEqual(['Cursor', 'GitHub Copilot']);
    for (const p of off) expect(p.reason).toMatch(/Claude Code/);
  });
  // @req FR:reactor/app/host.commands.claude
  it('honors CLAUDE_CONFIG_DIR and answers only the built-ins when the folder is missing', () => {
    expect(createCommands({ env: { CLAUDE_CONFIG_DIR: join(home, 'none') }, home }).list().commands.every((c) => c.source === 'builtin')).toBe(true);
  });
});

describe('the commands of a repo', () => {
  // @req FR:reactor/app/host.commands.repo
  it('finds the clone in the checkouts folder, then the code folders, only when its origin is that repo', () => {
    origin('git@github.com:acme/web.git', 'work', 'web');
    origin('https://github.com/other/app.git', 'dev', 'app');
    origin('https://github.com/acme/app', 'dev', 'acme', 'app');
    expect(findClone('acme/web', { checkouts: join(home, 'work'), home })).toBe(join(home, 'work', 'web'));
    expect(findClone('acme/app', { checkouts: '', home })).toBe(join(home, 'dev', 'acme', 'app'));
    expect(findClone('acme/none', { checkouts: '', home })).toBeUndefined();
  });
  // @req FR:reactor/app/host.commands.repo
  it('reads a worktree clone through its gitdir file', () => {
    origin('https://github.com/acme/lib.git', 'src', 'lib-main');
    mkdirSync(join(home, 'src', 'lib-main', '.git', 'worktrees', 'lib'), { recursive: true });
    writeFileSync(join(home, 'src', 'lib-main', '.git', 'worktrees', 'lib', 'commondir'), '../..\n');
    mkdirSync(join(home, 'src', 'lib'), { recursive: true });
    writeFileSync(join(home, 'src', 'lib', '.git'), `gitdir: ${join(home, 'src', 'lib-main', '.git', 'worktrees', 'lib')}\n`);
    expect(findClone('acme/lib', { checkouts: '', home })).toBe(join(home, 'src', 'lib'));
  });
  // @req FR:reactor/app/host.commands.repo
  it('lists the repo commands and skills and the plugins the repo enables, with the clone path, and no path when none is found', () => {
    put('work', 'web', '.claude', 'commands', 'deploy.md');
    put('work', 'web', '.claude', 'skills', 'audit', 'SKILL.md');
    put('.claude', 'plugins', 'cache', 'm', 'team', '2.0.0', 'skills', 'triage', 'SKILL.md');
    json({ version: 2, plugins: { 'acme@m': [{ scope: 'user', installPath: plugin('m', 'acme', '1.0.0') }], 'team@m': [{ scope: 'project', projectPath: join(home, 'work', 'web'), installPath: plugin('m', 'team', '2.0.0') }] } }, '.claude', 'plugins', 'installed_plugins.json');
    json({ enabledPlugins: { 'team@m': true } }, 'work', 'web', '.claude', 'settings.json');
    const v = createCommands({ env: {}, home, checkouts: () => join(home, 'work') }).list(['acme/web', 'acme/none']);
    expect(v.repos['acme/web']).toEqual({ path: join(home, 'work', 'web'), commands: [
      { name: '/audit', source: 'repo' },
      { name: '/deploy', source: 'repo' },
      { name: '/team:triage', source: 'plugin', plugin: 'team' },
    ] });
    expect(v.repos['acme/none']).toEqual({ clone: join(home, 'work', 'none'), commands: [] });
    expect(createCommands({ env: {}, home }).list(['acme/none']).repos['acme/none']).toEqual({ commands: [] });
  });
});
