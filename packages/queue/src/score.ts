/**
 * The priority score of the queue: one order for the groups, the ranked list, and the sweep. Pure; facts only, never an AI answer.
 */
import { importanceOf, openThreadsOf } from './board';
import type { PrPolicy } from './policy';
import type { QueueFacts } from './schema';
import { rankWords } from './strings';

export type GateSide = 'own' | 'other';
export interface Gate { id: string; side: GateSide; unmet: (pr: QueueFacts, user: string, waits: number) => boolean }

const asksChanges = (pr: QueueFacts): boolean => {
  const latest = new Map<string, string>();
  for (const v of pr.reviews) if (v.state !== 'COMMENTED' && v.state !== 'PENDING') latest.set(v.author.toLowerCase(), v.state);
  return pr.reviewDecision === 'CHANGES_REQUESTED' || [...latest.values()].includes('CHANGES_REQUESTED');
};

/**
 * Each gate, on one side: `own` is what the owner or the AI can fix; `other` waits on others.
 * @req FR:reactor/queue/list.rank.gates
 * @req FR:reactor/queue/list.rank.facts
 */
export const GATES: readonly Gate[] = [
  { id: 'conflict', side: 'own', unmet: (pr) => pr.mergeable === 'CONFLICTING' },
  { id: 'failed-check', side: 'own', unmet: (pr) => pr.checks.some((c) => c.state === 'fail' || c.state === 'action') },
  { id: 'draft', side: 'own', unmet: (pr) => pr.draft },
  { id: 'threads', side: 'own', unmet: (pr, user) => openThreadsOf(pr, user).length > 0 },
  { id: 'changes', side: 'own', unmet: asksChanges },
  { id: 'running-check', side: 'other', unmet: (pr) => pr.checks.some((c) => c.state === 'pending') },
  { id: 'approval', side: 'other', unmet: (pr) => pr.reviewDecision === 'REVIEW_REQUIRED' },
  { id: 'dependency', side: 'other', unmet: (_pr, _user, waits) => waits > 0 },
];

/** 99 minus the percent of the gates of a side that are unmet, never below 0. @req FR:reactor/queue/list.rank.readiness */
export function readinessOf(pr: QueueFacts, user: string, waits: number, side: GateSide): { score: number; unmet: number } {
  const gates = GATES.filter((g) => g.side === side);
  const unmet = gates.filter((g) => g.unmet(pr, user, waits)).length;
  return { score: Math.max(0, 99 - Math.round((100 * unmet) / gates.length)), unmet };
}

/** The place of a milestone: listed, then by due date and version name, then none. @req FR:reactor/queue/list.rank.milestone */
function milestoneKey(pr: QueueFacts, p: PrPolicy): (number | string)[] {
  const m = pr.milestone;
  if (!m) return [2, 0, '', ''];
  const repo = pr.repo.toLowerCase();
  const name = m.name.toLowerCase();
  const at = p.releases.findIndex((e) => {
    const i = e.indexOf('=');
    const r = e.slice(0, Math.max(0, i)).trim().toLowerCase();
    return e.slice(i + 1).trim().toLowerCase() === name && (!r || r === repo || r === repo.split('/')[1]);
  });
  // The day only: repos set different hours for one release date.
  return at >= 0 ? [0, at, '', ''] : [1, 0, m.dueOn?.slice(0, 10) || '9999', name];
}

const IMPORTANCE = ['blocker', 'priority', 'stretch'] as const;

// One collator: building one for each compare costs more than the whole build. @req NFR:reactor/queue/perf.build
const names = new Intl.Collator('en', { numeric: true });
const cmp = (a: (number | string)[], b: (number | string)[]): number => {
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    const d = typeof x === 'string' || typeof y === 'string' ? names.compare(String(x), String(y)) : x === y ? 0 : x < y ? -1 : 1;
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
};

export interface ScoreInput {
  facts: readonly QueueFacts[];
  policy: PrPolicy;
  user: string;
  /** The PRs each PR waits on, by url. */
  waitsOn: ReadonlyMap<string, readonly QueueFacts[]>;
  /** Owner minutes of the next action, by url; a PR with no row has none. */
  minutes: ReadonlyMap<string, number>;
}

/**
 * The place of each PR in score order (1 first), and the words that say why.
 * A PR others wait on takes the best key of all it blocks, and then sorts above them: it blocks more PRs than any of them does.
 * A cycle gives each of its PRs the same key and count, so the url orders them.
 * @req FR:reactor/queue/list.rank.parts
 * @req FR:reactor/queue/list.rank.importance
 * @req FR:reactor/queue/list.rank.time
 * @req FR:reactor/queue/list.rank.age
 * @req FR:reactor/queue/list.rank.inherit
 * @req FR:reactor/queue/list.rank.inherit.above
 * @req FR:reactor/queue/list.rank.inherit.cycle
 */
export function rankPrs(i: ScoreInput): Map<string, { rank: number; why: string }> {
  const nodes = new Map(i.facts.map((pr) => {
    const waits = i.waitsOn.get(pr.url)?.length ?? 0;
    const mine = readinessOf(pr, i.user, waits, 'own');
    const other = readinessOf(pr, i.user, waits, 'other');
    const imp = importanceOf(pr);
    const minutes = i.minutes.get(pr.url);
    const key = [...milestoneKey(pr, i.policy), imp ? IMPORTANCE.indexOf(imp) : IMPORTANCE.length, -mine.score, -other.score, minutes ?? Number.MAX_SAFE_INTEGER, Date.parse(pr.createdAt) || 0, pr.url.toLowerCase()];
    return [pr.url, { pr, key, imp, minutes, fix: mine.unmet, held: other.unmet }] as const;
  }));
  const blocks = new Map<string, string[]>();
  for (const [url, list] of i.waitsOn) {
    if (!nodes.has(url)) continue;
    for (const b of list) blocks.set(b.url, [...(blocks.get(b.url) ?? []), url]);
  }
  const scored = [...nodes].map(([url, own]) => {
    const seen = new Set([url]);
    let best = own;
    for (const next of seen) {
      for (const child of blocks.get(next) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        const c = nodes.get(child)!;
        if (cmp(c.key, best.key) < 0) best = c;
      }
    }
    return { url, own, best, unblocks: seen.size - 1 };
  });
  scored.sort((a, b) => cmp(a.best.key, b.best.key) || b.unblocks - a.unblocks || a.url.localeCompare(b.url));
  return new Map(scored.map((s, n) => [s.url, {
    rank: n + 1,
    why: rankWords({ milestone: s.best.pr.milestone?.name, importance: s.best.imp, unblocks: s.unblocks, fix: s.own.fix, held: s.own.held, minutes: s.own.minutes }),
  }]));
}
