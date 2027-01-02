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

describe('the trail of a request', () => {
  // @req FR:reactor/sweep-driver/request.trail
  it('records each state of a request with its time and reason, and keeps it after the request ends', () => {
    const { d } = make();
    const r = d.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst' });
    expect(d.claim(r.id)).toBe(true);
    d.note(r.id, 'started');
    d.note(r.id, 'held', 'Sessions at the limit of 3.');
    d.note(r.id, 'held', 'Sessions at the limit of 3.');
    d.finish(r.id, 'failed', 'The AI sign-in expired.');
    expect(d.trail(r.id).map((t) => [t.state, t.reason])).toEqual([
      ['requested', undefined], ['claimed', undefined], ['started', undefined], ['held', 'Sessions at the limit of 3.'], ['failed', 'The AI sign-in expired.'],
    ]);
    expect(d.trail(r.id)[0]!.at).toBe('2026-12-16T10:00:00.000Z');
  });
  // @req FR:reactor/sweep-driver/request.trail
  it('records a request that the owner took back as dropped, and one asked again as requested again', () => {
    const { d } = make();
    const r = d.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst' });
    d.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst' });
    d.cancel('o/r#5', 'sweep');
    expect(d.trail(r.id).map((t) => t.state)).toEqual(['requested', 'requested', 'dropped']);
    expect(d.trail('nope')).toEqual([]);
  });
});

describe('who ended a request', () => {
  // @req FR:reactor/sweep-driver/request.trail.by
  it('records the cause and who ended it on the trail, and leaves both out when nobody recorded them', () => {
    const { d } = make();
    const a = d.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'catalyst' });
    d.cancel('o/r#1', 'sweep', { reason: 'The owner cleared it.', by: 'owner' });
    expect(d.trail(a.id).at(-1)).toMatchObject({ state: 'dropped', reason: 'The owner cleared it.', by: 'owner' });
    const b = d.dispatch({ key: 'o/r#2', kind: 'review', repoClass: 'catalyst' });
    d.claim(b.id);
    d.finish(b.id, 'cancelled', 'The run went past its time limit.', 'limiter');
    expect(d.trail(b.id).at(-1)).toMatchObject({ state: 'cancelled', by: 'limiter' });
    const c = d.dispatch({ key: 'o/r#3', kind: 'sweep', repoClass: 'catalyst' });
    d.cancel('o/r#3', 'sweep');
    expect(d.trail(c.id).at(-1)).toEqual({ at: expect.any(String), state: 'dropped' });
  });
});

describe('a Loop request', () => {
  // @req FR:reactor/actions/loop.autopilot.once
  it('keeps the chain across a restart, and marks it spent once', () => {
    const { d, file } = make();
    const r = d.dispatch({ key: 'o/r#5', kind: 'loop', origin: 'owner', repoClass: 'catalyst', command: '/catalyst:pr-loop 5', then: 'autopilot' });
    expect(r).toMatchObject({ kind: 'loop', then: 'autopilot' });
    const again = createDispatcher({ file, now: () => new Date('2026-12-16T10:00:00Z') });
    expect(again.list()[0]).toMatchObject({ then: 'autopilot' });
    expect(again.markChained(r.id)).toBe(true);
    expect(again.markChained(r.id)).toBe(false);
    expect(createDispatcher({ file }).list()[0]).toMatchObject({ chained: true });
  });
  // @req FR:reactor/actions/loop.cost.owner
  it('refuses a loop that Auto-sweep, a brief, or a follow-up asks for', () => {
    const { d } = make();
    for (const origin of ['auto-sweep', 'brief', 'follow-up'] as const) expect(() => d.dispatch({ key: 'o/r#5', kind: 'loop', origin, repoClass: 'catalyst' })).toThrow(/Only you start a Loop/);
    expect(d.list()).toEqual([]);
  });
});
