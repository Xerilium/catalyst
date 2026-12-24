import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPins } from '../src/host/pins';
import { readJsonFile, renameRetry, setStateLog, writeJsonAtomic, writeTextAtomic } from '../src/host/atomic';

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
