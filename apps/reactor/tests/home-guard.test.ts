import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { actionsFile } from '../src/host/actions';
import { logFile } from '../src/host/log';
import { reactorDir, reactorPath } from '../src/host/userdir';

describe('test state folder', () => {
  /** @req FR:reactor/queue-feed/fresh.userdir.override */
  it('keeps the logs and the state of every test out of the real ~/.xe', () => {
    const real = join(homedir(), '.xe');
    for (const p of [reactorDir(), reactorPath('x'), logFile({}), actionsFile({})]) {
      expect(p.startsWith(real)).toBe(false);
      expect(p.startsWith(tmpdir())).toBe(true);
    }
  });
  /** @req FR:reactor/queue-feed/fresh.userdir.override */
  it('uses the folder of REACTOR_DIR when it is set, and the home folder when it is not', () => {
    const was = process.env.REACTOR_DIR;
    try {
      delete process.env.REACTOR_DIR;
      expect(reactorDir()).toBe(join(homedir(), '.xe', 'reactor'));
      process.env.REACTOR_DIR = join(tmpdir(), 'x-reactor');
      expect(reactorDir()).toBe(join(tmpdir(), 'x-reactor'));
      expect(reactorDir('/other')).toBe(join('/other', '.xe', 'reactor'));
    } finally { process.env.REACTOR_DIR = was; }
  });
});
