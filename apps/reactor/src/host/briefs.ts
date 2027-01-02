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
  dispatch: (i: { key: string; kind: 'review'; repoClass: 'catalyst' | 'other'; command?: string; lean: true; origin?: 'brief' }) => void;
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
      // A PR with no brief is work of the AI, so Focus does not list it yet. Rank it as the card it becomes, with its brief in place.
      const wait = new Map(d.rows().filter((r) => r.detail?.preparing).map((r) => [`${r.repo}#${r.number}`, r]));
      const ranked = [...wait.values()].map((r) => ({ ...r, detail: { ...r.detail, preparing: false, brief: r.detail?.brief ?? 'pending' } }) as QueueRow);
      const next = focusQueue(ranked, { now: d.now() }).slice(0, BRIEF_CARDS).map((c) => wait.get(`${c.row.repo}#${c.row.number}`)!);
      for (const r of next) {
        const key = `${r.repo}#${r.number}`;
        if (!r.detail?.preparing || asked.get(key.toLowerCase()) === briefFp(r)) continue;
        try {
          const p = await d.plan(key, 'review');
          d.dispatch({ key, kind: 'review', repoClass: p.repoClass, ...(p.command ? { command: p.command } : {}), lean: true, origin: 'brief' });
          asked.set(key.toLowerCase(), briefFp(r));
          d.log('driver.brief', { key });
        } catch (e) { d.log('driver.failure', { key, error: e instanceof Error ? e.message : String(e) }); }
      }
      keep();
    },
  };
}
