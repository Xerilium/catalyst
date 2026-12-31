/**
 * The view builders of the driver: pure functions from a read-only snapshot of the facts to what the page shows.
 * The driver builds the facts at each call, so a builder never holds state.
 * @req FR:reactor/sweep-driver/snapshot.why
 */
import { mergeNote } from './words';
import { approvedClean, type QueuedSub } from '@xerilium/catalyst-queue/schema';
import { isAutopilotRow, mergeReady } from '@xerilium/catalyst-queue/need';
import { DRAFT_WHY, NOOP_WHY } from './scheduler';
import { MEM_WAIT } from './governor';
import { BY_TEXT } from './activity';
import { PARKED_WHY } from './scheduler';
import type { Work } from './executor';
import type { Clock, DriverDeps } from './driver';
import type { QueueItem, QueueSnapshot } from './types';
import { queueTotals, heldOf, DRAFT_HELD } from './totals';
import { prLabel, repoLabel } from '@xerilium/catalyst-queue/settings';
import { cpus, totalmem } from 'node:os';
import { autoMs } from './scheduler';
import { cloudMax as cloudLimit } from './executor-cloud';
import { isOn, } from './config';
import type { Run } from './types';
import type { Preflight } from './preflight';
import { CAPACITY_SCOPES, type CapacityBox, type DriverView, type FlyoutData, type Idle, type Server } from './types';

/** What the queue view reads from the driver, as of one call. */
export interface QueueFacts {
  /** The PRs, in lower case, whose failure a Host notice tells. @req FR:reactor/sweep-driver/notice.copy */
  told?: ReadonlySet<string>;
  d: DriverDeps;
  clock: Pick<Clock, 'now'>;
  /** The work that waits and runs, in order. */
  pending: () => Work[];
  autoItems: () => Work[];
  /** Why a queued request is out of the pending work, if it is. */
  skipWhy: (r: { id: string; key: string; origin?: string }) => string | undefined;
  busy: (key: string) => boolean;
  blocked: () => unknown;
  failing: () => readonly unknown[];
  holding: () => boolean;
  sys: { reason: string } | undefined;
  draining: boolean;
  paused: boolean;
  lastWhy: ReadonlyMap<string, string>;
  failedAt: ReadonlyMap<string, number>;
  repeats: ReadonlyMap<string, { key: string; kind: string; src: 'request' | 'worklist' | 'status'; sig: string; n: number; error: string; fp?: string; at: number; parked: boolean; wip?: boolean; asked?: number }>;
  inflight: ReadonlyMap<string, { runKind: string }>;
  isAuto: (id: string) => boolean;
  isAiRun: (r: { kind: string; backend: string }) => boolean;
  STARVE_MS: number;
  BACKOFF_MS: number;
  holdWhy: (key: string) => string;
  gates: Map<string, { key: string; on: string }>;
  merges: Map<string, { why?: string }>;
  rerunWhy: (key: string) => string | undefined;
  SNAPSHOT_ITEMS: number;
}

/** The last ended runs and ended requests, newest first. A request that ended with no run shows too, with its reason. @req FR:reactor/sweep-driver/request.trail */
function finishedOf(d: DriverDeps): QueueSnapshot['finished'] {
  // The page matches an ended entry to the click by its kind. @req FR:reactor/sweep-driver/run.reason.finished
  const all = d.dispatcher.list();
  const asked = (q: { origin?: string; then?: string } | undefined) => (q?.then === 'autopilot' ? 'loop-autopilot' : q?.origin === 'autopilot' || q?.origin === 'run-now' ? q.origin : undefined);
  const runs = d.registry.list().filter((r) => r.endedAt && r.kind !== 'server').map((r) => {
    const trail = r.request ? d.dispatcher.trail?.(r.request) : undefined;
    return { key: r.key, kind: (asked(all.find((q) => q.id === r.request)) ?? r.kind) as typeof r.kind, outcome: r.status === 'done' ? 'done' as const : r.status === 'cancelled' ? 'cancelled' as const : 'failed' as const, ...(r.error ? { reason: r.error } : r.by ? { reason: BY_TEXT[r.by] ?? 'Ended.' } : r.status === 'done' ? {} : { noReason: true as const }), ...(r.by ? { by: r.by } : {}), at: r.endedAt!, ...(r.request && trail?.length ? { request: r.request, trail } : {}) };
  });
  const have = new Set(runs.map((x) => x.request).filter(Boolean));
  const reqs = d.dispatcher.list().filter((r) => (r.status === 'failed' || r.status === 'cancelled') && !have.has(r.id)).map((r) => {
    const trail = d.dispatcher.trail?.(r.id) ?? [];
    return { key: r.key, kind: (asked(r) ?? r.kind) as typeof r.kind, outcome: r.status === 'failed' ? 'failed' as const : 'cancelled' as const, ...(trail.at(-1)?.reason ? { reason: trail.at(-1)!.reason! } : trail.at(-1)?.by ? { reason: BY_TEXT[trail.at(-1)!.by!] ?? 'Ended.' } : { noReason: true as const }), ...(trail.at(-1)?.by ? { by: trail.at(-1)!.by! } : {}), at: trail.at(-1)?.at ?? r.at, request: r.id, trail };
  });
  return [...runs, ...reqs].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 30);
}

/**
 * The queue as the page and the log show it: what runs, what waits and why, the parked work, and the board rows the sweep acts on.
 * @req FR:reactor/sweep-driver/queue.reason
 * @req FR:reactor/sweep-driver/queue.rank
 * @req FR:reactor/sweep-driver/queued.subs
 */
export function buildQueueSnapshot(f: QueueFacts): QueueSnapshot {
  const { d, clock, pending, autoItems, skipWhy, holdWhy, gates, merges, rerunWhy, busy, blocked, failing, holding, sys, draining, paused, lastWhy, failedAt, repeats, inflight, isAuto, isAiRun, STARVE_MS, BACKOFF_MS, SNAPSHOT_ITEMS } = f;
    const items: QueueItem[] = [];
    const sourceOf = (id: string): QueueItem['source'] => (id.startsWith('auto:') ? 'worklist' : id.startsWith('status:') ? 'status' : id.startsWith('comment:') ? 'comment' : id.startsWith('steps:') ? 'steps' : 'request');
    // The runs of Reactor, an AI session or a check, each in its subgroup. @req FR:reactor/sweep-driver/queued.subs
    for (const r of d.registry.active().filter((x) => x.kind !== 'server')) items.push({ key: r.key, kind: r.kind, source: r.request ? sourceOf(r.request) : 'request', state: 'running', sub: isAiRun(r) ? 'running' : 'checking' });
    const all = pending();
    const ids = new Set(all.map((w) => w.id));
    const running = new Set(d.registry.active().map((r) => r.request));
    // The place of each AI work in the processing order; a status check starts apart, so it has none. @req FR:reactor/sweep-driver/queue.rank
    const rankOf = new Map(all.filter((w) => w.kind !== 'update-status' && !running.has(w.id)).map((w, i) => [w.id, i + 1]));
    const boardRows = new Map((d.board?.()?.rows ?? []).map((r) => [`${r.repo}#${r.number}`.toLowerCase(), r]));
    // The tag of an item: who started it, and the Autopilot marks of its PR. @req FR:reactor/sweep-driver/queue.tag
    // The reason the order put the work where it is. @req FR:reactor/sweep-driver/queue.reason
    const pinSet = new Set((d.pinned?.() ?? []).map((k) => k.toLowerCase()));
    const reasonOf = (w: Work): 'request' | 'pinned' | 'blocker' | 'priority' | 'waited' | undefined => {
      if (!isAuto(w.id) && !w.id.startsWith('status:')) return 'request';
      if (clock.now() - Date.parse(w.at) > STARVE_MS) return 'waited';
      if (pinSet.has(w.key.toLowerCase())) return 'pinned';
      const fl = boardRows.get(w.key.toLowerCase())?.detail?.flags ?? [];
      if (fl.includes('blocker') || d.dependents?.unblocks(w.key).length) return 'blocker';
      return fl.includes('priority') ? 'priority' : undefined;
    };
    const tagOf = (key: string, auto: boolean) => { const r = boardRows.get(key.toLowerCase()); const ap = !!r && isAutopilotRow(r); return { origin: auto ? 'auto' as const : 'asked' as const, ...(ap ? { autopilot: true, approved: approvedClean(r) } : {}) }; };
    // The PRs whose author replied to a thread of the owner. @req FR:reactor/sweep-driver/auto.replied
    const replied = new Set((d.board?.()?.rows ?? []).filter((r) => r.detail?.authorReplied).map((r) => `${r.repo}#${r.number}`.toLowerCase()));
    const global = blocked() ? 'another copy of Reactor is running Auto-sweep' : failing().length ? 'a required check fails' : holding() ? sys!.reason : draining ? 'the app waits to quit' : undefined;
    const checksWaiting = all.filter((w) => w.kind === 'update-status' && !running.has(w.id)).length;
    let checkPlace = 0;
    for (const w of all) {
      if (running.has(w.id)) continue;
      const unb = d.dependents?.unblocks(w.key) ?? [];
      const why = global ?? (unb.length ? `unblocks ${unb.map((k) => `PR ${k.slice(k.indexOf('#') + 1)}`).join(', ')}` : undefined) ?? lastWhy.get(w.id) ?? (busy(w.key) ? 'a run on the PR' : failedAt.has(w.id) && clock.now() - failedAt.get(w.id)! < BACKOFF_MS ? 'waiting after a failed try' : 'starts at the next look');
      const check = w.kind === 'update-status';
      // The subgroup is the action type: a review, or an update of any other kind. @req FR:reactor/sweep-driver/queued.subs
      const sub: QueuedSub = check ? 'checking' : w.kind === 'review' ? 'review' : 'update';
      const merging = !check && w.kind !== 'review' && !!boardRows.get(w.key.toLowerCase()) && mergeReady(boardRows.get(w.key.toLowerCase())!);
      const nr = reasonOf(w);
      const place = check ? ++checkPlace : rankOf.get(w.id);
      items.push({ key: w.key, kind: w.kind, source: sourceOf(w.id), state: 'waiting', why, ...(why?.startsWith(MEM_WAIT) ? { startAnyway: true } : {}), position: { n: place ?? 0, of: check ? checksWaiting : rankOf.size }, sub, ...(merging ? { merge: true } : {}), ...(rankOf.has(w.id) ? { rank: rankOf.get(w.id)! } : {}), since: w.at, ...(nr ? { nextReason: nr } : {}), ...tagOf(w.key, isAuto(w.id)) });
    }
    // A request that is out of the pending work still shows, with the cause: it never vanishes with no reason. @req FR:reactor/sweep-driver/request.trail
    for (const r of d.dispatcher.list().filter((x) => x.status === 'queued' && !ids.has(x.id) && !repeats.get(`${x.key}|${x.kind}`.toLowerCase())?.parked)) {
      const why = skipWhy(r) ?? holdWhy(r.key);
      items.push({ key: r.key, kind: r.kind, source: 'request', state: 'waiting', why, sub: r.kind === 'review' ? 'review' as const : 'update' as const, since: r.at, ...tagOf(r.key, false) });
    }
    // A worklist item that is left out of the pending work, with the cause.
    for (const w of autoItems()) {
      if (ids.has(w.id)) continue;
      // A draft review puts the PR in Needs review > Draft review, and a pause shows only in the flyout state: neither is an item. A failed try keeps the item where it was. @req FR:reactor/sweep-driver/queue.waiting.gone
      const draft = (d.board?.()?.rows ?? []).some((r) => r.detail?.draftReview && `${r.repo}#${r.number}`.toLowerCase() === w.key.toLowerCase());
      // Parked work shows once, as parked with its cause, below. @req FR:reactor/sweep-driver/park.repeat
      if (draft || paused || repeats.get(`${w.key}|${w.kind}`.toLowerCase())?.parked) continue;
      // Its real reason shows, and work for another person is none. @req FR:reactor/sweep-driver/release.unheld
      const why = skipWhy({ id: w.id, key: w.key });
      if (why === 'the PR is with another person') continue;
      items.push({ key: w.key, kind: w.kind, source: 'worklist', state: 'waiting', why: why ?? holdWhy(w.key), sub: w.kind === 'review' ? 'review' as const : 'update' as const, ...tagOf(w.key, true) });
    }
    // Parked work is no item to run: it shows with its cause and is no count. @req FR:reactor/sweep-driver/park.repeat
    for (const p of repeats.values()) if (p.parked && !ids.has(`${p.src === 'worklist' ? 'auto:' : ''}${p.key}`)) items.push({ key: p.key, kind: p.kind, source: p.src === 'worklist' ? 'worklist' : p.src === 'status' ? 'status' : 'request', state: 'waiting', why: p.wip ? 'waiting on the WIP label' : `${PARKED_WHY}: ${p.error}` });
    const rows = d.board?.()?.rows ?? [];
    const groups: Record<string, number> = {};
    const pinned = new Set((d.pinned?.() ?? []).map((k) => k.toLowerCase()));
    for (const r of rows) {
      const g = pinned.delete(`${r.repo}#${r.number}`.toLowerCase()) ? 'pinned' : r.group;
      if (g) groups[g] = (groups[g] ?? 0) + 1;
    }
    // A PR whose failed jobs run again says so. @req FR:reactor/sweep-driver/checks.rerun
    for (const r of rows) {
      const why = rerunWhy(`${r.repo}#${r.number}`);
      if (!why || items.some((i) => i.key.toLowerCase() === `${r.repo}#${r.number}`.toLowerCase())) continue;
      items.push({ key: `${r.repo}#${r.number}`, kind: 'sweep', source: 'board', state: 'waiting', why, sub: 'update' });
    }
    // A PR whose run only waits for another says what it waits for, with the others that wait. @req FR:reactor/sweep-driver/run.wait
    for (const r of rows) {
      const g = gates.get(`${r.repo}#${r.number}`.toLowerCase());
      if (!g || items.some((i) => i.key.toLowerCase() === g.key.toLowerCase())) continue;
      items.push({ key: `${r.repo}#${r.number}`, kind: r.group ?? '', source: 'board', state: 'waiting', why: `waits on ${g.on}`, place: { group: 'waiting-review', gate: g.on } });
    }
    // A board row the sweep acts on, with no item of its own, says why not. @req FR:reactor/sweep-driver/snapshot.why
    for (const r of rows) {
      // An open Autopilot PR is placed by `place`, below: it has work, a named gate, or goes to the owner. @req FR:reactor/queue/groups.sweep
      if (d.auto?.place && isAutopilotRow(r) && d.auto.place(r)) continue;
      if (gates.has(`${r.repo}#${r.number}`.toLowerCase())) continue;
      const why = d.auto?.explain?.(r);
      // A PR the next look will act on is not queued: the worklist is the queue, so Queued for AI is exactly what starts when a place is free. @req FR:reactor/sweep-driver/queue.one
      if (why && /^waits for/.test(why)) continue;
      // Only a PR Reactor will act on goes in Queued for AI: a parked one waits, one for the next look is next; no change and a cooldown stay on the board.
      if (why && why !== 'in the worklist' && r.detail?.authorReplied && why !== 'a run on the PR') {
        // An author reply the AI waits to handle is Author replied; one it gave up on, or handled with no answer, goes to the owner.
                const next = /^waits for/.test(why);
        items.push({ key: `${r.repo}#${r.number}`, kind: r.group ?? '', source: 'board', state: 'waiting', why, ...(next ? { sub: 'update' as const, ...tagOf(`${r.repo}#${r.number}`, true) }: {}) });
      } else if (why && why !== 'in the worklist') {
        const parked = why.startsWith(PARKED_WHY);
        // The draft-review guard puts the PR in Needs review > Draft review; it has no item. @req FR:reactor/sweep-driver/queue.waiting.gone
        if (why === DRAFT_WHY) continue;
        const key = `${r.repo}#${r.number}`;
        // A parked PR is the owner's, with a precise question. @req FR:reactor/sweep-driver/queue.waiting.gone
        if (parked) { items.push({ key, kind: r.group ?? '', source: 'board', state: 'waiting', why }); continue; }
        // A run that changed nothing on a PR with blockers is no question of the owner: the code asks none, and only an AI REACTOR-QUESTION does. @req FR:reactor/sweep-driver/auto.resolve.pass
        if (why === NOOP_WHY) continue;
        // A PR with no change since its last run waits for CI, a review, or a merge: it is no work, so it stays in its own group and out of Queued for AI. @req FR:reactor/sweep-driver/queue.totals.idle
        if (why.startsWith('no change')) continue;
        // The next look of Auto-sweep acts on it: a review or an update by its action. @req FR:reactor/sweep-driver/queued.subs
        // An Autopilot PR that needs a sweep and waits for its cooldown or for a read is queued with that reason, never filed as Up to date: the reasons that reach here are the ones that follow a need. @req FR:reactor/queue/groups.sweep
        const sub = /^waits for/.test(why) ? (r.action === 'review' ? 'review' as const : 'update' as const) : undefined;
        items.push({ key, kind: r.group ?? '', source: 'board', state: 'waiting', why, ...(sub ? { sub, ...tagOf(key, true) } : {}) });
      }
    }
    // Each open Autopilot PR has exactly one state: work or its merge in Queued for AI, a gate in a Waiting group, or the owner. @req FR:reactor/queue/groups.sweep
    for (const r of rows) {
      const p = isAutopilotRow(r) ? d.auto?.place?.(r) : undefined;
      if (!p) continue;
      const key = `${r.repo}#${r.number}`;
      if (items.some((i) => i.key.toLowerCase() === key.toLowerCase())) continue;
      if (p.place === 'queued' || p.place === 'merge') items.push({ key, kind: 'sweep', source: 'board', state: 'waiting', why: p.place === 'merge' ? `ready to merge: ${p.why ?? 'the next sweep merges it'}` : p.why ?? 'next sweep', sub: 'update', ...(p.place === 'merge' ? { merge: true } : {}), ...tagOf(key, true) });
      // A gate is no work: the owner's draft review and a parked run are the owner's, any other waits on others. @req FR:reactor/queue/groups.sweep @req FR:reactor/sweep-driver/queue.held
      else if (p.place === 'waiting') items.push({ key, kind: 'sweep', source: 'board', state: 'waiting', why: `waits on ${p.gate}`, held: true, place: /draft review/.test(p.gate!) ? { group: 'draft-review', gate: DRAFT_HELD } : p.gate!.includes(PARKED_WHY) ? { group: 'decision', cause: `Retrying later: ${p.gate}` } : { group: 'waiting-review', gate: p.gate! } });
      else {
        const failed = (r.detail?.blockers?.checks ?? []).filter((c) => c.state === 'fail').map((c) => c.name);
        const cause = failed.length ? `The check ${failed.join(', ')} still fails, and the run of Reactor did not fix it` : p.cause!;
        items.push({ key, kind: 'sweep', source: 'board', state: 'waiting', why: cause, place: { group: 'decision', cause } });
      }
    }
    // A merge that was refused, with no run to clear it, is no work; its reason goes on the row. @req FR:reactor/sweep-driver/merge.waits @req FR:reactor/sweep-driver/queue.held
    for (const r of rows) {
      const key = `${r.repo}#${r.number}`;
      const why = merges.get(key.toLowerCase())?.why;
      if (!why || busy(key)) continue;
      const mine = (i: QueueItem) => i.key.toLowerCase() === key.toLowerCase();
      // A run that waits to start on the PR is the work.
      if (items.some((i) => mine(i) && i.sub && i.source !== 'board')) continue;
      for (let n = items.length - 1; n >= 0; n--) if (mine(items[n]!) && items[n]!.source === 'board') items.splice(n, 1);
      items.push({ key, kind: 'sweep', source: 'board', state: 'waiting', why: `Not merged yet: ${mergeNote(why)}`, sub: 'update', merge: true });
    }
    // No run acts on these: they leave Queued for AI for their state in the PR list. @req FR:reactor/sweep-driver/queue.held
    for (const i of items) {
      const h = i.state === 'waiting' ? heldOf(i.why) : undefined;
      if (!h) continue;
      delete i.sub; delete i.rank; delete i.merge;
      i.held = true;
      if (h.place) i.place = h.place;
    }
    // The rows that go to Queued for AI count there, as the overlay places them. @req FR:reactor/queue/groups.sweep
    for (const i of items) {
      const to = i.sub ? 'pending' : i.place?.group;
      if (!to || (i.state !== 'waiting' && i.state !== 'running')) continue;
      const row = rows.find((x) => `${x.repo}#${x.number}`.toLowerCase() === i.key.toLowerCase());
      const g0 = row?.group;
      if (row && g0 && g0 !== to && groups[g0]) { groups[g0]!--; groups[to] = (groups[to] ?? 0) + 1; }
    }
    const active = d.registry.active();
    const sweepActive = rows.filter((r) => r.group === 'my-wip' || r.group === 'waiting-wip').map((r) => {
      const key = `${r.repo}#${r.number}`;
      return { key, reactorRun: active.some((x) => x.key.toLowerCase() === key.toLowerCase()), ...(r.detail?.agent ? { agent: r.detail.agent } : {}), ...(r.detail?.wipAt ? { wipAt: r.detail.wipAt } : {}) };
    });
    const runs = [...inflight.values()];
    const subs = { running: 0, checking: 0, review: 0, update: 0, merge: 0, wip: 0 };
    for (const i of items) if (i.sub) subs[i.sub]++;
    const limiter = limiterOf(global, repeats);
    return {
      at: new Date(clock.now()).toISOString(),
      ...(limiter ? { limiter } : {}),
      counts: { running: runs.length, runningAi: runs.filter((e) => e.runKind !== 'update-status').length, queuedRequests: d.dispatcher.list().filter((r) => r.status === 'queued').length, worklist: autoItems().filter((w) => !repeats.get(`${w.key}|${w.kind}`.toLowerCase())?.parked && skipWhy({ id: w.id, key: w.key }) !== 'the PR is with another person').length, parked: d.auto?.parked?.().length ?? 0, subs, groups },
      ...(global ? { hold: global } : {}),
      totals: queueTotals(items),
      items: items.slice(0, SNAPSHOT_ITEMS),
      finished: finishedOf(d).map((e) => (e.outcome === 'failed' && f.told?.has(e.key.toLowerCase()) ? { ...e, told: true } : e)),
      sweepActive,
    };
}

/** The words of the first fix, by check. @req FR:reactor/sweep-driver/ai.view.reason */
export const FIX: Partial<Record<Preflight['checks'][number]['id'], string>> = { claude: 'Install Claude Code', auth: 'Sign in to Claude Code', node: 'Install Node.js', limits: 'Fix the Auto-sweep limits', cloud: 'Set up cloud runs' };

/** The error of an AI test that is about the sign-in, and the part of it that says it ran out. @req FR:reactor/sweep-driver/signin.notice */
export const SIGNIN_ERROR = /not (logged|signed) in|\/login|oauth|session expired|token (has )?expired|could not be refreshed|unauthorized|authentication/i;
export const EXPIRED_ERROR = /expired|could not be refreshed/i;

/** The required checks that failed and block runs. */
export const failedChecks = (p: Preflight | undefined) => (p && !p.ok ? p.checks.filter((c) => !c.ok && !c.optional && c.id in FIX) : []);

/** The kind of sign-in problem while Claude Code is not signed in. @req FR:reactor/sweep-driver/signin.kind */
export const signInOf = (d: DriverDeps, checks: ReturnType<typeof failedChecks>, ai: string | undefined): { signIn?: 'expired' | 'none'; signingIn?: boolean } => {
  const auth = checks.find((c) => c.id === 'auth');
  const aiAuth = !auth && !!ai && (SIGNIN_ERROR.test(ai) || /sign in to claude/i.test(ai));
  if (!auth && !aiAuth) return {};
  const kind = auth?.signIn ?? (EXPIRED_ERROR.test(ai ?? '') || d.verifier?.everProven?.() ? 'expired' : 'none');
  return { signIn: kind, ...(d.signingIn?.() ? { signingIn: true } : {}) };
};

/** The setup problem that holds AI actions: `full` holds all of them, `partial` only a place (cloud), and local runs go on. Sign-in has `signIn`. @req FR:reactor/sweep-driver/view.block */
export const blockOf = (d: DriverDeps, checks: ReturnType<typeof failedChecks>, ai: string | undefined): DriverView['block'] => {
  const setup = checks.filter((c) => c.id !== 'auth');
  if (setup.length) return { kind: 'setup', level: 'full', check: setup[0]!.id, label: FIX[setup[0]!.id] ?? 'Fix the setup', fix: setup.map((c) => c.reason).join(' ') };
  if (ai && !signInOf(d, checks, ai).signIn) return { kind: 'setup', level: 'full', check: 'ai', label: 'Fix the AI test', fix: ai };
  const optional = (d.check?.()?.checks ?? []).filter((c) => !c.ok && c.optional && c.id !== 'auth');
  return optional.length ? { kind: 'setup', level: 'partial', check: optional[0]!.id, label: FIX[optional[0]!.id] ?? 'Fix the setup', fix: optional.map((c) => c.reason).join(' ') } : undefined;
};

export const idleOf = (f: { d: DriverDeps; clock: Pick<Clock, 'now'>; paused: boolean; autoItems: () => Work[] }): { idle: Idle } | Record<string, never> => {
  const { d, clock, paused, autoItems } = f;
  if (!isOn(d.values()) || paused || d.registry.active().length) return {};
  const queued = d.dispatcher.list().filter((r) => r.status === 'queued').length + autoItems().length;
  const when = (ms: number) => new Date(ms).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const nextAt = d.auto?.nextAt?.();
  const park = d.auto?.parked?.().map((p) => Date.parse(p.retryAt)).filter((t) => Number.isFinite(t) && t > clock.now()).sort((a, b) => a - b)[0];
  const check = nextAt !== undefined ? { nextCheckAt: new Date(Math.max(nextAt, clock.now())).toISOString() } : {};
  const sweep = park !== undefined ? { nextSweepAt: new Date(park).toISOString() } : {};
  if (queued) return { idle: { why: 'queued', queued, text: `${queued} ${queued === 1 ? 'action is' : 'actions are'} queued and none runs yet.${nextAt !== undefined ? ` Next check ${when(Math.max(nextAt, clock.now()))}.` : ''}`, ...check, ...sweep } };
  return { idle: { why: 'nothing', queued: 0, text: `Nothing to sweep.${nextAt !== undefined ? ` Next check ${when(Math.max(nextAt, clock.now()))}.` : ''}${park !== undefined ? ` Reactor tries a failed PR again ${when(park)}.` : ''}`, ...check, ...sweep } };
};

/** The four capacity boxes, each with a value for every scope. @req FR:reactor/sweep-driver/monitor.scope */
export const capacityOf = (d: DriverDeps, f: FlyoutData): NonNullable<DriverView['scoped']> => {
  const box = (id: CapacityBox['id'], x: { reactor: number; outside: number; limit: number }): CapacityBox => ({ id, limit: x.limit, reactor: x.reactor, outside: x.outside, system: Math.round((x.reactor + x.outside) * 10) / 10 });
  const mm = d.machine?.() ?? { cores: Math.max(1, cpus().length), memMB: totalmem() / 1048576 };
  return { scopes: CAPACITY_SCOPES, default: 'hybrid', totals: { cores: mm.cores, memMB: Math.round(mm.memMB) }, boxes: [box('sessions', f.sessions), box('servers', f.servers), box('cpu', f.cpu), box('mem', f.mem)] };
};

/** What the flyout reads from the driver, as of one call. */
export interface FlyoutFacts {
  d: DriverDeps;
  clock: Pick<Clock, 'now'>;
  remote: ReadonlySet<string>;
  census: () => { active: Run[]; sessions: Run[]; live: { key: string; url?: string }[]; tree: Run[]; servers: number };
  usage: () => { sessions: number; servers: number };
  inv: { sessions: { owner: string }[]; servers: { owner: string }[] } | undefined;
  isAiRun: (r: { kind: string; backend: string }) => boolean;
  autoItems: () => Work[];
  quickOf: () => FlyoutData['quick'];
  quickPlan: () => FlyoutData['quickSlots'];
  nav: () => FlyoutData['nav'];
  sweepRun: () => FlyoutData['sweepRun'];
  idle: () => { idle: Idle } | Record<string, never>;
  serversNow: () => Server[];
  enabled: boolean;
  paused: boolean;
}

/**
 * The data of the flyout. Sessions and servers count what Reactor started against what it did not.
 * @req FR:reactor/sweep-driver/flyout.data
 */
export function buildFlyout(f: FlyoutFacts): FlyoutData {
  const { d, clock, remote, census, usage, inv, isAiRun, quickOf, quickPlan, nav, sweepRun, idle, serversNow, enabled, paused } = f;
    const cap = d.governor.capacity(usage());
    const m = d.machine?.() ?? { cores: Math.max(1, cpus().length), memMB: totalmem() / 1048576 };
    const lim = (k: string) => cap.meters.find((x) => x.kind === k)?.limit ?? 0;
    const load = d.governor.load();
    const mine = d.registry.active().filter((r) => !remote.has(r.backend));
    const round = (n: number) => Math.round(n * 10) / 10;
    const split = (used: number, limit: number, machineLoad: number) => {
      const reactor = Math.min(100, Math.max(0, used));
      const outside = Math.max(0, Math.min(100, machineLoad) - reactor);
      const of = (x: number) => (limit > 0 ? round((x / limit) * 100) : 0);
      return { reactor: round(reactor), outside: round(outside), limit, reactorOfLimit: of(reactor), outsideOfLimit: of(outside) };
    };
    const outside = (list: { owner: string }[] | undefined) => (list ?? []).filter((x) => x.owner === 'outside').length;
    const by = new Map<string, FlyoutData['active'][number]>();
    for (const r of d.registry.active().filter(isAiRun)) {
      const repo = r.key.includes('#') ? r.key.slice(0, r.key.indexOf('#')) : r.key;
      const g = by.get(repo.toLowerCase()) ?? { repo, name: repoLabel(repo, d.values()['queue.names']), runs: [] };
      g.runs.push({ id: r.id, ...(r.number !== undefined ? { number: r.number } : {}), kind: r.kind, cloud: remote.has(r.backend), ...(r.number !== undefined ? { url: `https://github.com/${repo}/pull/${r.number}` } : {}), ...(remote.has(r.backend) && r.url ? { session: r.url } : {}) });
      by.set(repo.toLowerCase(), g);
    }
    const sessions = { reactor: census().sessions.length, outside: outside(inv?.sessions), limit: lim('sessions'), items: census().sessions.map((r) => ({ id: r.id, key: r.key, kind: r.kind, cloud: remote.has(r.backend) })) };
    const cpu = split(mine.reduce((a, r) => a + (r.cpu ?? 0), 0) / m.cores, lim('cpu'), load.cpu);
    const mem = split((mine.reduce((a, r) => a + (r.memMB ?? 0), 0) / m.memMB) * 100, lim('mem'), load.mem);
    // Yellow past 90% of a threshold, red over it. @req FR:reactor/sweep-driver/flyout.gauge
    const worst = Math.max(cpu.reactorOfLimit + cpu.outsideOfLimit, mem.reactorOfLimit + mem.outsideOfLimit);
    const used = sessions.reactor + sessions.outside;
    const max = Math.max(sessions.limit, used);
    const gauge: FlyoutData['gauge'] = { used, max, segments: [...Array(sessions.reactor).fill('reactor'), ...Array(sessions.outside).fill('outside'), ...Array(Math.max(0, max - used)).fill('free')], tone: worst > 100 ? 'over' : worst > 90 ? 'warn' : 'ok' };
    const cloudNow = d.registry.active().filter((r) => remote.has(r.backend)).length;
    return {
      sessions,
      servers: { reactor: census().servers, outside: outside(inv?.servers), limit: lim('servers'), items: [...census().live.map((s) => ({ key: s.key, kind: 'live' as const, count: 1, name: prLabel(s.key, d.values()['queue.names']), ...(s.url ? { url: s.url } : {}) })), ...census().tree.map((r) => ({ key: r.key, kind: 'session' as const, count: r.servers, name: prLabel(r.key, d.values()['queue.names']) }))], list: serversNow() },
      cpu, mem, gauge,
      cloud: { sessions: cloudNow, limit: cloudLimit(d.values()) },
      active: [...by.values()],
      liveServers: (d.liveServers?.() ?? []).map((s) => {
        const repo = s.key.slice(0, s.key.indexOf('#'));
        const number = Number(s.key.slice(s.key.indexOf('#') + 1));
        const title = d.titleOf?.(s.key);
        return { key: s.key, repo, name: repoLabel(repo, d.values()['queue.names']), number, ...(title ? { title } : {}), tests: s.steps?.length ?? 0, ...(s.url ? { url: s.url } : {}), prUrl: `https://github.com/${repo}/pull/${number}`, state: s.state, ...(s.startedAt ? { startedAt: s.startedAt } : {}), ...(s.note ? { note: s.note } : {}) };
      }),
      quick: quickOf(),
      quickSlots: quickPlan(),
      nav: nav(),
      sweepRun: sweepRun(),
      sweep: { state: !enabled ? 'disabled' : paused ? 'paused' : 'running', intervalMs: autoMs(d.values()), ...(d.auto?.nextAt ? { nextAt: new Date(Math.max(d.auto.nextAt(), clock.now())).toISOString() } : {}) },
      ...idle(),
    };
}

/** The line that names the limiter. @req FR:reactor/sweep-driver/queue.limiter */
const PARK_TEXT = 'Reactor tries again when the PR changes, or in 4 hours.';
export function limiterOf(hold: string | undefined, repeats: QueueFacts['repeats']): string | undefined {
  if (hold) return `Nothing starts: ${hold}.`;
  const parked = [...repeats.values()].filter((p) => p.parked);
  if (!parked.length) return undefined;
  const wip = parked.filter((p) => p.wip).length;
  const by = new Map<string, number>();
  for (const p of parked) if (!p.wip) by.set(p.error, (by.get(p.error) ?? 0) + 1);
  const top = [...by.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= wip) return `Retrying later: ${top[1]} ${top[1] === 1 ? 'PR' : 'PRs'} failed twice. ${top[0]} ${PARK_TEXT}`;
  return `${wip} ${wip === 1 ? 'PR is' : 'PRs are'} waiting on the WIP label. Remove it to start.`;
}
