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
      { name: '/ship', source: 'user', platform: 'claude' },
      { name: '/tidy', source: 'user', platform: 'claude' },
      { name: '/acme:fix', source: 'plugin', plugin: 'acme', platform: 'claude' },
      { name: '/acme:review', source: 'plugin', plugin: 'acme', platform: 'claude' },
      ...CLAUDE_BUILT_INS.map((name) => ({ name, source: 'builtin', platform: 'claude' })),
    ]);
  });
  // @req FR:reactor/app/host.commands.platform
  it('answers only the platforms it finds, with Claude Code first, and says which ones Reactor cannot run yet', () => {
    const v = createCommands({ env: {}, home }).list();
    expect(v.platforms).toEqual([{ id: 'claude', name: 'Claude Code', runs: true }]);
    const other = mkdtempSync(join(tmpdir(), 'rx-commands-other-'));
    try {
      for (const d of ['.cursor', '.codex', '.copilot']) mkdirSync(join(other, d), { recursive: true });
      const all = createCommands({ env: {}, home: other }).list().platforms;
      expect(all.map((p) => [p.name, p.runs])).toEqual([['Claude Code', true], ['Cursor', false], ['Codex', false], ['GitHub Copilot', false]]);
      for (const p of all.slice(1)) expect(p.reason).toBe(`Reactor cannot run ${p.name} yet.`);
      for (const p of all) expect(p.reason ?? '').not.toMatch(/only/);
    } finally { rmSync(other, { recursive: true, force: true }); }
  });
  // @req FR:reactor/app/host.commands.others
  it('lists Cursor commands, Codex prompts and skills, and Copilot skills, each tagged with its platform', () => {
    const other = mkdtempSync(join(tmpdir(), 'rx-commands-other-'));
    const at = (...p: string[]) => { mkdirSync(join(other, ...p.slice(0, -1)), { recursive: true }); writeFileSync(join(other, ...p), 'never read'); };
    try {
      at('.cursor', 'commands', 'polish.md');
      at('.codex', 'prompts', 'triage.md');
      at('.codex', 'skills', 'audit', 'SKILL.md');
      at('.copilot', 'skills', 'ship', 'SKILL.md');
      const c = createCommands({ env: {}, home: other }).list().commands.filter((x) => x.platform !== 'claude');
      expect(c).toEqual([
        { name: '/polish', source: 'user', platform: 'cursor' },
        { name: '/prompts:triage', source: 'user', platform: 'codex' },
        { name: '$audit', source: 'user', platform: 'codex' },
        { name: '/ship', source: 'user', platform: 'copilot' },
      ]);
      // CODEX_HOME moves the Codex folder.
      expect(createCommands({ env: { CODEX_HOME: join(other, 'none') }, home: other }).list().platforms.map((p) => p.id)).not.toContain('codex');
    } finally { rmSync(other, { recursive: true, force: true }); }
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
      { name: '/audit', source: 'repo', platform: 'claude' },
      { name: '/deploy', source: 'repo', platform: 'claude' },
      { name: '/team:triage', source: 'plugin', plugin: 'team', platform: 'claude' },
    ] });
    expect(v.repos['acme/none']).toEqual({ clone: join(home, 'work', 'none'), commands: [] });
    expect(createCommands({ env: {}, home }).list(['acme/none']).repos['acme/none']).toEqual({ commands: [] });
  });
});

describe('the commands of a repo on other platforms', () => {
  // @req FR:reactor/app/host.commands.others
  // @req FR:reactor/app/host.commands.platform
  it('lists the Cursor commands and the Copilot prompts and skills of a clone, and finds those platforms from the clone', () => {
    origin('https://github.com/acme/multi.git', 'work', 'multi');
    put('work', 'multi', '.cursor', 'commands', 'lint.md');
    put('work', 'multi', '.github', 'prompts', 'plan.prompt.md');
    put('work', 'multi', '.github', 'prompts', 'README.md');
    put('work', 'multi', '.github', 'skills', 'qa', 'SKILL.md');
    const v = createCommands({ env: {}, home, checkouts: () => join(home, 'work') }).list(['acme/multi']);
    expect(v.repos['acme/multi']!.commands.filter((c) => c.platform !== 'claude')).toEqual([
      { name: '/lint', source: 'repo', platform: 'cursor' },
      { name: '/plan', source: 'repo', platform: 'copilot' },
      { name: '/qa', source: 'repo', platform: 'copilot' },
    ]);
    expect(v.platforms.map((p) => p.id)).toEqual(['claude', 'cursor', 'copilot']);
  });
});
