/**
 * The view builders of the driver: pure functions from a read-only snapshot of the facts to what the page shows.
 * The driver builds the facts at each call, so a builder never holds state.
 * @req FR:reactor/sweep-driver/snapshot.why
 */
import { approvedClean, type QueuedSub } from '@xerilium/catalyst-queue/schema';
import { DRAFT_WHY, NOOP_WHY } from './scheduler';
import type { Work } from './executor';
import type { Clock, DriverDeps } from './driver';
import type { QueueItem, QueueSnapshot } from './types';
import { queueTotals } from './totals';

/** What the queue view reads from the driver, as of one call. */
export interface QueueFacts {
  d: DriverDeps;
  clock: Pick<Clock, 'now'>;
  /** The work that waits and runs, in order. */
  pending: () => Work[];
  autoItems: () => Work[];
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
  SNAPSHOT_ITEMS: number;
}

/**
 * The queue as the page and the log show it: what runs, what waits and why, the parked work, and the board rows the sweep acts on.
 * @req FR:reactor/sweep-driver/queue.reason
 * @req FR:reactor/sweep-driver/queue.rank
 * @req FR:reactor/sweep-driver/queued.subs
 */
export function buildQueueSnapshot(f: QueueFacts): QueueSnapshot {
  const { d, clock, pending, autoItems, busy, blocked, failing, holding, sys, draining, paused, lastWhy, failedAt, repeats, inflight, isAuto, isAiRun, STARVE_MS, BACKOFF_MS, SNAPSHOT_ITEMS } = f;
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
      return fl.includes('blocker') ? 'blocker' : fl.includes('priority') ? 'priority' : undefined;
    };
    const tagOf = (key: string, auto: boolean) => { const r = boardRows.get(key.toLowerCase()); const ap = r?.group === 'sweep'; return { origin: auto ? 'auto' as const : 'asked' as const, ...(ap ? { autopilot: true, approved: approvedClean(r) } : {}) }; };
    // The PRs whose author replied to a thread of the owner. @req FR:reactor/sweep-driver/auto.replied
    const replied = new Set((d.board?.()?.rows ?? []).filter((r) => r.detail?.authorReplied).map((r) => `${r.repo}#${r.number}`.toLowerCase()));
    const global = blocked() ? 'another host runs the driver' : failing().length ? 'a required check fails' : holding() ? sys!.reason : draining ? 'the app waits to quit' : undefined;
    for (const w of all) {
      if (running.has(w.id)) continue;
      const why = global ?? lastWhy.get(w.id) ?? (busy(w.key) ? 'a run on the PR' : failedAt.has(w.id) && clock.now() - failedAt.get(w.id)! < BACKOFF_MS ? 'waiting after a failed try' : 'starts at the next look');
      const check = w.kind === 'update-status';
      // The subgroup is the action type: a review, or an update of any other kind. @req FR:reactor/sweep-driver/queued.subs
      const sub: QueuedSub = check ? 'checking' : w.kind === 'review' ? 'review' : 'update';
      const nr = reasonOf(w);
      items.push({ key: w.key, kind: w.kind, source: sourceOf(w.id), state: 'waiting', why, sub, ...(rankOf.has(w.id) ? { rank: rankOf.get(w.id)! } : {}), since: w.at, ...(nr ? { nextReason: nr } : {}), ...tagOf(w.key, isAuto(w.id)) });
    }
    // A worklist item that is left out of the pending work, with the cause.
    for (const w of autoItems()) {
      if (ids.has(w.id)) continue;
      // A draft review puts the PR in Needs review > Draft review, and a pause shows only in the flyout state: neither is an item. A failed try keeps the item where it was. @req FR:reactor/sweep-driver/queue.waiting.gone
      const draft = (d.board?.()?.rows ?? []).some((r) => r.detail?.draftReview && `${r.repo}#${r.number}`.toLowerCase() === w.key.toLowerCase());
      if (draft || paused) continue;
      items.push({ key: w.key, kind: w.kind, source: 'worklist', state: 'waiting', why: 'waiting after a failed try', sub: w.kind === 'review' ? 'review' as const : 'update' as const, ...tagOf(w.key, true) });
    }
    // Parked work is no item to run: it shows with its cause and is no count. @req FR:reactor/sweep-driver/park.repeat
    for (const p of repeats.values()) if (p.parked && !ids.has(`${p.src === 'worklist' ? 'auto:' : ''}${p.key}`)) items.push({ key: p.key, kind: p.kind, source: p.src === 'worklist' ? 'worklist' : p.src === 'status' ? 'status' : 'request', state: 'waiting', why: p.wip ? 'held by the WIP label' : `parked: ${p.error}` });
    const rows = d.board?.()?.rows ?? [];
    const groups: Record<string, number> = {};
    const pinned = new Set((d.pinned?.() ?? []).map((k) => k.toLowerCase()));
    for (const r of rows) {
      const g = pinned.delete(`${r.repo}#${r.number}`.toLowerCase()) ? 'pinned' : r.group;
      if (g) groups[g] = (groups[g] ?? 0) + 1;
    }
    // A board row the sweep acts on, with no item of its own, says why not. @req FR:reactor/sweep-driver/snapshot.why
    for (const r of rows) {
      const why = d.auto?.explain?.(r);
      // A PR the next look will act on is not queued: the worklist is the queue, so Queued for AI is exactly what starts when a place is free. @req FR:reactor/sweep-driver/queue.one
      if (why && /^waits for/.test(why)) continue;
      // Only a PR Reactor will act on goes in Queued for AI: a parked one waits, one for the next look is next; no change and a cooldown stay on the board.
      if (why && why !== 'in the worklist' && r.detail?.authorReplied && why !== 'a run on the PR') {
        // An author reply the AI waits to handle is Author replied; one it gave up on, or handled with no answer, goes to the owner.
                const next = /^waits for/.test(why);
        items.push({ key: `${r.repo}#${r.number}`, kind: r.group ?? '', source: 'board', state: 'waiting', why, ...(next ? { sub: 'update' as const, ...tagOf(`${r.repo}#${r.number}`, true) }: {}) });
      } else if (why && why !== 'in the worklist') {
        const parked = why.startsWith('parked');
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
        const sub = /^waits for/.test(why) ? (r.action === 'review' ? 'review' as const : 'update' as const) : undefined;
        items.push({ key, kind: r.group ?? '', source: 'board', state: 'waiting', why, ...(sub ? { sub, ...tagOf(key, true) } : {}) });
      }
    }
    const active = d.registry.active();
    const sweepActive = rows.filter((r) => r.group === 'my-wip' || r.group === 'waiting-wip').map((r) => {
      const key = `${r.repo}#${r.number}`;
      return { key, reactorRun: active.some((x) => x.key.toLowerCase() === key.toLowerCase()), ...(r.detail?.agent ? { agent: r.detail.agent } : {}), ...(r.detail?.wipAt ? { wipAt: r.detail.wipAt } : {}) };
    });
    const runs = [...inflight.values()];
    const subs = { running: 0, checking: 0, review: 0, update: 0, wip: 0 };
    for (const i of items) if (i.sub) subs[i.sub]++;
    return {
      at: new Date(clock.now()).toISOString(),
      counts: { running: runs.length, runningAi: runs.filter((e) => e.runKind !== 'update-status').length, queuedRequests: d.dispatcher.list().filter((r) => r.status === 'queued').length, worklist: autoItems().length, parked: d.auto?.parked?.().length ?? 0, subs, groups },
      ...(global ? { hold: global } : {}),
      totals: queueTotals(items),
      items: items.slice(0, SNAPSHOT_ITEMS),
      sweepActive,
    };
}
