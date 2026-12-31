/**
 * The repeat guard: the same failure twice on one PR and action parks the work until the PR changes. State stays in the driver; this holds the rules.
 * @req FR:reactor/sweep-driver/park.repeat
 */
import type { Work } from './executor';
import type { HistoryEntry, Notice } from './types';
import { activityOf } from './handled';
import { prLabel } from '@xerilium/catalyst-queue/settings';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { clip } from './driver-support';

/** One parked or counted failure of a PR and action. */
export interface Repeat { key: string; kind: string; src: 'request' | 'worklist' | 'status'; sig: string; n: number; error: string; fp?: string; at: number; parked: boolean; wip?: boolean; asked?: number }

export interface RepeatDeps {
  d: { values: () => Record<string, string>; board?: () => QueueList | undefined };
  clock: { now(): number };
  repeats: Map<string, Repeat>;
  save: () => void;
  log: (event: string, fields: Record<string, unknown>) => void;
  record: (e: HistoryEntry) => void;
  emit: () => void;
  runNotices: Map<string, Notice>;
  failureNotice: (w: Work, runId: string, error: string | undefined, cause: string | undefined) => void;
  isAuto: (id: string) => boolean;
  /** Asks the doctor about a parked work. @req FR:reactor/sweep-driver/doctor.park */
  investigate: (w: Work, runId: string, error: string | undefined) => void;
}

export function createRepeat({ d, clock, repeats, save, log, record, emit, runNotices, failureNotice, investigate, isAuto }: RepeatDeps) {
  /**
   * The same failure twice on one PR and action parks the work: the signature is the error with its numbers and hashes taken out. The work waits until the PR shows a change, or four hours pass.
   * The owner's own request is never parked.
   * @req FR:reactor/sweep-driver/park.repeat
   */
  const REPEAT_TRIES = 2;
  const REPEAT_WAIT_MS = 4 * 60 * 60_000;
  const sigOf = (error?: string): string => (error ?? '').toLowerCase().replace(/\b[0-9a-f]{7,40}\b/g, '#').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 160);
  const rowFpOf = (key: string): string | undefined => { const r = d.board?.()?.rows.find((x) => `${x.repo}#${x.number}`.toLowerCase() === key.toLowerCase()); return r ? activityOf(r) : undefined; };
  const repeatId = (w: Work) => `${w.key}|${w.kind}`.toLowerCase();
  // A saved comment has its own stop, and a resolve or a rerun its own ladder. A request of the owner parks too, with its cause shown, so it never starts again and again. @req FR:reactor/sweep-driver/park.repeat
  const parkable = (w: Work) => !w.id.startsWith('comment:') && !/^(resolve|rerun|steps):/.test(w.id);
  const srcOf = (w: Work): 'request' | 'worklist' | 'status' => (isAuto(w.id) ? 'worklist' : w.id.startsWith('status:') ? 'status' : 'request');
  function repeatSeen(w: Work, runId: string, status: string, error: string | undefined, why?: string, wip = false): void {
    const id = repeatId(w);
    if (status === 'done') { if (repeats.delete(id)) save(); return; }
    if ((status !== 'failed' && status !== 'timeout') || why === 'shutdown' || !parkable(w) || !error) return;
    const sig = sigOf(error);
    const prev = repeats.get(id);
    // A hold by the WIP label parks at the first hold: the label is someone else's, and a second try would change nothing. @req FR:reactor/sweep-driver/wip.held.park
    const n = wip ? REPEAT_TRIES : prev && prev.sig === sig && !prev.parked ? prev.n + 1 : 1;
    const label = prLabel(w.key, d.values()['queue.names']);
    const fp = rowFpOf(w.key);
    repeats.set(id, { key: w.key, kind: w.kind, src: srcOf(w), sig, n, error: clip(error) ?? error, ...(fp !== undefined ? { fp } : {}), at: clock.now(), parked: n >= REPEAT_TRIES, ...(wip ? { wip: true, asked: w.asked ?? 0 } : {}) });
    if (n < REPEAT_TRIES) return;
    save();
    // A hold by someone else's WIP label is expected, never a failure: a quiet History line, no notice, no doctor. @req FR:reactor/sweep-driver/wip.held.quiet
    if (wip) {
      log('driver.wip', { key: w.key, request: w.id, what: 'waiting because of the WIP label' });
      record({ key: w.key, kind: 'check', action: 'park', what: `${label} is waiting on the WIP label`, outcome: 'done', items: ['Reactor starts the work when the label goes, or when you ask again.'] });
      emit();
      return;
    }
    log('driver.repeat-park', { key: w.key, request: w.id, kind: w.kind, times: n, error: clip(error) });
    record({ key: w.key, kind: 'check', action: 'park', what: `${label}: Retrying later after ${n} failures`, outcome: 'failed', cause: clip(error) ?? error, items: ['Reactor tries again when the PR changes, or in 4 hours.'] });
    if (!w.id.startsWith('status:')) { failureNotice(w, runId, error, clip(error)); investigate(w, runId, error); }
    emit();
  }
  /** True while parked work has no reason to run: the PR shows no change. A change lets it go. */
  function repeatHeld(w: Work): boolean {
    if (!parkable(w)) return false;
    const id = repeatId(w);
    const p = repeats.get(id);
    if (!p?.parked) return false;
    const fp = rowFpOf(w.key);
    // A new request of the owner for the same work ends a hold by the WIP label. @req FR:reactor/sweep-driver/wip.held.park
    const asked = p.wip === true && (w.asked ?? 0) !== (p.asked ?? 0);
    if (asked || (fp !== undefined && p.fp !== undefined && fp !== p.fp) || clock.now() - p.at >= REPEAT_WAIT_MS) {
      repeats.delete(id);
      save();
      runNotices.delete(`doctor:${w.key.toLowerCase()}`);
      record({ key: w.key, kind: 'check', action: 'park', what: `Trying ${prLabel(w.key, d.values()['queue.names'])} again: ${asked ? 'you asked again' : fp !== p.fp ? 'the PR changed' : 'the wait is over'}`, outcome: 'done' });
      return false;
    }
    return true;
  }
  return { parkable, repeatSeen, repeatHeld };
}
