/**
 * Decisions Reactor raises on a PR: a Needs decision row that the owner answers with the normal action, never a question in a dialog.
 * The first kind is a repo whose `catalyst` command is not the Catalyst package: the owner's Assist ack runs an AI session that replaces it.
 * @req FR:reactor/sweep-driver/decision
 */
import { readJsonFile } from './atomic';
import { readFileSync } from 'node:fs';
import type { PrReport } from '@xerilium/catalyst-queue/schema';
import { actionSet, questionFromProse, type Answer, type QuestionSet } from '@xerilium/catalyst-queue/question';
import type { CtaAction } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';

export const DECISION_KINDS = ['wrong-catalyst', 'ai-question', 'credential', 'catalyst-build', 'old-catalyst', 'stray-comment', 'cloud-stopped', 'no-live-test', 'no-change'] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

/** The button of each fix that Reactor offers: these are actions, not questions. @req FR:reactor/sweep-driver/decision.cta */
const CTA: Partial<Record<DecisionKind, string>> = { credential: 'Sign in', 'old-catalyst': 'Update Catalyst', 'catalyst-build': 'Fix the build', 'wrong-catalyst': 'Fix the command', 'cloud-stopped': 'Run on this Mac', 'stray-comment': 'Post the result', 'no-live-test': 'Skip the live test' };

/** What each button does: the route the page calls, with the PR in the path. @req FR:reactor/sweep-driver/decision.cta.action */
export function ctaAction(kind: DecisionKind, key: string): CtaAction | undefined {
  const label = CTA[kind];
  if (!label) return undefined;
  const i = key.indexOf('#');
  const repo = key.slice(0, i);
  const path = `/api/actions/${repo}/${key.slice(i + 1)}`;
  if (kind === 'credential') return { kind: 'sign-in', label, route: { method: 'POST', path: '/api/driver/sign-in' }, link: 'settings:account' };
  if (kind === 'old-catalyst') return { kind: 'update-catalyst', label, route: { method: 'POST', path: '/api/catalyst/upgrade', body: { repo } } };
  if (kind === 'cloud-stopped') return { kind: 'run-local', label, route: { method: 'PUT', path, body: { kind: 'assist' } } };
  return { kind: 'fix-with-ai', label, route: { method: 'PUT', path, body: { kind: 'assist' } } };
}

export interface Decision {
  key: string;
  kind: DecisionKind;
  /** The task of the AI session that the owner's Assist runs, for a kind that fixes by AI. @req FR:reactor/sweep-driver/decision.fix */
  task?: string;
  /** The action that stopped, for `cloud-stopped`: Assist runs it again on this Mac. @req FR:reactor/sweep-driver/decision.cloud */
  work?: { kind: 'review' | 'sweep' | 'assist' | 'comment'; repoClass: 'catalyst' | 'other'; command?: string };
  /** The files that conflict, for a rebase conflict an earlier build raised as a decision, which the host turns into a resolve session. @req FR:reactor/sweep-driver/decision.rebase */
  files?: string[];
  at: string;
  /** The ask on the row, and what the agent proposes. */
  ask: string;
  problem: string;
  proposal: string;
  /** The ask tag, one to three words. */
  tag: string;
  /** The owner acked it: a run that replaces the package works on it now. */
  answered?: boolean;
  /** The structured question of the AI, with its state and draft. @req FR:reactor/decisions/format.raise */
  set?: QuestionSet;
}

/**
 * Every decision gets a structured set: a question of the AI from its text, any other from its own action as an option with its consequence.
 * @req FR:reactor/decisions/structured
 * @req FR:reactor/decisions/structured.actions
 */
export const withSet = <T extends { key: string; kind: string; problem: string; ask: string; proposal?: string; tag?: string; set?: QuestionSet }>(d: T): T => {
  if (d.set) return d;
  if (d.kind === 'ai-question') { const s = questionFromProse(d.key, d.problem || d.ask); return s ? { ...d, set: s } : d; }
  const action = d.kind === 'credential' ? 'settings' : 'assist';
  return { ...d, set: actionSet(d.key, { action, ask: d.ask, ...(d.problem ? { context: d.problem } : {}), doLabel: d.tag || d.ask, doConsequence: d.proposal || d.ask }) };
};

export interface Decisions {
  /** Raises or updates the decision of a PR; the same key never makes a second one. */
  raise(d: Omit<Decision, 'at' | 'answered'>): void;
  /** The decision of a PR that waits for the owner, or undefined. */
  open(key: string): Decision | undefined;
  /** The owner acked it: the row leaves Needs decision while the run works. */
  answer(key: string): void;
  /** The set with this id, and its PR key. @req FR:reactor/decisions/submit.@http.view */
  byId(id: string): { key: string; set: QuestionSet } | undefined;
  /** Saves the draft of a set. @req FR:reactor/decisions/draft.save */
  draft(id: string, answers: Answer[]): boolean;
  /** Closes a set with a state, and the comment of an answer. */
  close(id: string, state: 'answered' | 'dismissed', commentUrl?: string): boolean;
  /** The run failed: the decision waits for the owner again. */
  reopen(key: string): void;
  /** The run replaced the package: the decision is gone. */
  clear(key: string): void;
  list(): Decision[];
  /** The rebase-conflict decisions an earlier build saved, taken out of the store once: the host queues a resolve session for each. @req FR:reactor/sweep-driver/decision.rebase */
  takeLegacy(): Decision[];
  /** The decisions that wait, as reports the board reads. */
  reports(): Map<string, PrReport>;
}

const lc = (k: string) => k.toLowerCase();

/** The store of one file; none keeps the decisions in memory. */
export function createDecisions({ file, now = () => new Date() }: { file?: string; now?: () => Date } = {}): Decisions {
  const items = new Map<string, Decision>();
  const legacy: Decision[] = [];
  if (file) {
    try {
      const x = readJsonFile(file) as { decisions?: Decision[] };
      for (const d of x.decisions ?? []) {
        if (!d || typeof d.key !== 'string') continue;
        if ((d.kind as string) === 'rebase-conflict') legacy.push(d);
        else if ((DECISION_KINDS as readonly string[]).includes(d.kind)) items.set(lc(d.key), withSet(d));
      }
    } catch { /* no file yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, decisions: [...items.values()] }); } catch { /* the next change saves again */ } } };
  return {
    raise(d) {
      const had = items.get(lc(d.key));
      d = withSet(d);
      // The same set keeps its draft and state; a new set replaces the older one. @req FR:reactor/decisions/many.one
      const keep = had?.set && d.set && had.set.id === d.set.id ? { set: had.set } : {};
      items.set(lc(d.key), { ...d, ...keep, at: had?.at ?? now().toISOString(), ...(had?.answered && (!d.set || keep.set) ? { answered: true } : {}) });
      save();
    },
    byId(id) { for (const d of items.values()) if (d.set?.id === id) return { key: d.key, set: d.set }; return undefined; },
    draft(id, answers) { for (const d of items.values()) if (d.set?.id === id) { items.set(lc(d.key), { ...d, set: { ...d.set, draft: answers } }); save(); return true; } return false; },
    close(id, state, commentUrl) { for (const d of items.values()) if (d.set?.id === id) { items.set(lc(d.key), { ...d, answered: true, set: { ...d.set, state, answeredAt: now().toISOString(), ...(commentUrl ? { commentUrl } : {}), draft: undefined } }); save(); return true; } return false; },
    open: (key) => { const d = items.get(lc(key)); return d && !d.answered ? d : undefined; },
    answer(key) { const d = items.get(lc(key)); if (d) { items.set(lc(key), { ...d, answered: true }); save(); } },
    reopen(key) { const d = items.get(lc(key)); if (d) { const { answered: _a, ...rest } = d; items.set(lc(key), rest); save(); } },
    clear(key) { if (items.delete(lc(key))) save(); },
    list: () => [...items.values()],
    takeLegacy() { const out = legacy.splice(0); if (out.length) save(); return out; },
    reports() {
      const out = new Map<string, PrReport>();
      for (const d of items.values()) if (!d.answered) out.set(`https://github.com/${lc(d.key.slice(0, d.key.indexOf('#')))}/pull/${d.key.slice(d.key.indexOf('#') + 1)}`, { owner: 'me', state: 'escalated', verdict: 'escalate', group: 'decision', decisionKind: d.kind, ask: d.ask, problem: d.problem, proposal: d.proposal, tag: d.tag, ...(d.kind === 'ai-question' ? (d.set ? { question: d.set } : {}) : { cta: CTA[d.kind] ?? d.tag, ...(ctaAction(d.kind, d.key) ? { ctaAction: ctaAction(d.kind, d.key)! } : {}) }), pinned: true });
      return out;
    },
  };
}

const shared = new Map<string, Decisions>();
/** The one store of a host process, so the board read and the driver see the same decisions. */
export function decisionStore(env: NodeJS.ProcessEnv = process.env): Decisions {
  const file = env.REACTOR_DECISIONS_FILE || reactorPath('decisions.json');
  let s = shared.get(file);
  if (!s) { s = createDecisions({ file }); shared.set(file, s); }
  return s;
}
