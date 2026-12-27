/**
 * The PR-to-PR dependencies of the owner's PRs: which PR waits on which. Reactor only reads them, from GitHub's native list, the PR body, and the AI pass on a changed report; it never writes one.
 * @req FR:reactor/sweep-driver/depends
 */
import { prRef } from '@xerilium/catalyst-queue/prRef';
import type { QueueFacts } from '@xerilium/catalyst-queue/schema';
import { bodyBlockers, type BlockedBy } from '@xerilium/catalyst-queue/blocked';
import type { HistoryEntry } from './types';

export interface DependentsDeps {
  facts: () => QueueFacts[];
  /** The native blocked-by list of one PR; one REST read. */
  native: (repo: string, n: number) => Promise<BlockedBy[]>;
  /** Whether a PR is still open: on the board, else one read, kept. */
  open: (repo: string, n: number) => Promise<boolean | undefined>;
  /** A PR whose blocker is gone is queued at once. */
  requeue: (key: string) => void;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
}

/** The native list of a PR is read again after this long, and at most this many are read in one pass. */
// @req FR:reactor/sweep-driver/depends.read
export const NATIVE_FRESH_MS = 10 * 60_000;
export const NATIVE_PER_PASS = 5;

const lc = (s: string) => s.toLowerCase();

export function createDependents(d: DependentsDeps) {
  /** The PRs a PR waits on, with the source of each. */
  const by = new Map<string, BlockedBy[]>();
  const nativeAt = new Map<string, number>();
  const nativeList = new Map<string, BlockedBy[]>();
  const ai = new Map<string, BlockedBy[]>();
  const openNow = new Map<string, boolean>();
  const keyOf = (b: { repo: string; number: number }) => `${lc(b.repo)}#${b.number}`;
  /** A PR is a candidate when something holds it that a person may know the reason of: open threads or a change request. */
  const held = (p: QueueFacts) => (p.threads ?? []).some((t) => !t.resolved) || p.reviews.some((v) => v.state === 'CHANGES_REQUESTED');
  const merge = (a: BlockedBy[], b: BlockedBy[]) => { const out = [...a]; for (const x of b) if (!out.some((y) => keyOf(y) === keyOf(x))) out.push(x); return out; };

  return {
    /** The AI pass names the PRs a report waits on. @req FR:reactor/sweep-driver/depends.ai */
    fromAi(key: string, refs: { repo: string; number: number }[]): void {
      if (refs.length) ai.set(lc(key), refs.map((r) => ({ repo: lc(r.repo), number: r.number, source: 'ai' as const }))); else ai.delete(lc(key));
    },
    /** One pass: the body lines of each PR (no call), the native list of a held PR (bounded), then the blockers that merged or closed. */
    async tick(record: (e: HistoryEntry) => void): Promise<void> {
      let reads = 0;
      const next = new Map<string, BlockedBy[]>();
      for (const p of d.facts()) {
        const key = `${p.repo}#${p.number}`;
        let list = bodyBlockers(p.body, p.repo, p.number);
        if (held(p)) {
          const at = nativeAt.get(lc(key));
          if ((at === undefined || d.now() - at >= NATIVE_FRESH_MS) && reads < NATIVE_PER_PASS) {
            reads++;
            nativeAt.set(lc(key), d.now());
            try { nativeList.set(lc(key), await d.native(p.repo, p.number)); } catch (e) { d.log('driver.depends', { key, error: e instanceof Error ? e.message : String(e) }); }
          }
          list = merge(nativeList.get(lc(key)) ?? [], list);
        }
        list = merge(list, ai.get(lc(key)) ?? []);
        if (list.length) next.set(lc(key), list);
      }
      // A blocker that merged or closed clears the wait, and the PR is queued at once.
      for (const [k, list] of next) {
        const live: BlockedBy[] = [];
        for (const b of list) {
          const o = d.facts().some((f) => lc(`${f.repo}#${f.number}`) === keyOf(b)) ? true : await d.open(b.repo, b.number);
          openNow.set(keyOf(b), o !== false);
          if (o !== false) live.push(b);
        }
        if (live.length) next.set(k, live); else next.delete(k);
      }
      for (const [k, before] of by) {
        // @req FR:reactor/sweep-driver/depends.cycle
        const now = next.get(k) ?? [];
        if (before.length && now.length < before.length && !now.length) {
          d.requeue(k);
          record({ key: k, kind: 'check', action: 'depends', what: `Queued: ${before.map((b) => `PR ${b.number}`).join(', ')} merged or closed`, outcome: 'done' });
        }
      }
      by.clear();
      // A cycle waits on nothing: both sides are ignored, with one log line.
      for (const [k, list] of next) {
        const cyc = list.filter((b) => (next.get(keyOf(b)) ?? []).some((x) => keyOf(x) === k));
        if (cyc.length) { d.log('driver.depends.cycle', { key: k, with: cyc.map(keyOf) }); const rest = list.filter((b) => !cyc.includes(b)); if (rest.length) by.set(k, rest); } else by.set(k, list);
      }
    },
    /** The gate of a PR that waits on another: `PR 57`, named, or undefined. */
    gateOf(key: string): string | undefined {
      const list = by.get(lc(key));
      if (!list?.length) return undefined;
      const self = lc(key.slice(0, key.indexOf('#')));
      return `PR ${list.map((b) => (lc(b.repo) === self ? String(b.number) : prRef(b.repo, b.number))).join(', ')}`;
    },
    /** The PRs that wait on this one, for the boost: `Unblocks PR 32`. */
    unblocks(key: string): string[] {
      const out: string[] = [];
      const self = lc(key);
      for (const [k, list] of by) if (list.some((b) => keyOf(b) === self)) out.push(k);
      return out;
    },
  };
}
