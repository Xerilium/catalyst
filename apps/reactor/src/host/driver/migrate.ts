/**
 * The start-up removal of the actions an earlier Auto-sweep queued as requests. The log names each one; the owner's actions stay.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { DispatchRequest, PrAction } from '@xerilium/catalyst-queue/schema';

/** The most time between a logged Auto-sweep request and the saved action it wrote: both come from one call. */
export const MATCH_MS = 5_000;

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
  dispatcher: { list(): DispatchRequest[]; cancel(key: string, kind: DispatchRequest['kind'], why?: { reason?: string; by: import('../dispatch').EndedBy }): void };
  /** Copies the files before the first removal. A failed copy removes nothing. */
  backup: () => void;
}

export interface MigrateResult { actions: number; requests: number; /** The saved actions it left: the owner's, and any it could not match for sure. */ kept: number }

/**
 * Removes each saved action and each queued request that an earlier Auto-sweep queued, and keeps everything else.
 * @req FR:reactor/sweep-driver/auto.migrate
 * @req FR:reactor/sweep-driver/auto.migrate.match
 * @req FR:reactor/sweep-driver/auto.migrate.backup
 */
export function migrateAuto(d: MigrateDeps): MigrateResult {
  const saved = d.actions.get().actions;
  const logged = autoQueued(d.files);
  if (!logged.length) return { actions: 0, requests: 0, kept: saved.length };
  const lc = (k: string) => k.toLowerCase();
  const all = d.dispatcher.list();
  const byId = new Map(all.map((r) => [r.id, r]));
  const ids = new Set(logged.map((q) => q.request));
  const open = all.filter((r) => r.status === 'queued' || r.status === 'claimed');
  // An open request of the owner for the same PR and kind makes the entry ambiguous: a clear or a cancel would end it too.
  const ownerOpen = (key: string, kind: string) => open.some((o) => !ids.has(o.id) && lc(o.key) === lc(key) && o.kind === kind);
  const isAuto = (a: PrAction): boolean => {
    if (a.kind !== 'sweep' && a.kind !== 'review') return false;
    if (ownerOpen(a.key, a.kind)) return false;
    const at = Date.parse(a.at);
    return logged.some((q) => {
      const r = byId.get(q.request);
      return !!r && lc(q.key) === lc(a.key) && lc(r.key) === lc(a.key) && r.kind === a.kind && Math.abs(at - q.at) < MATCH_MS;
    });
  };
  const auto = saved.filter(isAuto);
  const cancel = open.filter((r) => ids.has(r.id) && !ownerOpen(r.key, r.kind) && !auto.some((a) => lc(a.key) === lc(r.key)));
  if (!auto.length && !cancel.length) return { actions: 0, requests: 0, kept: saved.length };
  d.backup();
  // Clearing the action also cancels its open request.
  for (const a of auto) d.actions.clearAction(a.key);
  for (const r of cancel) d.dispatcher.cancel(r.key, r.kind, { reason: 'A newer request replaced it.', by: 'superseded' });
  return { actions: auto.length, requests: cancel.length, kept: saved.length - auto.length };
}
