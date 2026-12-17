import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { importPolicy, migrateLegacy, reactorDir, userDir, userPolicyFile } from '../src/host/userdir';

const dir = mkdtempSync(join(tmpdir(), 'rx-userdir-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const put = (home: string, rel: string[], text: string) => { const f = join(home, ...rel); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); return f; };

describe('the user folder', () => {
  // @req FR:reactor/queue-feed/fresh.userdir
  it('puts config in .xe/config and state in .xe/reactor under the home folder', () => {
    expect(userDir('/h')).toBe(join('/h', '.xe'));
    expect(reactorDir('/h')).toBe(join('/h', '.xe', 'reactor'));
    expect(userPolicyFile('/h')).toBe(join('/h', '.xe', 'config', 'reactor.json'));
  });
  // @req FR:reactor/queue-feed/fresh.userdir.migrate
  it('moves the old files once, never over a new file, and logs each move', () => {
    const home = join(dir, 'a');
    put(home, ['.catalyst', 'actions.json'], 'old-actions');
    put(home, ['.catalyst', 'cache', 'queue.json'], 'old-queue');
    put(home, ['.catalyst', 'banners.json'], 'old-banners');
    put(home, ['.xe', 'reactor', 'banners.json'], 'new-banners');
    const seen: string[] = [];
    const moved = migrateLegacy({ home, env: {}, log: (e) => seen.push(e) });
    expect(moved).toHaveLength(2);
    expect(readFileSync(join(home, '.xe', 'reactor', 'actions.json'), 'utf8')).toBe('old-actions');
    expect(readFileSync(join(home, '.xe', 'reactor', 'cache', 'queue.json'), 'utf8')).toBe('old-queue');
    expect(existsSync(join(home, '.catalyst', 'actions.json'))).toBe(false);
    expect(readFileSync(join(home, '.xe', 'reactor', 'banners.json'), 'utf8')).toBe('new-banners');
    expect(existsSync(join(home, '.catalyst', 'banners.json'))).toBe(true);
    expect(seen).toEqual(['migrate', 'migrate']);
    expect(migrateLegacy({ home, env: {} })).toEqual([]);
  });
  it('leaves a file whose env override points elsewhere', () => {
    const home = join(dir, 'b');
    put(home, ['.catalyst', 'actions.json'], 'x');
    expect(migrateLegacy({ home, env: { REACTOR_ACTIONS_FILE: '/elsewhere.json' } })).toEqual([]);
    expect(existsSync(join(home, '.catalyst', 'actions.json'))).toBe(true);
  });
});

describe('the one config file', () => {
  // @req FR:reactor/queue-feed/fresh.config.import
  it('copies the first project file found once, and changes no original', () => {
    const home = join(dir, 'c');
    const orig = put(join(dir, 'proj'), ['.xe', 'config', 'reactor.json'], '{"p":1}');
    const seen: string[] = [];
    expect(importPolicy({ appDir: join(dir, 'proj', 'apps', 'x'), home, env: {}, log: (e) => seen.push(e) })).toBe(userPolicyFile(home));
    expect(readFileSync(userPolicyFile(home), 'utf8')).toBe('{"p":1}');
    expect(readFileSync(orig, 'utf8')).toBe('{"p":1}');
    expect(seen).toEqual(['import-config']);
    writeFileSync(userPolicyFile(home), '{"mine":1}');
    expect(importPolicy({ appDir: join(dir, 'proj'), home, env: {} })).toBeUndefined();
    expect(readFileSync(userPolicyFile(home), 'utf8')).toBe('{"mine":1}');
  });
  it('falls back to the file of the old folder, and does nothing when REACTOR_QUEUE_CONFIG is set', () => {
    const home = join(dir, 'd');
    put(home, ['.catalyst', 'reactor.json'], '{"old":1}');
    expect(importPolicy({ appDir: join(dir, 'none'), home, env: { REACTOR_QUEUE_CONFIG: '/x.json' } })).toBeUndefined();
    expect(importPolicy({ appDir: join(dir, 'none'), home, env: {} })).toBe(userPolicyFile(home));
    expect(existsSync(join(home, '.catalyst', 'reactor.json'))).toBe(true);
  });
});
