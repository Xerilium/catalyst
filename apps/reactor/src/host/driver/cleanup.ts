/**
 * The stale queue cleanup: it removes the queued AI requests and saved comments that no longer apply. It reads the last board, the runs,
 * and, only to confirm a PR that left the board, the state of that one PR.
 */
import type { DispatchKind, QueueList, SavedActions } from '@xerilium/catalyst-queue/schema';
import { trim } from './memory';
import type { AgentDispatcher } from '../dispatch';
import { isActive, type Cleanup, type Run } from './types';

/** A request or a comment younger than this stays. @req FR:reactor/sweep-driver/clean.keep */
export const GRACE_MS = 120_000;
/** How long the state of one PR read from GitHub is kept. */
const STATE_MS = 10 * 60_000;

export type PrState = 'open' | 'merged' | 'closed';

export interface CleanerDeps {
  actions: { get(): SavedActions; clearAction(key: string): void; clearComment(key: string): void };
  dispatcher: Pick<AgentDispatcher, 'list' | 'cancel'>;
  runs: () => Run[];
  /** The last board read, with no new read; undefined before the first. */
  board: () => QueueList | undefined;
  /** The state of one PR; undefined when it cannot be read. */
  prState?: (key: string) => Promise<PrState | undefined>;
  /** The PR contexts to close once their PR is merged or closed. @req FR:reactor/sweep-driver/context.clean */
  contexts?: { keys(): string[]; close(key: string): Promise<boolean> };
  /** True while a decision waits on the PR, such as a failed pre-flight: its saved action stays so the owner's answer can run it. @req FR:reactor/sweep-driver/clean.held */
  held?: (key: string) => boolean;
  now?: () => number;
}

export interface Cleaner {
  /** Removes each request and comment that no longer applies, and answers what it removed. One sweep at a time. */
  sweep(): Promise<Cleanup[]>;
}

const DISPATCH: readonly string[] = ['review', 'sweep', 'assist', 'loop'];
const DONE_WORD: Record<string, string> = { review: 'Cleaned up: Already reviewed', sweep: 'Cleaned up: Already swept', assist: 'Cleaned up: Assist already ran' };
const BUSY = 'Cleaned up: An agent session already works on it';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const repoOf = (key: string) => key.slice(0, key.indexOf('#')).toLowerCase();
const numOf = (key: string) => Number(key.slice(key.indexOf('#') + 1));

interface Item { key: string; kind: string; at: string; source: 'action' | 'comment' | 'request' }

/**
 * @req FR:reactor/sweep-driver/clean.tick
 * @req FR:reactor/sweep-driver/clean.merged
 * @req FR:reactor/sweep-driver/clean.done
 * @req FR:reactor/sweep-driver/clean.busy
 * @req FR:reactor/sweep-driver/clean.keep
 * @req FR:reactor/sweep-driver/clean.failed
 * @req FR:reactor/sweep-driver/clean.held
 */
export function createCleaner(d: CleanerDeps): Cleaner {
  const now = d.now ?? Date.now;
  const states = new Map<string, { at: number; state: PrState | undefined }>();
  let going: Promise<Cleanup[]> | undefined;

  /** The PR state, read once in 10 minutes at most. */
  const stateOf = async (key: string): Promise<PrState | undefined> => {
    const k = key.toLowerCase();
    const hit = states.get(k);
    if (hit && now() - hit.at < STATE_MS) return hit.state;
    const state = await d.prState?.(key).catch(() => undefined);
    states.delete(k);
    states.set(k, { at: now(), state });
    // Only the last PRs keep their state. @req FR:reactor/sweep-driver/memory.caps
    trim(states, 2000);
    return state;
  };

  /** True when the last board read, newer than the item, read the PR's repo and lists no open PR of that number. */
  const leftBoard = (list: QueueList | undefined, it: Item): boolean => {
    if (!list || list.limitedUntil || !(Date.parse(list.at) > Date.parse(it.at))) return false;
    const repo = repoOf(it.key);
    const read = new Set([...(list.repos ?? []).map((r) => r.repo.toLowerCase()), ...list.rows.map((r) => r.repo.toLowerCase())]);
    if (!read.has(repo)) return false;
    const n = numOf(it.key);
    const open = list.rows.some((r) => r.repo.toLowerCase() === repo && r.number === n)
      || (list.hiddenPrs ?? []).some((h) => h.url.toLowerCase().endsWith(`/${repo}/pull/${n}`));
    return !open;
  };

  let requestsNow: ReturnType<AgentDispatcher['list']> = [];
  /** `failed` or `cancelled` when the last request of the action ended so and none is open; the request is of the action's own time or later. */
  const endedBad = (it: Item): 'failed' | 'cancelled' | undefined => {
    const mine = requestsNow.filter((r) => same(r.key, it.key) && r.kind === it.kind && Date.parse(r.at) >= Date.parse(it.at) - 5000);
    if (!mine.length || mine.some((r) => r.status === 'queued' || r.status === 'claimed')) return undefined;
    const last = mine[mine.length - 1]!;
    return last.status === 'failed' || last.status === 'cancelled' ? last.status : undefined;
  };

  const once = async (): Promise<Cleanup[]> => {
    const saved = d.actions.get();
    const requests = d.dispatcher.list();
    requestsNow = requests;
    const runs = d.runs();
    const list = d.board();
    const items: Item[] = [
      ...saved.actions.filter((a) => DISPATCH.includes(a.kind)).map((a) => ({ key: a.key, kind: a.kind, at: a.at, source: 'action' as const })),
      ...saved.comments.map((c) => ({ key: c.key, kind: 'comment', at: c.at, source: 'comment' as const })),
    ];
    // A queued request with no saved action, such as one an older build left.
    for (const r of requests) if (r.status === 'queued' && !items.some((i) => i.source === 'action' && same(i.key, r.key) && i.kind === r.kind)) items.push({ key: r.key, kind: r.kind, at: r.at, source: 'request' });

    const out: Cleanup[] = [];
    for (const it of items) {
      const at = Date.parse(it.at);
      // @req FR:reactor/sweep-driver/clean.keep
      if (!(now() - at >= GRACE_MS)) continue;
      const comment = it.source === 'comment';
      const ownRun = comment
        ? runs.some((r) => isActive(r) && r.request === `comment:${it.key}:${it.at}`)
        : requests.some((r) => same(r.key, it.key) && r.kind === it.kind && r.status === 'claimed');
      if (ownRun) continue;
      let reason: string | undefined;
      // @req FR:reactor/sweep-driver/clean.done
      if (!comment && runs.some((r) => same(r.key, it.key) && r.kind === it.kind && r.status === 'done' && Date.parse(r.endedAt ?? '') > at)) reason = DONE_WORD[it.kind];
      // A saved action whose request ended failed or cancelled, with no open request for it, waits for nothing. @req FR:reactor/sweep-driver/clean.failed
      else if (!comment && it.source === 'action' && endedBad(it) && !d.held?.(it.key)) reason = endedBad(it) === 'failed' ? 'Cleaned up: The request failed' : 'Cleaned up: The request was cancelled';
      // @req FR:reactor/sweep-driver/clean.busy
      else if (!comment && (runs.some((r) => same(r.key, it.key) && isActive(r) && r.kind !== it.kind)
        || list?.rows.some((r) => same(`${r.repo}#${r.number}`, it.key) && !!r.detail?.agent))) reason = BUSY;
      // @req FR:reactor/sweep-driver/clean.merged
      else if (leftBoard(list, it)) {
        const s = await stateOf(it.key);
        if (s === 'merged' || s === 'closed') reason = `Cleaned up: PR ${s}`;
      }
      if (!reason) continue;
      if (it.source === 'action') d.actions.clearAction(it.key);
      else if (comment) d.actions.clearComment(it.key);
      else d.dispatcher.cancel(it.key, it.kind as DispatchKind, { reason, by: 'system' });
      out.push({ at: new Date(now()).toISOString(), key: it.key, kind: it.kind, reason });
    }
    // A PR that left the board merged or closed: its context cache goes, and its comment says closed. @req FR:reactor/sweep-driver/context.clean @req FR:reactor/sweep-driver/context.history
    for (const key of d.contexts?.keys() ?? []) {
      if (!leftBoard(list, { key, kind: 'context', at: new Date(0).toISOString(), source: 'request' })) continue;
      const s = await stateOf(key);
      if (s !== 'merged' && s !== 'closed') continue;
      if (await d.contexts!.close(key).catch(() => false)) out.push({ at: new Date(now()).toISOString(), key, kind: 'context', reason: `Closed the PR context: PR ${s}` });
    }
    return out;
  };

  return {
    sweep() {
      going ??= once().finally(() => { going = undefined; });
      return going;
    },
  };
}
