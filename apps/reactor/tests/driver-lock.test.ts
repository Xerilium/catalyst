import { atDefaultHome } from './home';
import { mkdtempSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLock, lockFile } from '../src/host/driver/lock';
import { reapOrphans } from '../src/host/driver/runner';

const where = () => join(mkdtempSync(join(tmpdir(), 'reactor-lock-')), 'host.lock');

describe('host lock', () => {
  // @req FR:reactor/sweep-driver/run.lock
  it('lets one host take the lock, keeps a second one out, and frees it on release', () => {
    const file = where();
    const a = createLock({ file, pid: 100, alive: () => true });
    const b = createLock({ file, pid: 200, alive: () => true });
    expect(a.take()).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ pid: 100 });
    expect(b.take()).toBe(false);
    expect(b.holder()).toBe(100);
    expect(a.take()).toBe(true);
    b.release();
    expect(existsSync(file)).toBe(true);
    a.release();
    expect(existsSync(file)).toBe(false);
    expect(b.take()).toBe(true);
  });
  // @req FR:reactor/sweep-driver/run.lock.stale
  it('takes a lock whose pid no longer runs, and one that is not readable', () => {
    const file = where();
    writeFileSync(file, JSON.stringify({ pid: 999, startedAt: 'x' }));
    expect(createLock({ file, pid: 1, alive: (p) => p !== 999 }).take()).toBe(true);
    const bad = where();
    writeFileSync(bad, 'nope');
    expect(createLock({ file: bad, pid: 1, alive: () => true }).take()).toBe(true);
  });
  // @req FR:reactor/sweep-driver/run.lock
  it('keeps the lock in the Reactor folder, or where REACTOR_LOCK_FILE points', () => {
    expect(atDefaultHome(() => lockFile({}))).toMatch(/[/\\]\.xe[/\\]reactor[/\\]host\.lock$/);
    expect(lockFile({ REACTOR_LOCK_FILE: '/x/l' })).toBe('/x/l');
  });
});

describe('orphan runs', () => {
  // @req FR:reactor/sweep-driver/run.stop.orphan
  it('stops only a live pid whose command is claude', () => {
    const killed: number[] = [];
    const commands: Record<number, string | undefined> = { 1: '/usr/local/bin/claude -p --output-format stream-json', 2: '/usr/bin/vim notes.md', 3: undefined };
    reapOrphans([1, 2, 3], { commandOf: (p) => commands[p], kill: (p) => killed.push(p) });
    expect(killed).toEqual([1]);
  });
});

// @req FR:reactor/sweep-driver/run.lock.safe
describe('a lock that is written whole and tied to the start of its process', () => {
  it('never shows a half-written file: a reader that sees an empty file reads again before it takes the lock over', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-lock-')), 'host.lock');
    writeFileSync(file, '');
    let reads = 0;
    const fixed = (): void => { writeFileSync(file, JSON.stringify({ pid: 100, procStart: 5 })); };
    const b = createLock({ file, pid: 200, alive: () => true, startOf: () => 5, settle: () => { if (++reads === 2) fixed(); } });
    expect(b.take()).toBe(false);
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(readFileSync(file, 'utf8')).pid).toBe(100);
  });
  it('writes the file through a temp file and a link, so another host never sees it empty', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-lock-'));
    const file = join(dir, 'host.lock');
    const a = createLock({ file, pid: 100, alive: () => true, startOf: () => 7 });
    expect(a.take()).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ pid: 100, procStart: expect.any(Number) });
    expect(readdirSync(dir)).toEqual(['host.lock']);
  });
  it('takes over a lock whose pid runs again as another process, told apart by its start time', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-lock-')), 'host.lock');
    writeFileSync(file, JSON.stringify({ pid: 100, procStart: 1_000 }));
    const same = createLock({ file, pid: 200, alive: () => true, startOf: () => 1_500 });
    expect(same.take()).toBe(false);
    const reused = createLock({ file, pid: 200, alive: () => true, startOf: () => 9_000_000 });
    expect(reused.take()).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8')).pid).toBe(200);
  });
});
