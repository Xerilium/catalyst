import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DispatchRequest, PrAction } from '@xerilium/catalyst-queue/schema';
import { migrateAuto } from '../src/host/driver/migrate';

const T = '2026-12-17T10:00:00.000Z';
const line = (key: string, request: string, at = T) => JSON.stringify({ at, event: 'driver.auto', key, request, reason: 'Pending sweep' });
const req = (id: string, key: string, status: DispatchRequest['status'], kind: DispatchRequest['kind'] = 'sweep'): DispatchRequest => ({ id, key, kind, repoClass: 'catalyst', status, at: T });
const act = (key: string, kind: PrAction['kind'], at = '2026-12-17T10:00:00.002Z', extra: Partial<PrAction> = {}): PrAction => ({ key, kind, at, ...extra });

function rig(logLines: string[], actions: PrAction[], requests: DispatchRequest[]) {
  const dir = mkdtempSync(join(tmpdir(), 'rx-mig-'));
  const file = join(dir, 'reactor.log');
  writeFileSync(join(dir, 'reactor.log.1'), `${logLines.slice(0, 1).join('\n')}\n`);
  writeFileSync(file, `${logLines.slice(1).join('\n')}\n{"cut`);
  const steps: string[] = [];
  const m = migrateAuto({
    files: [file, `${file}.1`, `${file}.2`],
    actions: { get: () => ({ actions }), clearAction: (k) => steps.push(`clear ${k}`) },
    dispatcher: { list: () => requests, cancel: (k, kind) => steps.push(`cancel ${k} ${kind}`) },
    backup: () => steps.push('backup'),
  });
  return { m, steps };
}

describe('Auto-sweep migration', () => {
  /**
   * @req FR:reactor/sweep-driver/auto.migrate
   * @req FR:reactor/sweep-driver/auto.migrate.match
   * @req FR:reactor/sweep-driver/auto.migrate.backup
   */
  it('removes only the Auto-sweep entries from a mix with the owner\'s, after a backup, and counts both', () => {
    const r = rig(
      [line('o/r#1', 'a1'), line('o/r#2', 'a2'), line('o/r#9', 'a9'), line('o/r#4', 'a4'), line('o/r#6', 'a6'), line('o/r#7', 'a7')],
      [
        act('o/r#1', 'sweep'), act('O/R#2', 'review'),
        // The owner's: a snooze, a later click on a logged PR, a PR the log never names, a kind the request does not have, and one with the owner's open request.
        act('o/r#3', 'snooze', T, { until: '2026-12-21T00:00:00Z' }), act('o/r#4', 'sweep', '2026-12-17T11:00:00.000Z'), act('o/r#5', 'review'), act('o/r#6', 'review'), act('o/r#7', 'sweep'),
      ],
      [req('a1', 'o/r#1', 'failed'), req('a2', 'o/r#2', 'failed', 'review'), req('a9', 'o/r#9', 'queued'), req('a4', 'o/r#4', 'done'), req('a6', 'o/r#6', 'failed'), req('a7', 'o/r#7', 'queued'), req('u7', 'o/r#7', 'queued')],
    );
    expect(r.steps).toEqual(['backup', 'clear o/r#1', 'clear O/R#2', 'cancel o/r#9 sweep']);
    expect(r.m).toEqual({ actions: 2, requests: 1, kept: 5 });
  });
  // @req FR:reactor/sweep-driver/auto.migrate.match
  it('keeps an action the log names but no request file entry backs', () => {
    const r = rig([line('o/r#1', 'a1')], [act('o/r#1', 'sweep')], []);
    expect(r.steps).toEqual([]);
    expect(r.m).toEqual({ actions: 0, requests: 0, kept: 1 });
  });
  // @req FR:reactor/sweep-driver/auto.migrate.backup
  it('does nothing, and makes no backup, with no log', () => {
    const steps: string[] = [];
    expect(migrateAuto({ files: [join(tmpdir(), 'no-such-reactor.log')], actions: { get: () => ({ actions: [act('o/r#1', 'sweep')] }), clearAction: (k) => steps.push(k) }, dispatcher: { list: () => [], cancel: () => undefined }, backup: () => steps.push('backup') })).toEqual({ actions: 0, requests: 0, kept: 1 });
    expect(steps).toEqual([]);
  });
});
