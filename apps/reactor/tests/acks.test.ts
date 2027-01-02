import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { createAcks, withAcks } from '../src/host/acks';

const dir = mkdtempSync(join(tmpdir(), 'reactor-acks-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const row = (n: number, detail?: Partial<NonNullable<QueueRow['detail']>>): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: 't', action: 'sweep', reason: '', minutes: 0, collection: '', ...(detail ? { detail: { subject: 't', ...detail } } : {}) });
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '', user: 'u', rows, stalled: 0, hidden: 0 });

const at = () => new Date('2026-12-20T10:30:00Z');

describe('acks on the PR list', () => {
  // @req FR:reactor/sweep-driver/ack.row
  it('puts the ack of a handled comment or action on the row of any PR, and keeps it across a restart until it is cleared', () => {
    const file = join(dir, 'a.json');
    createAcks({ file, now: () => new Date('2026-12-20T10:00:00Z') }).set('O/R#1', 'Your comment was handled.');
    const again = createAcks({ file });
    const out = withAcks(list([row(1), row(2)]), again, at);
    expect(out.rows[0]!.detail?.ack).toEqual({ at: '2026-12-20T10:00:00.000Z', text: 'Your comment was handled.' });
    expect(out.rows[1]!.detail?.ack).toBeUndefined();
    again.clear('o/r#1');
    expect(withAcks(list([row(1)]), createAcks({ file }), at).rows[0]!.detail?.ack).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/ack.row
  it('drops the ack for good when a new action or comment is pending on the PR, and keeps a newer ack the row has', () => {
    const a = createAcks({ now: () => new Date('2026-12-20T10:00:00Z') });
    a.set('o/r#1', 'Your comment was handled.');
    expect(withAcks(list([row(1, { pending: { kind: 'comment', at: 'x' } })]), a, at).rows[0]!.detail?.ack).toBeUndefined();
    expect(a.get('o/r#1')).toBeUndefined();
    a.set('o/r#2', 'old');
    const newer = { at: '2026-12-20T11:00:00.000Z', text: 'Your fix is in' };
    expect(withAcks(list([row(2, { ack: newer })]), a, at).rows[0]!.detail?.ack).toEqual(newer);
  });
  // @req FR:reactor/sweep-driver/ack.row
  it('drops an ack an hour after it was set, so a finished action never stays', () => {
    const a = createAcks({ now: () => new Date('2026-12-20T10:00:00Z') });
    a.set('o/r#1', 'Your comment was handled.');
    expect(withAcks(list([row(1)]), a, () => new Date('2026-12-20T10:59:00Z')).rows[0]!.detail?.ack).toBeDefined();
    expect(withAcks(list([row(1)]), a, () => new Date('2026-12-20T11:01:00Z')).rows[0]!.detail?.ack).toBeUndefined();
    expect(a.get('o/r#1')).toBeUndefined();
  });
});
