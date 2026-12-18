import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DispatchRequest, PrAction } from '@xerilium/catalyst-queue/schema';
import { migrateAuto } from '../src/host/driver/migrate';

const line = (at: string, key: string, request: string) => JSON.stringify({ at, event: 'driver.auto', key, request, reason: 'Pending sweep' });
const req = (id: string, key: string, status: DispatchRequest['status'], kind: DispatchRequest['kind'] = 'sweep'): DispatchRequest => ({ id, key, kind, repoClass: 'catalyst', status, at: '2026-12-17T10:00:00.000Z' });

function rig(logLines: string[], actions: PrAction[], requests: DispatchRequest[]) {
  const dir = mkdtempSync(join(tmpdir(), 'rx-mig-'));
  const file = join(dir, 'reactor.log');
  writeFileSync(join(dir, 'reactor.log.1'), `${logLines.slice(0, 1).join('\n')}\n`);
  writeFileSync(file, `${logLines.slice(1).join('\n')}\n{"cut`);
  const cleared: string[] = [];
  const cancelled: string[] = [];
  const m = migrateAuto({ files: [file, `${file}.1`, `${file}.2`], actions: { get: () => ({ actions }), clearAction: (k) => cleared.push(k) }, dispatcher: { list: () => requests, cancel: (k, kind) => cancelled.push(`${k} ${kind}`) } });
  return { m, cleared, cancelled };
}

describe('Auto-sweep migration', () => {
  // @req FR:reactor/sweep-driver/auto.migrate
  it('removes the saved actions and queued requests an earlier Auto-sweep queued, from the log and its older files', () => {
    const r = rig(
      [line('2026-12-17T10:00:00.000Z', 'o/r#1', 'a1'), line('2026-12-17T10:00:00.000Z', 'o/r#2', 'a2'), line('2026-12-17T10:00:00.000Z', 'o/r#9', 'a9')],
      [{ key: 'o/r#1', kind: 'sweep', at: '2026-12-17T10:00:01.000Z' }, { key: 'O/R#2', kind: 'review', at: '2026-12-17T10:00:00.500Z' }],
      [req('a9', 'o/r#9', 'queued'), req('a1', 'o/r#1', 'failed')],
    );
    expect(r.cleared).toEqual(['o/r#1', 'O/R#2']);
    expect(r.cancelled).toEqual(['o/r#9 sweep']);
    expect(r.m).toEqual({ actions: 2, requests: 1 });
  });
  // @req FR:reactor/sweep-driver/auto.migrate
  it('keeps the actions and requests of the owner', () => {
    const r = rig(
      [line('2026-12-17T10:00:00.000Z', 'o/r#1', 'a1'), line('2026-12-17T10:00:00.000Z', 'o/r#4', 'a4')],
      // A later click on the same PR, a snooze, and a PR the log never names.
      [{ key: 'o/r#1', kind: 'sweep', at: '2026-12-17T11:00:00.000Z' }, { key: 'o/r#4', kind: 'snooze', at: '2026-12-17T10:00:01.000Z' }, { key: 'o/r#5', kind: 'review', at: '2026-12-17T10:00:01.000Z' }],
      // The owner's open request of the same PR and kind keeps the Auto-sweep one, as a cancel would end both.
      [req('a4', 'o/r#4', 'queued'), req('u4', 'o/r#4', 'queued'), req('u5', 'o/r#5', 'queued', 'review')],
    );
    expect(r.cleared).toEqual([]);
    expect(r.cancelled).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.migrate
  it('does nothing with no log', () => {
    const cleared: string[] = [];
    expect(migrateAuto({ files: [join(tmpdir(), 'no-such-reactor.log')], actions: { get: () => ({ actions: [{ key: 'o/r#1', kind: 'sweep', at: 'x' }] }), clearAction: (k) => cleared.push(k) }, dispatcher: { list: () => [], cancel: () => undefined } })).toEqual({ actions: 0, requests: 0 });
    expect(cleared).toEqual([]);
  });
});
