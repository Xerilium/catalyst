import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { createPins, withPins } from '../src/host/pins';

const row = (n: number, group: string): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'C', group, detail: { subject: `T${n}` } }) as never;
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 });
const file = () => join(mkdtempSync(join(tmpdir(), 'reactor-pins-')), 'pins.json');

describe('pins', () => {
  // @req FR:reactor/actions/pin.keep
  it('keeps the pins across a restart, newest first, and drops one on unpin', () => {
    const f = file();
    let t = 1_000;
    const p = createPins({ file: f, now: () => new Date(t++) });
    p.set('o/r#2', true);
    p.set('o/r#1', true);
    expect(createPins({ file: f }).list().map((x) => x.key)).toEqual(['o/r#1', 'o/r#2']);
    p.set('o/r#1', false);
    expect(createPins({ file: f }).list().map((x) => x.key)).toEqual(['o/r#2']);
    expect(createPins({ file: join(tmpdir(), 'no-such-dir-reactor', 'pins.json') }).list()).toEqual([]);
  });
  // @req FR:reactor/queue/groups.pinned
  it('puts a pinned PR only in Pinned, first, with its real group in detail.pinnedFrom, and leaves the other rows as they were', () => {
    const p = createPins({ file: file(), now: () => new Date(5_000) });
    p.set('o/r#2', true);
    const l = list([row(1, 'review'), row(2, 'pending'), row(3, 'sweep')]);
    const out = withPins(l, p);
    expect(out.rows.map((r) => [r.number, r.group])).toEqual([[2, 'pinned'], [1, 'review'], [3, 'sweep']]);
    expect(out.rows[0]!.detail).toMatchObject({ pinned: true, pinnedFrom: 'pending', pinnedAt: '1970-01-01T00:00:05.000Z' });
    expect(out.rows[1]).toBe(l.rows[0]);
    expect(withPins(l, createPins({ file: file() }))).toBe(l);
  });
  // @req FR:reactor/queue/groups.pinned.always
  it('marks a pinned PR in a live snooze as snoozed, keeps the reason the build set, and never counts a pinned row as Needs me', () => {
    const p = createPins({ file: file(), now: () => new Date(5_000) });
    p.set('o/r#1', true);
    p.set('o/r#2', true);
    p.set('o/r#3', true);
    const a = { ...row(1, 'snoozed'), detail: { needsMe: true } as never };
    const b = { ...row(2, 'fit'), detail: { pinnedHidden: 'excluded' } as never };
    const c = { ...row(3, 'review'), detail: { needsMe: true } as never };
    const out = withPins(list([a, b, c]), p).rows;
    expect(out.find((r) => r.number === 1)!.detail).toMatchObject({ pinnedHidden: 'snoozed' });
    expect(out.find((r) => r.number === 2)!.detail).toMatchObject({ pinnedHidden: 'excluded' });
    expect(out.map((r) => r.detail?.needsMe)).toEqual([undefined, undefined, undefined]);
    expect(out.find((r) => r.number === 3)!.detail).not.toHaveProperty('pinnedHidden');
  });
  // @req FR:reactor/queue/groups.pinned.gone
  it('unpins a PR that the pinned read answers as merged or closed, and answers the keys it unpinned', () => {
    const f = file();
    const p = createPins({ file: f, now: () => new Date('2026-12-17T09:00:00Z') });
    p.set('o/r#1', true);
    p.set('o/r#2', true);
    p.set('o/r#3', true);
    p.set('o/r#4', true);
    const read = { ...list([row(2, 'review')]), pinStates: { 'o/r#1': 'merged', 'O/R#2': 'open', 'o/r#3': 'closed' } as const };
    expect(p.prune(read)).toEqual(['o/r#1', 'o/r#3']);
    expect(createPins({ file: f }).list().map((x) => x.key).sort()).toEqual(['o/r#2', 'o/r#4']);
    expect(withPins(read, p).rows.map((r) => [r.number, r.group])).toEqual([[2, 'pinned']]);
  });
  // @req FR:reactor/queue/groups.pinned.gone
  it('keeps the pin of a PR that is absent from the list, hidden, open, or without an answer, and never unpins on an older list or an old row shape', () => {
    const p = createPins({ file: file(), now: () => new Date('2026-12-17T09:00:00Z') });
    p.set('o/r#1', true);
    const gone = { ...list([]), repos: [{ repo: 'o/r', collection: 'C' }], hidden: 1, hiddenPrs: [{ url: 'https://github.com/o/r/pull/1', why: 'excluded' as never }] };
    expect(p.prune(gone)).toEqual([]);
    expect(p.prune({ ...gone, pinStates: { 'o/r#1': 'open' } })).toEqual([]);
    expect(p.prune({ ...gone, pinStates: {} })).toEqual([]);
    expect(p.prune({ ...gone, pinStates: { 'o/r#1': 'merged' }, at: '2026-12-17T08:00:00Z' })).toEqual([]);
    expect(p.prune({ ...gone, pinStates: { 'o/r#1': 'merged' }, stale: true })).toEqual([]);
    expect(p.list().map((x) => x.key)).toEqual(['o/r#1']);
    expect(p.prune({ ...gone, pinStates: { 'o/r#1': 'closed' } })).toEqual(['o/r#1']);
  });
});
