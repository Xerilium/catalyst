/**
 * The WIP label of a run: add it before an AI run, take it off when the run ends. State stays in the driver.
 * @req FR:reactor/sweep-driver/wip.start
 * @req FR:reactor/sweep-driver/wip.end
 */
import type { Work } from './executor';
import type { Registry } from './registry';
import type { Note } from './types';
import { prLabel } from '@xerilium/catalyst-queue/settings';
import { clip, type Entry } from './driver-support';
import { NO_LABEL_MS } from '../limits';
export { NO_LABEL_MS };

export interface WipDeps {
  d: { values: () => Record<string, string>; registry: Registry; wip?: { ensure(key: string): Promise<{ added: boolean }>; has?(key: string): Promise<boolean>; label(): string; drop(key: string): Promise<unknown>; create?(repo: string): Promise<void> } };
  log: (event: string, fields: Record<string, unknown>) => void;
  addNote: (n: Omit<Note, 'at'>) => void;
  /** A repo lacks the WIP label, so the owner can be offered to add it. */
  noLabel?: (repo: string) => void;
  /** The PR is another person's: a run on it reviews it. */
  reviewed?: (key: string) => boolean;
}


export function createWip({ d, log, addNote, noLabel, reviewed, now = Date.now }: WipDeps & { now?: () => number }) {
  /** The repos that have no WIP label: Reactor says so once and tries no more until the time passes. @req FR:reactor/sweep-driver/wip.nolabel */
  const missing = new Map<string, number>();
  const repoOf = (key: string) => key.slice(0, key.indexOf('#')).toLowerCase();
  const wipFailed = (key: string, what: string, x: unknown) => {
    const cause = clip(x instanceof Error ? x.message : String(x));
    // A WIP label step that failed is no notice: nothing for the owner to do, and the sweep takes the label off later. It stays in the log and in History. @req FR:reactor/sweep-driver/wip.stale
    log('driver.wip', { key, what, ...(cause ? { error: cause } : {}) });
    const pr = key.includes('#');
    addNote({ key, kind: 'action', action: 'wip', outcome: 'failed', level: 'warning', text: `${prLabel(key, d.values()['queue.names'])}: ${what} failed${cause ? `: ${cause}` : ''}`, ...(cause ? { cause } : {}), ...(pr ? { repo: key.slice(0, key.indexOf('#')), number: Number(key.slice(key.indexOf('#') + 1)) } : {}) });
  };

  /**
   * Adds the WIP label before an AI run. Answers true when the PR has the label and Reactor did not add it, so the run must not start.
   * A failed add never blocks the run.
   * @req FR:reactor/sweep-driver/wip.start
   * @req FR:reactor/sweep-driver/wip.held
   */
  const wipOn = async (w: Work, e: Entry): Promise<boolean> => {
    if (!d.wip || !w.key.includes('#')) return false;
    // The label says a PR is being changed: a review or a status update never adds it, but never runs on a PR that someone else holds with it. @req FR:reactor/sweep-driver/wip.start @req FR:reactor/sweep-driver/wip.held.status
    if (w.kind === 'update-status' || w.kind === 'review' || reviewed?.(w.key)) { try { return (await d.wip.has?.(w.key)) === true; } catch { return false; } }
    const gone = missing.get(repoOf(w.key));
    if (gone !== undefined && now() - gone < NO_LABEL_MS) return false;
    try {
      const r = await d.wip.ensure(w.key);
      if (!r.added) return true;
      d.registry.update(e.runId, { wip: d.wip.label() });
    } catch (x) {
      if (!/has no label/i.test(x instanceof Error ? x.message : String(x))) { wipFailed(w.key, `Adding the ${d.wip.label()} label`, x); return false; }
      // No label stops nothing, so it is information, not a failure. @req FR:reactor/sweep-driver/wip.nolabel
      const repo = w.key.slice(0, w.key.indexOf('#'));
      missing.set(repoOf(w.key), now());
      noLabel?.(repo);
      log('driver.wip', { key: w.key, what: 'no label' });
      addNote({ key: w.key, kind: 'action', action: 'wip', outcome: 'done', level: 'info', repo, text: `${prLabel(repo, d.values()['queue.names'])} has no “${d.wip.label()}” label to tell other AI sessions to leave a PR alone. Reactor works without it.` });
    }
    return false;
  };

  /**
   * Takes the WIP label off when this run added it and no other run of Reactor is live on the PR; another live run takes the label over.
   * A failed removal keeps the record, so the next start tries again.
   * @req FR:reactor/sweep-driver/wip.end
   * @req FR:reactor/sweep-driver/wip.survive
   */
  const wipOff = async (runId: string): Promise<void> => {
    const r = d.registry.get(runId);
    if (!d.wip || !r?.wip) return;
    const other = d.registry.active().find((x) => x.id !== runId && x.kind !== 'server' && x.key.toLowerCase() === r.key.toLowerCase());
    if (other) { d.registry.update(other.id, { wip: r.wip }); d.registry.update(runId, { wip: '' }); return; }
    try { await d.wip.drop(r.key); d.registry.update(runId, { wip: '' }); } catch (x) { wipFailed(r.key, `Removing the ${r.wip} label`, x); }
  };
  return { wipFailed, wipOn, wipOff, /** The label is there now: the next run adds it. */ found: (repo: string) => { missing.delete(repo.toLowerCase()); } };
}
