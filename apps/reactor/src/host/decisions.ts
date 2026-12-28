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
import type { Blocker } from './driver/blocker';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';

export const DECISION_KINDS = ['wrong-catalyst', 'ai-question', 'credential', 'catalyst-build', 'old-catalyst', 'stray-comment', 'run-blocked', 'no-live-test', 'no-change', 'stale-pin'] as const;
/** The kinds a button alone fixes: no question and no reply. @req FR:reactor/decisions/structured.actions.button */
const BUTTON_ONLY: ReadonlySet<string> = new Set(['credential', 'stale-pin', 'run-blocked']);
export type DecisionKind = (typeof DECISION_KINDS)[number];

/** The button of each fix that Reactor offers: these are actions, not questions. @req FR:reactor/sweep-driver/decision.cta */
const CTA: Partial<Record<DecisionKind, string>> = { credential: 'Retry', 'stale-pin': 'Update the PR', 'old-catalyst': 'Update Catalyst', 'catalyst-build': 'Fix the build', 'wrong-catalyst': 'Fix the command', 'stray-comment': 'Post the result', 'no-live-test': 'Skip the live test' };

/** What each button does: the route the page calls, with the PR in the path. @req FR:reactor/sweep-driver/decision.cta.action */
export function ctaAction(kind: DecisionKind, key: string, more: { blocker?: Blocker; session?: string } = {}): CtaAction | undefined {
  const i = key.indexOf('#');
  const repo = key.slice(0, i);
  const path = `/api/actions/${repo}/${key.slice(i + 1)}`;
  // One action for each blocker, and never an offer to run elsewhere unless the run needs this Mac. @req FR:reactor/sweep-driver/decision.cloud
  if (kind === 'run-blocked') {
    if (more.blocker?.type === 'needs-local') return { kind: 'run-local', label: 'Run on this Mac', route: { method: 'PUT', path, body: { kind: 'assist' } } };
    if (more.blocker?.type === 'needs-owner') return { kind: 'retry', label: 'Retry', route: { method: 'POST', path: '/api/driver/blocked/retry', body: { key } } };
    return more.session ? { kind: 'open-session', label: 'Open session', url: more.session } : { kind: 'open-pr', label: 'Open PR', link: 'pr' };
  }
  const label = CTA[kind];
  if (!label) return undefined;
  // @req FR:reactor/sweep-driver/decision.retry
  if (kind === 'credential') return { kind: 'retry', label, route: { method: 'POST', path: '/api/driver/status/retry', body: { key } } };
  if (kind === 'old-catalyst') return { kind: 'update-catalyst', label, route: { method: 'POST', path: '/api/catalyst/upgrade', body: { repo } } };
  return { kind: 'fix-with-ai', label, route: { method: 'PUT', path, body: { kind: 'assist' } } };
}

/** A text that says nothing: a bare token, or the state of the PR where a button belongs. */
const BARE = /^(escalate|escalated|ok|okay|nothing changed|decision|attention|yes|no|n\/a|none|blocked|waiting)\.?$/i;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
/** A button starts with a verb and is no state. */
const isAction = (s: string) => /^[A-Z][a-z]+\b/.test(s.trim()) && !BARE.test(s.trim());
/** The PR in the words of its ask, or its key. */
const subjectOf = (d: { key: string; ask: string }) => /^Decide what (.+) needs$/.exec(d.ask.trim())?.[1] ?? d.key;

/**
 * The quality of a decision: a concrete question, a cause with evidence, and at least two buttons that start with a verb. Answers what fails, in words.
 * @req FR:reactor/decisions/quality
 */
export function decisionGate(d: { key: string; ask: string; problem: string; tag?: string; actions?: string[] }): string[] {
  const fails: string[] = [];
  if (!/\?\s*$/.test(d.ask.trim()) || BARE.test(d.ask.trim().replace(/\?$/, '')) || words(d.ask) < 4) fails.push('no concrete question');
  if (words(d.problem) < 6 || BARE.test(d.problem.trim())) fails.push('no cause with evidence');
  if ((d.actions ?? []).filter(isAction).length < 2) fails.push('fewer than two actions that start with a verb');
  if (d.tag && BARE.test(d.tag.trim())) fails.push('the button text is a state');
  return fails;
}

/** The plain actions of a kind, built from facts only. */
const PLAIN_ACTIONS: Record<string, string[]> = { 'no-change': ['Open the PR', 'Run Assist on it'], 'ai-question': ['Answer the question', 'Open the PR'], credential: ['Sign in again', 'Open the PR'], 'old-catalyst': ['Update Catalyst', 'Open the PR'], 'wrong-catalyst': ['Fix the command', 'Open the PR'] };

/**
 * Repairs a decision that fails the gate from its own facts: a question, the two plain actions, and a button text that is an action. It keeps the answer state.
 * @req FR:reactor/decisions/quality.repair
 */
export function mend<T extends { key: string; kind: string; ask: string; problem: string; tag?: string; actions?: string[]; proposal?: string }>(d: T): T {
  const fails = decisionGate(d);
  if (!fails.length || BUTTON_ONLY.has(d.kind)) return d;
  const subject = subjectOf(d);
  let ask = d.ask.trim();
  if (fails.includes('no concrete question')) {
    const cause = d.problem.replace(/^Autopilot ran and changed nothing:\s*/i, '').replace(/\.$/, '');
    ask = d.kind === 'no-change' ? `What should happen with ${subject}, since ${cause || 'nothing changed'}?` : words(ask) >= 3 && !BARE.test(ask) ? `${ask.replace(/[.:]$/, '')}?` : `What should happen with ${subject}?`;
  }
  const actions = (d.actions ?? []).filter(isAction).length >= 2 ? d.actions! : [...(d.actions ?? []).filter(isAction), ...(PLAIN_ACTIONS[d.kind] ?? ['Open the PR', 'Run Assist on it']).filter((a) => !(d.actions ?? []).includes(a))].slice(0, 4);
  const tag = d.tag && !BARE.test(d.tag.trim()) ? d.tag : actions[0]!;
  return { ...d, ask, actions, tag };
}

export interface Decision {
  key: string;
  kind: DecisionKind;
  /** The task of the AI session that the owner's Assist runs, for a kind that fixes by AI. @req FR:reactor/sweep-driver/decision.fix */
  task?: string;
  /** What stops a `run-blocked` row, and the session of the run. @req FR:reactor/sweep-driver/run.blocker */
  blocker?: Blocker;
  session?: string;
  /** The action that stopped, for `run-blocked`, so it can run again. @req FR:reactor/sweep-driver/decision.cloud */
  work?: { kind: 'review' | 'sweep' | 'assist' | 'comment'; repoClass: 'catalyst' | 'other'; command?: string };
  /** The Loop that asked this question: the answer starts a fresh loop with the same command and chain. @req FR:reactor/actions/loop.resume */
  loop?: { command?: string; repoClass: 'catalyst' | 'other'; then?: 'autopilot' };
  /** The files that conflict, for a rebase conflict an earlier build raised as a decision, which the host turns into a resolve session. @req FR:reactor/sweep-driver/decision.rebase */
  files?: string[];
  at: string;
  /** The ask on the row, and what the agent proposes. */
  ask: string;
  problem: string;
  proposal: string;
  /** The ask tag, one to three words. */
  tag: string;
  /** The buttons that answer it, each starting with a verb. @req FR:reactor/decisions/quality */
  actions?: string[];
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
  if (d.set || BUTTON_ONLY.has(d.kind)) return d;
  if (d.kind === 'ai-question') { const s = questionFromProse(d.key, d.problem || d.ask); return s ? { ...d, set: s } : d; }
  // @req FR:reactor/decisions/structured.actions.assist
  return { ...d, set: actionSet(d.key, { action: 'assist', ask: d.ask, ...(d.problem ? { context: d.problem } : {}), doLabel: d.tag || d.ask, doConsequence: d.proposal || d.ask }) };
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
        // A row of the older rule, which took a 404 for a denial, leaves. @req FR:reactor/sweep-driver/decision.credential
        else if (d.kind === 'credential' && d.problem?.includes('Reactor signs in with the token of gh')) continue;
        else if (d.kind !== 'no-change' && (DECISION_KINDS as readonly string[]).includes(d.kind)) { const m = mend(d); items.set(lc(d.key), withSet(m !== d ? { ...m, set: undefined } : m)); }
      }
    } catch { /* no file yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, decisions: [...items.values()] }); } catch { /* the next change saves again */ } } };
  return {
    raise(d) {
      const had = items.get(lc(d.key));
      // A decision that fails the gate is repaired from its facts before it shows. @req FR:reactor/decisions/quality.repair
      d = withSet(mend(d));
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
      for (const d of items.values()) if (!d.answered) out.set(`https://github.com/${lc(d.key.slice(0, d.key.indexOf('#')))}/pull/${d.key.slice(d.key.indexOf('#') + 1)}`, { owner: 'me', state: 'escalated', verdict: 'escalate', group: 'decision', decisionKind: d.kind, ask: d.ask, problem: d.problem, ...(BUTTON_ONLY.has(d.kind) ? { why: d.problem } : {}), proposal: d.proposal, tag: d.tag, ...(d.kind === 'ai-question' ? (d.set ? { question: d.set } : {}) : { cta: ctaAction(d.kind, d.key, d)?.label ?? CTA[d.kind] ?? d.tag, ...(ctaAction(d.kind, d.key, d) ? { ctaAction: ctaAction(d.kind, d.key, d)! } : {}) }), pinned: true });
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

/**
 * Counts the decisions by kind and by what fails the gate, for the audit.
 * @req FR:reactor/decisions/quality.audit
 */
export function auditDecisions(list: Pick<Decision, 'key' | 'kind' | 'ask' | 'problem' | 'tag' | 'actions'>[]): { total: number; byKind: Record<string, { total: number; failing: number }>; failing: { key: string; kind: string; fails: string[] }[] } {
  const byKind: Record<string, { total: number; failing: number }> = {};
  const failing: { key: string; kind: string; fails: string[] }[] = [];
  for (const d of list) {
    const k = (byKind[d.kind] ??= { total: 0, failing: 0 });
    k.total++;
    const fails = decisionGate(d);
    if (fails.length) { k.failing++; failing.push({ key: d.key, kind: d.kind, fails }); }
  }
  return { total: list.length, byKind, failing };
}
