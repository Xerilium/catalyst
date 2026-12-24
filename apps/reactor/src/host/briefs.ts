/**
 * The lazy review brief: one lean AI review for each of the next three Focus cards that has no brief, once for each head commit and last comment.
 * @req FR:reactor/sweep-driver/brief.lazy
 * @req FR:reactor/sweep-driver/brief.cache
 */
import { readJsonFile } from './atomic';
import { readFileSync } from 'node:fs';
import { focusQueue } from '@xerilium/catalyst-queue/focus';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from './actions';

export const BRIEF_CARDS = 3;

export interface BriefDeps {
  file?: string;
  rows: () => QueueRow[];
  now: () => number;
  plan: (key: string, kind: 'review') => Promise<{ repoClass: 'catalyst' | 'other'; command?: string }>;
  dispatch: (i: { key: string; kind: 'review'; repoClass: 'catalyst' | 'other'; command?: string; lean: true }) => void;
  log: (event: string, fields: Record<string, unknown>) => void;
}

/** What the PR showed when the brief was asked: the head commit and the last comment. */
export const briefFp = (r: QueueRow): string => `${r.detail?.head ?? ''}|${r.detail?.talk ?? 0}`;

export function createBriefs(d: BriefDeps) {
  const asked = new Map<string, string>();
  if (d.file) { try { for (const [k, v] of Object.entries(readJsonFile(d.file) as Record<string, string>)) asked.set(k, v); } catch { /* none yet */ } }
  const keep = () => { if (d.file) try { writeAtomic(d.file, Object.fromEntries(asked)); } catch (e) { d.log('driver.failure', { error: e instanceof Error ? e.message : String(e) }); } };
  return {
    async run(): Promise<void> {
      const next = focusQueue(d.rows(), { now: d.now() }).slice(0, BRIEF_CARDS).map((c) => c.row);
      for (const r of next) {
        const key = `${r.repo}#${r.number}`;
        if (!r.detail?.preparing || asked.get(key.toLowerCase()) === briefFp(r)) continue;
        try {
          const p = await d.plan(key, 'review');
          d.dispatch({ key, kind: 'review', repoClass: p.repoClass, ...(p.command ? { command: p.command } : {}), lean: true });
          asked.set(key.toLowerCase(), briefFp(r));
          d.log('driver.brief', { key });
        } catch (e) { d.log('driver.failure', { key, error: e instanceof Error ? e.message : String(e) }); }
      }
      keep();
    },
  };
}
