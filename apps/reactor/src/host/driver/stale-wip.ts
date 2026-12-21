/**
 * Takes the WIP label off a PR that nobody works on, with no AI: the label is older than 24 hours, the PR has no commit in 24 hours,
 * no run of Reactor holds it, and no agent session is on it. It reads the last board and makes one write for each PR.
 * @req FR:reactor/sweep-driver/stale.wip
 */
import type { QueueList } from '@xerilium/catalyst-queue/schema';

export const STALE_WIP_MS = 24 * 3_600_000;
/** The wait before the same PR is tried again. @req FR:reactor/sweep-driver/stale.wip.once */
const RETRY_MS = 3_600_000;

export interface StaleWipDeps {
  /** The last board read, with no new read. */
  board: () => QueueList | undefined;
  now: () => number;
  wipLabel: () => string;
  /** True while a run of Reactor holds the PR. */
  running: (key: string) => boolean;
  /** Removes the label through the safe write path. */
  drop: (key: string, label: string) => Promise<boolean>;
  record: (e: { key: string; kind: 'action'; action: 'wip'; what: string; outcome: 'done' | 'failed'; cause?: string }) => void;
}

export function createStaleWip(d: StaleWipDeps): { sweep(): Promise<string[]> } {
  const tried = new Map<string, number>();
  const old = (iso: string | undefined) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) && d.now() - t >= STALE_WIP_MS; };
  return {
    async sweep() {
      const out: string[] = [];
      for (const r of d.board()?.rows ?? []) {
        const x = r.detail;
        const key = `${r.repo}#${r.number}`;
        // Only the WIP of the owner's own PR: the label of another person's PR is theirs. @req FR:reactor/sweep-driver/stale.wip
        if (r.group !== 'my-wip' || !x?.wip || x.agent || !old(x.wipAt) || !old(x.headAt) || d.running(key)) continue;
        if (d.now() - (tried.get(key.toLowerCase()) ?? -Infinity) < RETRY_MS) continue;
        tried.set(key.toLowerCase(), d.now());
        const label = d.wipLabel();
        const hrs = (iso: string | undefined) => { const h = Math.floor((d.now() - Date.parse(iso ?? '')) / 3_600_000); return `${h} hour${h === 1 ? '' : 's'} ago`; };
        const what = `Removed the ${label} label: it was added ${hrs(x.wipAt)}, and the last commit was ${hrs(x.headAt)}`;
        try { await d.drop(key, label); out.push(key); d.record({ key, kind: 'action', action: 'wip', what, outcome: 'done' }); }
        catch (e) { d.record({ key, kind: 'action', action: 'wip', what, outcome: 'failed', cause: e instanceof Error ? e.message : String(e) }); }
      }
      return out;
    },
  };
}
