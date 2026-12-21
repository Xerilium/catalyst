/**
 * Queued for AI is the one home of all the work Reactor does or will do. This puts each PR Reactor holds there, with its subgroup,
 * and flags a Sweep in progress row that has no run of Reactor.
 * @req FR:reactor/queue/groups.pending.reactor
 * @req FR:reactor/queue/groups.pending.sub
 */
import { QUEUED_SUBS, type QueueList, type QueuedSub } from '@xerilium/catalyst-queue/schema';

/** One piece of work Reactor does or will do on a PR. */
export interface ReactorWork { key: string; sub: QueuedSub; kind?: string; why?: string }

export const WIP_NOTE = 'WIP label, no Reactor run';

/** A WIP label or an agent session with no work for this long is no work in progress. @req FR:reactor/queue/groups.pending.reactor */
const FRESH_MS = 24 * 3_600_000;

export function withReactorWork(list: QueueList, work: ReactorWork[], now: number = Date.now()): QueueList {
  // One subgroup for a PR: the first in the order of the subgroups wins.
  const best = new Map<string, ReactorWork>();
  for (const w of work) {
    const k = w.key.toLowerCase();
    const have = best.get(k);
    if (!have || QUEUED_SUBS.indexOf(w.sub) < QUEUED_SUBS.indexOf(have.sub)) best.set(k, w);
  }
  let changed = false;
  const rows = list.rows.map((r) => {
    const w = best.get(`${r.repo}#${r.number}`.toLowerCase());
    if (w) {
      changed = true;
      // Reactor's own agents add the WIP label. A live run shows in Running now only; held work on a WIP PR is a marker on the row.
      return { ...r, group: r.detail?.wip && w.sub !== 'running' ? r.group : 'pending' as const, detail: { ...(r.detail ?? {}), queued: { sub: w.sub, ...(w.kind ? { kind: w.kind } : {}), ...(w.why ? { why: w.why } : {}) } } as NonNullable<typeof r.detail> };
    }
    if (r.group === 'sweep-active') {
      const within = (iso: string | undefined) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) && now - t < FRESH_MS; };
      const d = r.detail;
      // Work in progress: a WIP label, fresh or stale (the host tracks and removes stale ones), or an agent session on a PR that moved lately.
      const fresh = !!d?.wip || (!!d?.agent && within(d.updatedAt));
      const note = d?.wip && !d.agent ? { wipNote: WIP_NOTE } : {};
      if (!fresh) { changed = true; return { ...r, group: 'sweep' as const, detail: { ...(d ?? {}), ...note } as NonNullable<typeof r.detail> }; }
      if (note.wipNote) { changed = true; return { ...r, detail: { ...(d ?? {}), ...note } as NonNullable<typeof r.detail> }; }
    }
    return r;
  });
  return changed ? { ...list, rows } : list;
}
