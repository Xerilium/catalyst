import { readJsonFile } from '../atomic';
/**
 * Auto-sweep: the background sweeps, a full accounting that uses no AI until a programmatic check shows an action is required.
 * The board read is the cheap check of each repo. A PR that changed gets `catalyst pr {n}` first, and only a PR that the board still shows as needing an action after that check gets an AI session.
 * The driver starts each item with no request.
 */
import { readFileSync } from 'node:fs';
import type { DispatchRequest, GroupId, QueueList } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from '../actions';
import { activityOf, changedSince, needOf, ownerBlocked, labelOnly, mergeReady, WAIT_WHY, type HandledMark } from './handled';
import { isAutopilotRow, ownerFeedback, placeOf, type Placed } from '@xerilium/catalyst-queue/need';
import { trim } from './memory';
import type { Work } from './executor';
import type { Parked } from './types';
import { AUTO_MIN_DEFAULT } from '@xerilium/catalyst-queue/settings';
import { CHECK_FRESH_MS, COOLDOWN_MS } from '../limits';
/** Why the worklist passes over a PR whose last item failed. */
export const PARKED_WHY = 'waiting for the PR to change';

export { CHECK_FRESH_MS, COOLDOWN_MS };

/**
 * The action of each group that needs one; no other group gets an action.
 * @req FR:reactor/sweep-driver/auto.map
 */
export const AUTO_ACTION: Partial<Record<GroupId, 'review' | 'sweep'>> = { unreviewed: 'review', 'autopilot-approved': 'sweep', 'autopilot-attention': 'sweep', autopilot: 'sweep', 'autopilot-draft': 'sweep' };
/** The owner PR that the board queues because it is broken and its repo has no Autopilot. @req FR:reactor/queue/groups.autopilot.off */
const brokenWithoutAutopilot = (r: QueueList['rows'][number]): boolean => r.group === 'pending' && !!r.detail?.mine && !!r.detail.blockers && r.detail.why === "Autopilot isn't available in this repo.";
/** The action of a row: its group names it, and an author reply in Pending changes gets a review. @req FR:reactor/sweep-driver/auto.replied */
const kindOf = (r: QueueList['rows'][number]): 'review' | 'sweep' | undefined => (isAutopilotRow(r) || brokenWithoutAutopilot(r) ? 'sweep' : r.group ? AUTO_ACTION[r.group] ?? (r.group === 'changes' && r.detail?.authorReplied ? 'review' : undefined) : undefined);
/** The groups whose PR gets a mark at first sight, so a sweep waits for a change. @req FR:reactor/sweep-driver/auto.changed.first */
const ON_CHANGE: ReadonlySet<GroupId> = new Set<GroupId>(['autopilot-approved', 'autopilot-attention', 'autopilot', 'autopilot-draft']);

/** Why a PR with a draft review gets no action. @req FR:reactor/sweep-driver/auto.draft */
export const NOOP_WHY = 'the last run changed nothing';
export const DRAFT_WHY = 'You have a draft review';

/** The interval of the looks: `queue.agent.autoMin`, 1 to 120 minutes, default 20. @req FR:reactor/sweep-driver/auto.tick */
export function autoMs(values: Record<string, string>): number {
  const v = values['queue.agent.autoMin']?.trim();
  const n = Number(v);
  return (v && Number.isInteger(n) && n >= 1 && n <= 120 ? n : AUTO_MIN_DEFAULT) * 60_000;
}

export interface SchedulerDeps {
  /** The PR a PR waits on, named (`PR 57`), or undefined. @req FR:reactor/sweep-driver/depends */
  waitsOn?: (key: string) => string | undefined;
  /** True when a status update of the PR cannot succeed until the PR changes. @req FR:reactor/sweep-driver/status.permanent */
  checkBlocked?: (key: string) => boolean;
  values: () => Record<string, string>;
  /** True while the owner or the breaker paused Auto-sweep. */
  paused: () => boolean;
  /** The last board read, with no new read. */
  board: () => QueueList | undefined;
  /** True while the PR has an open request or a live run. */
  busy: (key: string) => boolean;
  /** The class and the command of the action, as a click finds them. @req FR:reactor/sweep-driver/auto.map */
  plan: (key: string, kind: AutoKind) => Promise<{ repoClass: DispatchRequest['repoClass']; command?: string }>;
  /** The end of the last finished run of the PR, ISO 8601, or undefined. @req FR:reactor/sweep-driver/auto.handled.fallback */
  lastRun?: (key: string) => string | undefined;
  /** Where the marks persist; none keeps them in memory. @req FR:reactor/sweep-driver/auto.handled.keep */
  file?: string;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
  /** Tells the host each time a sweep starts and ends, for the History. @req FR:reactor/sweep-driver/sweep.state.history */
  onSweep?: (e: { phase: 'start'; at: string } | { phase: 'finish'; result: SweepResult }) => void;
}

export type AutoKind = 'review' | 'sweep';

/** The sweep now: PRs looked at of all, PRs it found changed, and checks done. @req FR:reactor/sweep-driver/sweep.state */
export interface SweepProgress { running: boolean; checked: number; total: number; changed: number; checksDone: number }
/** The result of the last sweep. @req FR:reactor/sweep-driver/sweep.state.last */
export interface SweepResult { at: string; startedAt: string; changed: number; queued: number; checksDone: number; errors: number }

export interface Scheduler {
  /** True when the interval passed since the last look. */
  due(): boolean;
  /** One look: answers the PRs it added to the worklist, as a check or as an AI session. */
  tick(): Promise<string[]>;
  /** Adds what the last board read shows to the worklist, now, with Auto-sweep on or off. @req FR:reactor/sweep-driver/auto.drain.fill */
  fill(report?: boolean): Promise<string[]>;
  /** When the next look is due, in ms since the epoch. @req FR:reactor/sweep-driver/flyout.idle */
  nextAt?(): number;
  /** A look now, whatever the interval says. @req FR:reactor/sweep-driver/sweep.now */
  runNow?(): Promise<string[]>;
  /** The sweep now, and the result of the last one. @req FR:reactor/sweep-driver/sweep.state */
  sweep?(): { progress: SweepProgress; last?: SweepResult };
  /** The worklist, as work with the id `auto:{key}`, oldest first; an item of kind `update-status` is the programmatic check. @req FR:reactor/sweep-driver/auto.worklist */
  pending(): Work[];
  /** An item started: the cooldown of the PR begins. */
  started(key: string): void;
  /** An item ended for good: done, stopped, or parked. A parked item waits for the PR to change or its park time. */
  ended(key: string, status: 'done' | 'cancelled' | 'gaveup', error?: string): void;
  /** The parked PRs. @req FR:reactor/sweep-driver/park */
  parked?(): Parked[];
  /** Why a board row has no item in the worklist, in plain words; none for a row the sweep does not act on. @req FR:reactor/sweep-driver/snapshot.why */
  explain?(row: QueueList['rows'][number]): string | undefined;
  /** Where an open Autopilot PR belongs: work, a named gate, the owner, or its merge; never idle. @req FR:reactor/queue/groups.sweep */
  place?(row: QueueList['rows'][number]): (Placed & { why?: string }) | undefined;
  /** A run of the PR ended done: its mark starts now. @req FR:reactor/sweep-driver/auto.handled.any */
  handled?(key: string): void;
  /** A new board read: sets the baseline of each mark that has none. @req FR:reactor/sweep-driver/auto.handled.baseline */
  observe?(): void;
  /** Forgets the parked, handled, and idle marks and the checks of the worklist; it keeps every request and run. @req FR:reactor/sweep-driver/queue.rebuild */
  reset?(key?: string, o?: { keepHandled?: boolean; keepParked?: boolean }): void;
}

/** The id of the worklist item of a PR. */
export const autoId = (key: string) => `auto:${key}`;

/** The last start, and of a parked item: the board time, when it parked, how often in a row, and why. */
interface Mark { at?: number; parked?: string; parkedAt?: number; level?: number; error?: string }
/** The most PRs whose handled mark persists. @req FR:reactor/sweep-driver/auto.handled.keep */
const MAX_HANDLED = 2000;

/** The waits of a parked item: 1 hour, then 4 hours, then once a day. @req FR:reactor/sweep-driver/park */
export const PARK_MS = [60 * 60_000, 4 * 60 * 60_000, 24 * 60 * 60_000];
const parkWait = (level = 0) => PARK_MS[Math.min(level, PARK_MS.length - 1)]!;

/**
 * @req FR:reactor/sweep-driver/auto.tick
 * @req FR:reactor/sweep-driver/auto.worklist
 * @req FR:reactor/sweep-driver/auto.map
 * @req FR:reactor/sweep-driver/auto.handled
 * @req FR:reactor/sweep-driver/auto.handled.keep
 * @req FR:reactor/sweep-driver/auto.handled.fallback
 * @req FR:reactor/sweep-driver/auto.changed.first
 * @req FR:reactor/sweep-driver/auto.dedupe
 * @req FR:reactor/sweep-driver/auto.cooldown
 * @req FR:reactor/sweep-driver/auto.retries
 * @req FR:reactor/sweep-driver/auto.audit
 * @req FR:reactor/sweep-driver/queue.pause
 */
export function createScheduler(d: SchedulerDeps): Scheduler {
  const marks = new Map<string, Mark>();
  const items = new Map<string, Work>();
  const lc = (k: string) => k.toLowerCase();
  // The run that last handled each PR, kept across restarts. @req FR:reactor/sweep-driver/auto.handled.keep
  const handled = new Map<string, HandledMark>();
  if (d.file) { try { const x = readJsonFile(d.file) as { handled?: Record<string, HandledMark> }; for (const [k, m] of Object.entries(x.handled ?? {})) if (typeof m?.end === 'number') handled.set(k, m); } catch { /* none yet */ } }
  let dirty = false;
  const keep = () => { if (!dirty || !d.file) return; dirty = false; trim(handled, MAX_HANDLED); try { writeAtomic(d.file, { v: 1, handled: Object.fromEntries(handled) }); } catch (e) { d.log('driver.failure', { error: e instanceof Error ? e.message : String(e) }); } };
  /** What each PR showed when the sweep last looked at it, so the end of a run can tell whether the run changed anything. @req FR:reactor/sweep-driver/auto.noop */
  const seen = new Map<string, string>();
  const mark = (k: string, m: HandledMark) => { handled.delete(k); handled.set(k, m); dirty = true; };
  /** True when the PR has something new for a run. @req FR:reactor/sweep-driver/auto.handled */
  const fresh = (key: string, r: QueueList['rows'][number], group: GroupId, boardAt: number): boolean => {
    const k = lc(key);
    const m = handled.get(k);
    if (m) { const c = changedSince(m, r, boardAt); if (c.mark) mark(k, c.mark); return needOf(m, r, c.changed).run; }
    // A run the registry knows, from before the marks: only an update after its end counts. @req FR:reactor/sweep-driver/auto.handled.fallback
    const ran = d.lastRun?.(key);
    // A PR with a blocker only its owner side can clear always has work, whatever the registry says: the explanation says the same. @req FR:reactor/sweep-driver/auto.idle.never
    if (ran) return Date.parse(r.detail?.updatedAt ?? '') > Date.parse(ran) || ownerBlocked(r);
    // A Needs Autopilot PR gets its mark at first sight, and waits for a change. @req FR:reactor/sweep-driver/auto.changed.first
    // Owner feedback (open threads or a change request) is work at first sight, draft or not. @req FR:reactor/sweep-driver/auto.feedback
    if (ownerFeedback(r)) return true;
    if (ON_CHANGE.has(group)) { const upd = r.detail?.updatedAt; mark(k, { end: d.now(), fp: activityOf(r) ?? '', ...(upd ? { upd } : {}) }); return false; }
    return true;
  };
  // The PRs whose programmatic check ended, with the time it ended. A check is no AI session. @req FR:reactor/sweep-driver/auto.sweep
  const checked = new Map<string, number>();
  /** The state of a PR when its status check last ended well, read on the next board: a PR with the same state needs no second check. @req FR:reactor/sweep-driver/auto.check.skip */
  const checkedFp = new Map<string, { fp: string; at: number }>();
  let last: number | undefined;
  let progress: SweepProgress = { running: false, checked: 0, total: 0, changed: 0, checksDone: 0 };
  let lastResult: SweepResult | undefined;
  let sweepErrors = 0;
  let lastSkips = '';
  const updatedOf = (key: string) => d.board()?.rows.find((r) => lc(`${r.repo}#${r.number}`) === lc(key))?.detail?.updatedAt;
  return {
    sweep: () => ({ progress: { ...progress }, ...(lastResult ? { last: { ...lastResult } } : {}) }),
    nextAt: () => (last === undefined ? d.now() : last + autoMs(d.values())),
    /** A look now, whatever the interval says. @req FR:reactor/sweep-driver/sweep.now */
    async runNow() { last = undefined; return this.tick(); },
    due: () => last === undefined || d.now() - last >= autoMs(d.values()),
    async tick() { last = d.now(); return this.fill(true); },
    /**
     * Adds the PRs of the last board read that need an action to the worklist, with no wait for the interval and with Auto-sweep on or off.
     * Only a timed look (`report`) writes a sweep to the History. A pause of the queue holds only the starts.
     * @req FR:reactor/sweep-driver/auto.drain.fill
     */
    async fill(report = false) {
      if (progress.running) return [];
      const rows = d.board()?.rows ?? [];
      const startedAt = new Date(d.now()).toISOString();
      sweepErrors = 0;
      progress = { running: true, checked: 0, total: rows.length, changed: 0, checksDone: 0 };
      if (report) d.onSweep?.({ phase: 'start', at: startedAt });
      const out: string[] = [];
      try {
      const want = new Map<string, { kind: AutoKind; group: GroupId; updatedAt?: string }>();
      for (const r of rows) {
        // The group names the action; a PR in a session gets none. @req FR:reactor/sweep-driver/auto.map
        const kind = kindOf(r);
        if (kind && !r.detail?.agent) want.set(lc(`${r.repo}#${r.number}`), { kind, group: r.group!, ...(r.detail?.updatedAt ? { updatedAt: r.detail.updatedAt } : {}) });
      }
      // A PR off the board drops its marks. @req FR:reactor/sweep-driver/memory.caps @req FR:reactor/sweep-driver/auto.handled.keep
      if (rows.length) { const on = new Set(rows.map((r) => lc(`${r.repo}#${r.number}`))); for (const k of checkedFp.keys()) if (!on.has(k)) checkedFp.delete(k); for (const k of marks.keys()) if (!on.has(k)) marks.delete(k); for (const k of handled.keys()) if (!on.has(k)) { handled.delete(k); dirty = true; } }
      const boardAt = Date.parse(d.board()?.at ?? '') || d.now();
      // An item whose PR no longer needs its action leaves the worklist.
      const drafted = new Set(rows.filter((r) => r.detail?.draftReview).map((r) => lc(`${r.repo}#${r.number}`)));
      for (const [k, w] of items) if (drafted.has(lc(w.key)) || (w.kind === 'update-status' ? !want.has(lc(w.key)) : want.get(lc(w.key))?.kind !== w.kind)) items.delete(k);
      for (const k of checked.keys()) if (!want.has(k)) checked.delete(k);
      // The PRs a group wants an action on that this fill did not queue, with the reason. @req FR:reactor/sweep-driver/auto.skipped
      const skipped: { key: string; reason: string }[] = [];
      let noChange = 0;
      const mins = (ms: number) => `${Math.max(1, Math.ceil(ms / 60_000))} min`;
      for (const r of rows) {
        progress.checked++;
        const key = `${r.repo}#${r.number}`;
        const w = want.get(lc(key));
        if (!w || items.has(lc(key)) || d.busy(key)) continue;
        // A PR with no change since the run that handled it has nothing new, in every group. @req FR:reactor/sweep-driver/auto.handled
        // A PR with a draft review of the owner gets no action: a run could change the comments of the draft. @req FR:reactor/sweep-driver/auto.draft
        if (r.detail?.draftReview) { skipped.push({ key, reason: DRAFT_WHY }); continue; }
        // A PR that waits on another PR gets no sweep until the blocker merges or closes. @req FR:reactor/sweep-driver/depends
        if (d.waitsOn?.(key)) { skipped.push({ key, reason: `waiting on ${d.waitsOn(key)}` }); continue; }
        if (!fresh(key, r, w.group, boardAt)) { noChange++; continue; }
        seen.set(lc(key), activityOf(r) ?? ''); trim(seen, MAX_HANDLED);
        const m = marks.get(lc(key));
        if (m?.at !== undefined && d.now() - m.at < COOLDOWN_MS) { skipped.push({ key, reason: `cooldown for another ${mins(COOLDOWN_MS - (d.now() - m.at))}` }); continue; }
        // A parked item waits for the PR to change or its park time. @req FR:reactor/sweep-driver/auto.retries @req FR:reactor/sweep-driver/park
        if (m?.parked !== undefined && m.parked === (w.updatedAt ?? '') && d.now() - (m.parkedAt ?? 0) < parkWait(m.level)) { skipped.push({ key, reason: PARKED_WHY }); continue; }
        try {
          const p = await d.plan(key, w.kind);
          const at = new Date(d.now()).toISOString();
          const done = checked.get(lc(key));
          // Step 2: the programmatic check comes first, in a Catalyst repo. @req FR:reactor/sweep-driver/auto.sweep
          const known = checkedFp.get(lc(key));
          const sameState = done === undefined && known !== undefined && known.fp === (activityOf(r) ?? '') && d.now() - known.at < CHECK_FRESH_MS;
          // A check that can never succeed on this PR is skipped, so the action still runs. @req FR:reactor/sweep-driver/status.permanent
          if (p.repoClass === 'catalyst' && done === undefined && !sameState && !d.checkBlocked?.(key)) {
            items.set(lc(key), { id: autoId(key), key, kind: 'update-status', repoClass: 'catalyst', at });
            d.log('driver.auto', { key, kind: 'check', group: w.group });
            out.push(key); progress.changed = out.length;
            continue;
          }
          // The board must read again after the check, so its group shows what the check set. @req FR:reactor/sweep-driver/auto.sweep
          if (p.repoClass === 'catalyst' && done !== undefined && boardAt <= done) { skipped.push({ key, reason: 'waits for a board read after its check' }); continue; }
          if (p.repoClass === 'catalyst' && done !== undefined) { checkedFp.set(lc(key), { fp: activityOf(r) ?? '', at: done }); trim(checkedFp, MAX_HANDLED); }
          // Step 3: the board still shows an action; the run is the plain command, never a diff check. @req FR:reactor/sweep-driver/run.prompt.minimal
          items.set(lc(key), { id: autoId(key), key, kind: w.kind, repoClass: p.repoClass, ...(p.command ? { command: p.command } : {}), at });
          d.log('driver.auto', { key, kind: w.kind, group: w.group });
          out.push(key); progress.changed = out.length;
        } catch (e) {
          sweepErrors++;
          d.log('driver.failure', { key, error: e instanceof Error ? e.message : String(e) });
        }
      }
      keep();
      const sig = JSON.stringify([skipped, noChange]);
      if ((skipped.length || noChange) && sig !== lastSkips) d.log('driver.auto.skipped', { skipped, noChange });
      lastSkips = sig;
      return out;
      } finally {
        lastResult = { at: new Date(d.now()).toISOString(), startedAt, changed: out.length, queued: items.size, checksDone: progress.checksDone, errors: sweepErrors };
        progress = { ...progress, running: false, changed: out.length };
        if (report) d.onSweep?.({ phase: 'finish', result: lastResult });
      }
    },
    pending: () => [...items.values()].sort((a, b) => a.at.localeCompare(b.at)),
    // A programmatic check does not start the cooldown of the AI session. @req FR:reactor/sweep-driver/auto.cooldown
    started(key) { if (items.get(lc(key))?.kind === 'update-status') return; marks.set(lc(key), { ...marks.get(lc(key)), at: d.now() }); },
    ended(key, status, error) {
      const check = items.get(lc(key))?.kind === 'update-status';
      items.delete(lc(key));
      if (check) { if (status === 'done') { progress.checksDone++; checked.set(lc(key), d.now()); trim(checked, MAX_HANDLED); } else if (status === 'gaveup') marks.set(lc(key), { ...(marks.get(lc(key)) ?? {}), parked: updatedOf(key) ?? '', parkedAt: d.now(), level: 0, ...(error ? { error } : {}) }); return; }
      checked.delete(lc(key));
      const m = marks.get(lc(key)) ?? {};
      if (status === 'gaveup') marks.set(lc(key), { ...m, parked: updatedOf(key) ?? '', parkedAt: d.now(), level: m.parked !== undefined ? (m.level ?? 0) + 1 : 0, ...(error ? { error } : {}) });
      else { delete m.parked; delete m.parkedAt; delete m.level; delete m.error; marks.set(lc(key), m); }
    },
    reset(key, o) { if (key) { marks.delete(lc(key)); checked.delete(lc(key)); if (!o?.keepHandled) { handled.delete(lc(key)); dirty = true; } return; } if (o?.keepParked) { for (const [k, m] of marks) if (m.parked === undefined) marks.delete(k); else delete m.at; } else marks.clear(); if (!o?.keepHandled) { handled.clear(); dirty = true; } checked.clear(); keep(); },
    handled(key) { const prev = handled.get(lc(key)); const targeted = prev?.noop ? true : undefined; const nv = prev?.nv; const pre = seen.get(lc(key)); mark(lc(key), { end: d.now(), ran: true, ...(nv ? { nv } : {}), ...(pre ? { pre } : {}), ...(targeted ? { targeted } : {}) }); keep(); },
    observe() {
      const list = d.board();
      if (!list) return;
      const boardAt = Date.parse(list.at) || d.now();
      for (const r of list.rows) { const k = lc(`${r.repo}#${r.number}`); const m = handled.get(k); if (m && m.fp === undefined) { const c = changedSince(m, r, boardAt); if (c.mark) mark(k, c.mark); } }
      keep();
    },
    explain(r) {
      const kind = kindOf(r);
      if (!kind || r.detail?.agent) return undefined;
      const key = `${r.repo}#${r.number}`;
      const k = lc(key);
      if (d.busy(key)) return 'a run on the PR';
      if (r.detail?.draftReview) return DRAFT_WHY;
      if (d.waitsOn?.(key)) return `waiting on ${d.waitsOn(key)}`;
      if (items.has(k)) return 'in the worklist';
      const boardAt = Date.parse(d.board()?.at ?? '') || d.now();
      const m = handled.get(k);
      const mark = marks.get(k);
      const mins = (ms: number) => `${Math.max(1, Math.ceil(ms / 60_000))} min`;
      const changed = m ? changedSince(m, r, boardAt).changed : d.lastRun?.(key) ? Date.parse(r.detail?.updatedAt ?? '') > Date.parse(d.lastRun(key)!) || ownerBlocked(r) : !(r.group && ON_CHANGE.has(r.group));
      // A run that changed nothing on a PR with blockers is a cause, not quiet: the owner sees it. @req FR:reactor/sweep-driver/auto.idle.never
      const need = needOf(m, r, changed);
      if (!need.run) return need.wait === 'no-change' ? NOOP_WHY : WAIT_WHY[need.wait];
      if (mark?.at !== undefined && d.now() - mark.at < COOLDOWN_MS) return `cooldown for another ${mins(COOLDOWN_MS - (d.now() - mark.at))}`;
      if (mark?.parked !== undefined && mark.parked === (r.detail?.updatedAt ?? '') && d.now() - (mark.parkedAt ?? 0) < parkWait(mark.level)) return PARKED_WHY;
      const done = checked.get(k);
      if (done !== undefined && boardAt <= done) return 'waits for a board read after its check';
      const at = last === undefined ? d.now() : last + autoMs(d.values());
      return `waits for the next look in ${mins(at - d.now())}`;
    },
    // @req FR:reactor/sweep-driver/auto.place
    place(r) {
      if (!isAutopilotRow(r) || r.detail?.agent || r.detail?.draft) return undefined;
      const key = `${r.repo}#${r.number}`;
      const k = lc(key);
      const mins = (ms: number) => `${Math.max(1, Math.ceil(ms / 60_000))} min`;
      const merge = mergeReady(r);
      // A run on the PR, or an item in the worklist, is the work itself.
      if (d.busy(key) || items.has(k)) return { place: merge ? 'merge' : 'queued', why: d.busy(key) ? 'a run on the PR' : 'in the worklist' };
      // A draft review of the owner holds the PR on the owner.
      if (r.detail?.draftReview) return { place: 'waiting', gate: 'your draft review' };
      // A PR that waits on another PR is named by the PR. @req FR:reactor/sweep-driver/depends
      const wo = d.waitsOn?.(key);
      if (wo) return { place: 'waiting', gate: wo };
      const mark = marks.get(k);
      if (mark?.parked !== undefined && mark.parked === (r.detail?.updatedAt ?? '') && d.now() - (mark.parkedAt ?? 0) < parkWait(mark.level)) return { place: 'waiting', gate: `a failed run, ${PARKED_WHY}` };
      const boardAt = Date.parse(d.board()?.at ?? '') || d.now();
      const m = handled.get(k);
      const changed = m ? changedSince(m, r, boardAt).changed : d.lastRun?.(key) ? Date.parse(r.detail?.updatedAt ?? '') > Date.parse(d.lastRun(key)!) || ownerBlocked(r) : true;
      const need = needOf(m, r, changed);
      const gate = r.detail?.waitingReview ? `a required reviewer (${r.detail.waitingReview})` : r.detail?.ci === 'pending' && !r.detail.checksStuck && r.detail.mergeState !== 'CLEAN' && r.detail.mergeState !== 'UNSTABLE' ? 'a running check' : undefined;
      if (need.run) {
        const at = marks.get(k)?.at;
        const next = at !== undefined && d.now() - at < COOLDOWN_MS ? d.now() - at : undefined;
        const wait = next !== undefined ? COOLDOWN_MS - next : Math.max(0, (last === undefined ? d.now() : last + autoMs(d.values())) - d.now());
        // A cooldown holds the start, so the PR is not queued. @req FR:reactor/sweep-driver/queue.process
        return { ...placeOf({ work: true, merge }), why: next !== undefined ? `cooldown for another ${mins(wait)}` : `next sweep in ${mins(wait)}` };
      }
      return placeOf({ work: false, settled: true, merge, ...(gate ? { gate } : {}) });
    },
    parked() {
      const out: Parked[] = [];
      for (const [k, m] of marks) if (m.parked !== undefined && m.parkedAt !== undefined) out.push({ key: k, at: new Date(m.parkedAt).toISOString(), retryAt: new Date(m.parkedAt + parkWait(m.level)).toISOString(), ...(m.error ? { error: m.error } : {}) });
      return out.sort((a, b) => a.at.localeCompare(b.at));
    },
  };
}
