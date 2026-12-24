import { atDefaultHome } from './home';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDispatcher, dispatchFile } from '../src/host/dispatch';

const make = () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-disp-'));
  const file = join(dir, 'd.json');
  let n = 0;
  return { dir, file, d: createDispatcher({ file, now: () => new Date('2026-12-16T10:00:00Z'), id: () => `id${++n}` }) };
};

describe('dispatcher', () => {
  // @req FR:reactor/actions/dispatch.record
  // @req FR:reactor/actions/$dispatch-request
  it('records a queued request with its command and starts nothing', () => {
    const { d, file } = make();
    const r = d.dispatch({ key: 'o/r#5', kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 5' });
    expect(r).toEqual({ id: 'id1', key: 'o/r#5', kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 5', status: 'queued', at: '2026-12-16T10:00:00.000Z' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ v: 1, requests: [r] });
    expect(d.list()).toEqual([r]);
  });
  // @req FR:reactor/actions/dispatch.record.once
  it('keeps one open request for a PR and kind', () => {
    const { d } = make();
    const a = d.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'other', command: 'x' });
    expect(d.dispatch({ key: 'O/R#5', kind: 'sweep', repoClass: 'other', command: 'x' })).toEqual({ ...a, asked: 1 });
    d.dispatch({ key: 'o/r#5', kind: 'review', repoClass: 'other', command: 'y' });
    expect(d.list()).toHaveLength(2);
    d.cancel('o/r#5', 'sweep');
    expect(d.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'other', command: 'x' }).id).not.toBe(a.id);
    expect(d.list().filter((r) => r.status === 'cancelled')).toHaveLength(1);
  });
  // @req FR:reactor/actions/dispatch.assist
  it('gives an assist request no command', () => {
    const { d } = make();
    expect(d.dispatch({ key: 'o/r#5', kind: 'assist', repoClass: 'catalyst', command: '/ignored' }).command).toBeUndefined();
  });
  // @req FR:reactor/actions/dispatch.record.atomic
  it('writes atomically, ignores a bad file, and ignores a bad record', () => {
    const { d, file, dir } = make();
    writeFileSync(file, JSON.stringify({ v: 1, requests: [{ id: 1 }, 'x', { id: 'a', key: 'o/r#1', kind: 'review', repoClass: 'other', status: 'queued', at: 't' }] }));
    expect(d.list().map((r) => r.id)).toEqual(['a']);
    d.dispatch({ key: 'o/r#2', kind: 'review', repoClass: 'other' });
    expect(existsSync(join(dir, `d.json.${process.pid}.tmp`))).toBe(false);
    writeFileSync(file, 'nope');
    expect(d.list()).toEqual([]);
  });
  it('reads the file name from the environment', () => {
    expect(dispatchFile({ REACTOR_DISPATCH_FILE: '/x/d.json' })).toBe('/x/d.json');
    expect(atDefaultHome(() => dispatchFile({}))).toMatch(/\.xe[\\/]reactor[\\/]dispatches\.json$/);
  });
});
