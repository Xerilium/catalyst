import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPins } from '../src/host/pins';
import { readJsonFile, renameRetry, setStateLog, watchWrites, writeJsonAtomic, writeTextAtomic } from '../src/host/atomic';

const dir = () => mkdtempSync(join(tmpdir(), 'reactor-atomic-'));

// @req FR:reactor/queue-feed/fresh.userdir.atomic
describe('the atomic state file', () => {
  it('writes through a file beside the target and leaves no part of it behind, in a folder it makes', () => {
    const d = dir();
    const f = join(d, 'a', 'b.json');
    writeJsonAtomic(f, { n: 1 });
    writeJsonAtomic(f, { n: 2 });
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ n: 2 });
    expect(readdirSync(join(d, 'a'))).toEqual(['b.json']);
    writeTextAtomic(join(d, 't.txt'), 'x');
    expect(readFileSync(join(d, 't.txt'), 'utf8')).toBe('x');
  });
  it('removes its temp file and throws when the rename fails, and tries again on a held file', () => {
    const calls: string[] = [];
    let n = 0;
    renameRetry('a', 'b', () => { if (n++ < 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); calls.push('ok'); }, () => undefined);
    expect(calls).toEqual(['ok']);
    expect(() => renameRetry('a', 'b', () => { throw Object.assign(new Error('no'), { code: 'ENOENT' }); }, () => undefined)).toThrow('no');
  });
  it('answers undefined for a missing file, and for a corrupt one keeps a copy and logs it once, so the state is never silently reset', () => {
    const d = dir();
    const logs: [string, Record<string, unknown>][] = [];
    setStateLog((e, f) => logs.push([e, f]));
    expect(readJsonFile(join(d, 'none.json'))).toBeUndefined();
    expect(logs).toEqual([]);
    const f = join(d, 'state.json');
    writeFileSync(f, '{"a": tr');
    expect(readJsonFile(f, () => 123)).toBeUndefined();
    expect(readJsonFile(f, () => 124)).toBeUndefined();
    expect(readFileSync(`${f}.corrupt-123`, 'utf8')).toBe('{"a": tr');
    expect(existsSync(`${f}.corrupt-124`)).toBe(true);
    expect(logs.filter(([e]) => e === 'state.corrupt')).toHaveLength(1);
    expect(logs[0]![1]).toMatchObject({ file: f, kept: `${f}.corrupt-123` });
    writeFileSync(f, '{"a":1}');
    expect(readJsonFile(f)).toEqual({ a: 1 });
    setStateLog(() => undefined);
  });
  it('keeps a corrupt state file of a store as a copy, and the store starts empty and writes a good file', () => {
    const d = dir();
    const f = join(d, 'pins.json');
    writeFileSync(f, '{"pins": [');
    const logs: string[] = [];
    setStateLog((e) => logs.push(e));
    const pins = createPins({ file: f });
    expect(pins.list()).toEqual([]);
    expect(readdirSync(d).some((n) => n.startsWith('pins.json.corrupt-'))).toBe(true);
    expect(logs).toContain('state.corrupt');
    setStateLog(() => undefined);
  });
});

describe('a write on a disk that fills up', () => {
  // @req FR:reactor/queue-feed/fresh.userdir.atomic.full
  it('keeps the old file and leaves no part file when the disk fills in the middle of a write', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-full-'));
    const file = join(dir, 'state.json');
    writeTextAtomic(file, '{"old":true}');
    let calls = 0;
    const write = (_fd: number, buf: Buffer): number => { if (calls++ === 0) return Math.floor(buf.length / 2); throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
    expect(() => writeTextAtomic(file, `{"new":"${'x'.repeat(100)}"}`, { write })).toThrow(/ENOSPC/);
    expect(readFileSync(file, 'utf8')).toBe('{"old":true}');
    expect(readdirSync(dir)).toEqual(['state.json']);
  });
  // @req FR:reactor/queue-feed/fresh.userdir.atomic.full
  it('writes all of the text when the disk takes it in short pieces, and never renames a short file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-short-'));
    const file = join(dir, 'state.json');
    const text = JSON.stringify({ a: 'y'.repeat(500) });
    writeTextAtomic(file, text, { write: (fd, buf) => writeSync(fd, buf, 0, Math.min(buf.length, 64)) });
    expect(readFileSync(file, 'utf8')).toBe(text);
    // A write that makes no progress is a failure, not a loop.
    expect(() => writeTextAtomic(file, text, { write: () => 0 })).toThrow(/disk is full/i);
    expect(readFileSync(file, 'utf8')).toBe(text);
  });
});

describe('the watch of writes', () => {
  // @req FR:reactor/queue-feed/fresh.userdir.atomic.watch
  it('tells the watcher about a failed write with its code, and once about the first good write after it', () => {
    const d = dir();
    writeTextAtomic(join(d, 'warm.json'), '{}');
    const seen: string[] = [];
    const off = watchWrites((e) => seen.push(e.ok ? 'ok' : `fail ${e.code}`));
    writeTextAtomic(join(d, 'a.json'), '{}');
    expect(seen).toEqual([]);
    expect(() => writeTextAtomic(join(d, 'a.json'), '{}', { write: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); } })).toThrow();
    expect(() => writeTextAtomic(join(d, 'a.json'), '{}', { write: () => 0 })).toThrow();
    writeTextAtomic(join(d, 'a.json'), '{"b":1}');
    writeTextAtomic(join(d, 'a.json'), '{"b":2}');
    expect(seen).toEqual(['fail EACCES', 'fail ENOSPC', 'ok']);
    off();
  });
});
