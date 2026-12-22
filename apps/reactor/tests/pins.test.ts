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
  // @req FR:reactor/queue/groups.pinned.gone
  it('keeps a pinned PR that left the board as its last known row, marked gone, with no read of GitHub', () => {
    const p = createPins({ file: file() });
    p.set('o/r#1', true);
    p.remember(list([row(1, 'review'), row(2, 'review')]));
    const out = withPins(list([row(2, 'review')]), p);
    expect(out.rows.map((r) => [r.number, r.group])).toEqual([[1, 'pinned'], [2, 'review']]);
    expect(out.rows[0]!.detail).toMatchObject({ pinnedFrom: 'review', pinnedGone: true });
    // A PR with no known row cannot show.
    p.set('o/r#9', true);
    expect(withPins(list([]), p).rows.map((r) => r.number)).toEqual([1]);
  });
  // @req FR:reactor/queue/groups.pinned.gone
  it('keeps the last known row across a restart, and learns a new row at each read', () => {
    const f = file();
    const p = createPins({ file: f });
    p.set('o/r#1', true);
    p.remember(list([row(1, 'review')]));
    p.remember(list([{ ...row(1, 'sweep'), title: 'New' }]));
    const again = createPins({ file: f });
    expect(withPins(list([]), again).rows[0]).toMatchObject({ title: 'New', group: 'pinned', detail: { pinnedFrom: 'sweep', pinnedGone: true } });
  });
});
