/**
 * The start-up removal of the actions an earlier Auto-sweep queued as requests. The log names each one; the owner's actions stay.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { DispatchRequest, PrAction } from '@xerilium/catalyst-queue/schema';

/** The most time between a logged Auto-sweep request and the saved action it wrote. */
export const MATCH_MS = 60_000;

/** One request an earlier Auto-sweep queued, as its log names it. */
interface Queued { at: number; key: string; request: string }

/** The requests an earlier Auto-sweep queued, from the log and its older files. */
export function autoQueued(files: string[]): Queued[] {
  const out: Queued[] = [];
  for (const f of files) {
    if (!existsSync(f)) continue;
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.includes('"driver.auto"')) continue;
      try {
        const j = JSON.parse(line) as { at?: unknown; event?: unknown; key?: unknown; request?: unknown };
        if (j.event === 'driver.auto' && typeof j.key === 'string' && typeof j.request === 'string' && typeof j.at === 'string') out.push({ at: Date.parse(j.at), key: j.key, request: j.request });
      } catch { /* a cut line */ }
    }
  }
  return out;
}

export interface MigrateDeps {
  /** The log file and its older files. */
  files: string[];
  actions: { get(): { actions: PrAction[] }; clearAction(key: string): void };
  dispatcher: { list(): DispatchRequest[]; cancel(key: string, kind: DispatchRequest['kind']): void };
}

/**
 * Removes each saved action and each queued request that an earlier Auto-sweep queued. A saved action counts as one when the log
 * names a request for its PR less than a minute before it; any other saved action is the owner's and stays.
 * @req FR:reactor/sweep-driver/auto.migrate
 */
export function migrateAuto(d: MigrateDeps): { actions: number; requests: number } {
  const logged = autoQueued(d.files);
  if (!logged.length) return { actions: 0, requests: 0 };
  const lc = (k: string) => k.toLowerCase();
  let actions = 0;
  for (const a of d.actions.get().actions) {
    if (a.kind !== 'sweep' && a.kind !== 'review') continue;
    const at = Date.parse(a.at);
    if (!logged.some((q) => lc(q.key) === lc(a.key) && at >= q.at - 1000 && at - q.at <= MATCH_MS)) continue;
    // Clearing the action also cancels its open request.
    d.actions.clearAction(a.key);
    actions++;
  }
  const ids = new Set(logged.map((q) => q.request));
  let requests = 0;
  const open = d.dispatcher.list().filter((r) => r.status === 'queued' || r.status === 'claimed');
  for (const r of open) {
    // A cancel ends every open request of the PR and kind, so it runs only when the owner has none of them.
    if (!ids.has(r.id) || open.some((o) => !ids.has(o.id) && lc(o.key) === lc(r.key) && o.kind === r.kind)) continue;
    d.dispatcher.cancel(r.key, r.kind);
    requests++;
  }
  return { actions, requests };
}
