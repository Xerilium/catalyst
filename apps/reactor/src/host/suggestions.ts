/**
 * The suggestions from GitHub facts, and the dismissals of the owner. They stay apart from the suggested tasks of AI sessions,
 * so none reaches a PR context, an agent, a chat, or a notice. Nothing here writes to GitHub.
 * @req FR:reactor/followups/facts.readonly
 * @req FR:reactor/followups/facts.review.private
 */
import { existsSync } from 'node:fs';
import type { QueueFacts } from '@xerilium/catalyst-queue/schema';
import { milestoneSuggestions, reviewSuggestions, type MilestoneFacts, type Suggestion } from '@xerilium/catalyst-queue/suggestions';
import { writeAtomic } from './actions';
import { readJsonFile } from './atomic';
import type { DriverRoutes } from './driver/routes';
import { readJsonObject, sendJson } from './http';
import { HOUR_MS } from './limits';

export interface SuggestionDeps {
  file: string;
  now?: () => number;
  /** The known repos of Reactor. */
  repos: () => string[];
  /** The PR facts of the last read that the owner did not exclude. */
  facts: () => readonly QueueFacts[];
  milestones: (repos: string[]) => Promise<Map<string, MilestoneFacts[]>>;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

export interface Suggestions {
  list(): Promise<Suggestion[]>;
  /** False when no such suggestion is listed. */
  dismiss(id: string): boolean;
}

export function createSuggestions(d: SuggestionDeps): Suggestions {
  const now = d.now ?? Date.now;
  /** The facts each dismissal saw, by id. */
  const dismissed = new Map<string, string>();
  try {
    if (existsSync(d.file)) for (const [id, facts] of Object.entries((readJsonFile(d.file) as { dismissed?: Record<string, unknown> }).dismissed ?? {})) if (typeof facts === 'string') dismissed.set(id, facts);
  } catch { /* an unreadable file starts with none */ }
  let milestones = new Map<string, MilestoneFacts[]>();
  let readAt: number | undefined;
  let reading: Promise<void> | undefined;
  let listed: Suggestion[] = [];

  /** @req FR:reactor/followups/facts.milestone.read */
  const read = async (): Promise<void> => {
    const repos = d.repos();
    // No repo is known before the first read of the queue, so the next look asks again.
    if (!repos.length) return;
    readAt = now();
    try { milestones = await d.milestones(repos); }
    catch (e) { d.log?.('suggestions.milestones', { error: e instanceof Error ? e.message : String(e) }); }
  };

  return {
    async list() {
      if (readAt === undefined || now() - readAt >= HOUR_MS) reading ??= read().finally(() => { reading = undefined; });
      await reading;
      const date = new Date(now());
      const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      listed = [...reviewSuggestions(d.facts()), ...[...milestones].flatMap(([repo, list]) => milestoneSuggestions(repo, list, today))];
      // @req FR:reactor/followups/facts.dismiss
      return listed.filter((s) => dismissed.get(s.id) !== s.facts);
    },
    dismiss(id) {
      const found = listed.find((s) => s.id === id);
      if (!found) return false;
      dismissed.set(id, found.facts);
      writeAtomic(d.file, { v: 1, dismissed: Object.fromEntries(dismissed) });
      return true;
    },
  };
}

/** Under `/api/driver/suggestions`. The host handler checks the origin before it calls these. */
const BASE = '/api/driver/suggestions';

export function createSuggestionRoutes(s: Suggestions): DriverRoutes {
  return {
    async handle(req, res, path) {
      if (path !== BASE && path !== `${BASE}/dismiss`) return false;
      const method = path === BASE ? 'GET' : 'POST';
      if ((req.method ?? 'GET') !== method) sendJson(res, 405, { message: 'Method not allowed.' });
      else if (path === BASE) sendJson(res, 200, { items: await s.list() });
      else if (s.dismiss(String((await readJsonObject(req)).id ?? ''))) sendJson(res, 200, {});
      else sendJson(res, 404, { message: 'That suggestion is gone.' });
      return true;
    },
  };
}
