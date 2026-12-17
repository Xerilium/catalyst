import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createCommands } from '../src/host/commands';

const home = mkdtempSync(join(tmpdir(), 'rx-commands-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const put = (...p: string[]) => { mkdirSync(join(home, ...p.slice(0, -1)), { recursive: true }); writeFileSync(join(home, ...p), 'body that is never read'); };

describe('commands the owner has', () => {
  // @req FR:reactor/app/host.commands
  it('lists user commands, user skills, and the newest version of each plugin, by name', () => {
    put('.claude', 'commands', 'ship.md');
    put('.claude', 'commands', 'notes.txt');
    put('.claude', 'skills', 'tidy', 'SKILL.md');
    put('.claude', 'skills', 'empty', 'README.md');
    put('.claude', 'plugins', 'cache', 'm', 'acme', '1.0.0', 'skills', 'old', 'SKILL.md');
    put('.claude', 'plugins', 'cache', 'm', 'acme', '1.1.0', 'skills', 'review', 'SKILL.md');
    put('.claude', 'plugins', 'cache', 'm', 'acme', '1.1.0', 'commands', 'fix.md');
    expect(createCommands({ env: {}, home }).list()).toEqual(['/acme:fix', '/acme:review', '/ship', '/tidy']);
  });
  it('honors CLAUDE_CONFIG_DIR and answers nothing when the folder is missing', () => {
    expect(createCommands({ env: { CLAUDE_CONFIG_DIR: join(home, 'none') }, home }).list()).toEqual([]);
  });
});
