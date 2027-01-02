/**
 * Decisions Reactor raises on a PR. A decision shows only as a card: a choice or an approval of the owner, in one form.
 * A question of another shape is held back for one run that restates it, and work AI can do is queued, never shown.
 * @req FR:reactor/decisions/card
 */
import { readJsonFile } from './atomic';
import type { PrReport } from '@xerilium/catalyst-queue/schema';
import { askCard, setId, type Answer, type QuestionSet } from '@xerilium/catalyst-queue/question';
import type { Blocker } from './driver/blocker';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';

/** The kinds that may show a card. @req FR:reactor/decisions/card.only */
const CARD_KINDS = ['ai-question', 'credential', 'run-blocked'] as const;
/** The kinds that are work for AI: kept hidden with their task, never shown. @req FR:reactor/decisions/card.retired.work */
const WORK_KINDS = ['stale-pin', 'stray-comment'] as const;
export const DECISION_KINDS = [...CARD_KINDS, ...WORK_KINDS] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];
const isWork = (kind: string) => (WORK_KINDS as readonly string[]).includes(kind);

/** The card of an approval Reactor asks itself: the recommended option with its reason, and the way out. @req FR:reactor/decisions/card.shape */
export function ownSet(key: string, question: string, context: string, [label, why]: [string, string], leave: string): QuestionSet {
  return { version: 1, id: setId(key, undefined, question), summary: question, state: 'open', questions: [{ id: 'q1', header: 'Approve', question, context, options: [{ label, recommended: true, description: why }, { label: leave, consequence: 'Reactor stops asking until the PR changes.' }], allowOther: true }] };
}

export interface Decision {
  key: string;
  kind: DecisionKind;
  /** The task of the AI run, for work that is queued. @req FR:reactor/decisions/card.retired.work */
  task?: string;
  /** What stops a `run-blocked` row, and the session of the run. @req FR:reactor/sweep-driver/run.blocker */
  blocker?: Blocker;
  session?: string;
  /** The action that stopped or asked, so the answer resumes it. @req FR:reactor/decisions/submit.resume */
  work?: { kind: 'review' | 'sweep' | 'assist' | 'comment'; repoClass: 'catalyst' | 'other'; command?: string };
  /** The Loop that asked this question: the answer starts a fresh loop with the same command and chain. @req FR:reactor/actions/loop.resume */
  loop?: { command?: string; repoClass: 'catalyst' | 'other'; then?: 'autopilot' };
  /** The files that conflict, when a resolve session asked. @req FR:reactor/sweep-driver/decision.rebase */
  files?: string[];
  /** The head commit of the PR when the AI asked: a newer head ends the hold. @req FR:reactor/decisions/card.stale */
  head?: string;
  at: string;
  /** The ask on the row, and what the agent proposes. */
  ask: string;
  problem: string;
  proposal: string;
  /** The ask tag, one to three words. */
  tag: string;
  /** The buttons that answer it, each starting with a verb. */
  actions?: string[];
  /** The owner answered it, or its work is done. */
  answered?: boolean;
  /** The structured question, with its state and draft. @req FR:reactor/decisions/format.raise */
  set?: QuestionSet;
  /** A question that waits for one run to give it the card shape. @req FR:reactor/decisions/card.restate */
  restate?: { text: string };
}

export interface Decisions {
  /** Raises or updates the decision of a PR; the same key never makes a second one. A question of another shape is held for a restate run. */
  raise(d: Omit<Decision, 'at' | 'answered' | 'restate'>): void;
  /** The card of a PR that waits for the owner, or undefined. */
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
  clear(key: string): void;
  /** The cards, answered ones too. */
  list(): Decision[];
  /** What waits for a run of the AI: questions to restate and queued work. @req FR:reactor/decisions/card.restate @req FR:reactor/decisions/card.retired.work */
  pendingWork(): Decision[];
  /** The run for a pending item ended: a question leaves, and work stays as done so it is not queued again. */
  done(key: string): void;
  /** Drops the work of a kind whose PR no longer needs it, done work too. @req FR:reactor/decisions/card.retired.work */
  clearWork(kind: DecisionKind, keep: ReadonlySet<string>): void;
  /** The PR changed under a card: it leaves until a run restates it. @req FR:reactor/decisions/card.fresh */
  restate(key: string): void;
  /** The rebase-conflict decisions an earlier build saved, taken out of the store once: the host queues a resolve session for each. @req FR:reactor/sweep-driver/decision.rebase */
  takeLegacy(): Decision[];
  /** The cards that wait, as reports the board reads. */
  reports(): Map<string, PrReport>;
}

const lc = (k: string) => k.toLowerCase();
/** The words a restate run starts from. */
const textOf = (d: Pick<Decision, 'ask' | 'problem' | 'blocker' | 'set'>): string => [d.set ? d.set.questions.map((q) => `${q.question} ${q.options.map((o) => o.label).join('; ')}`).join(' ') : d.ask, d.problem, ...(d.blocker?.steps ?? [])].filter(Boolean).join('\n');

/**
 * The stored form of a decision: a card, work, or a question to restate. A question of a chat or of Tori waits on its own click, so it stays as it is.
 * @req FR:reactor/decisions/card.shape
 */
function shaped(d: Decision): Decision {
  if (isWork(d.kind)) return d;
  const { restate: _r, ...rest } = d;
  if (d.set?.source) return rest;
  const set = askCard(d.set);
  if (set) return { ...rest, set };
  const { set: _s, ...bare } = rest;
  return { ...bare, restate: { text: textOf(d) } };
}

/** An approval that an earlier build saved with no card gets one; every other old shape is restated. */
function upgrade(d: Decision): Decision {
  if (askCard(d.set)) return d;
  if (d.kind === 'credential') return { ...d, set: ownSet(d.key, 'Ready to try the package registry again?', d.problem, ['Try again', d.ask], 'Leave this PR') };
  if (d.kind === 'run-blocked' && d.blocker?.type === 'needs-local') return { ...d, set: ownSet(d.key, d.ask.endsWith('?') ? d.ask : `${d.ask}?`, d.problem, ['Run on this computer', 'The run needs something that is only on this computer.'], 'Leave it') };
  return d;
}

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
        // A kind that is no decision any more leaves. @req FR:reactor/decisions/card.retired
        else if ((DECISION_KINDS as readonly string[]).includes(d.kind) && !(d.kind === 'stale-pin' && !d.task)) items.set(lc(d.key), d.restate || d.answered ? d : shaped(upgrade(d)));
      }
    } catch { /* no file yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, decisions: [...items.values()] }); } catch { /* the next change saves again */ } } };
  const hidden = (d: Decision) => !!d.restate || isWork(d.kind);
  const card = (key: string) => { const d = items.get(lc(key)); return d && !hidden(d) ? d : undefined; };
  const bySet = (id: string) => [...items.values()].find((d) => !hidden(d) && d.set?.id === id);
  const put = (d: Decision) => { items.set(lc(d.key), d); save(); };
  return {
    raise(d) {
      const had = items.get(lc(d.key));
      // Work that ran is not queued again for the same cause.
      if (isWork(d.kind) && had?.kind === d.kind) return;
      const next = shaped({ ...d, at: now().toISOString() });
      // The same set keeps its draft, state, and time; a new set replaces the older one. @req FR:reactor/decisions/many.one
      const same = had?.set && next.set && had.set.id === next.set.id;
      put({ ...next, ...(same ? { set: had!.set!, at: had!.at, ...(had!.answered ? { answered: true } : {}) } : {}) });
    },
    byId(id) { const d = bySet(id); return d ? { key: d.key, set: d.set! } : undefined; },
    draft(id, answers) { const d = bySet(id); if (d) put({ ...d, set: { ...d.set!, draft: answers } }); return !!d; },
    close(id, state, commentUrl) { const d = bySet(id); if (d) put({ ...d, answered: true, set: { ...d.set!, state, answeredAt: now().toISOString(), ...(commentUrl ? { commentUrl } : {}), draft: undefined } }); return !!d; },
    open: (key) => { const d = card(key); return d && !d.answered ? d : undefined; },
    answer(key) { const d = card(key); if (d) put({ ...d, answered: true }); },
    reopen(key) { const d = card(key); if (d) { const { answered: _a, ...rest } = d; put(rest); } },
    clear(key) { if (items.delete(lc(key))) save(); },
    list: () => [...items.values()].filter((d) => !hidden(d)),
    pendingWork: () => [...items.values()].filter((d) => hidden(d) && !d.answered),
    done(key) { const d = items.get(lc(key)); if (!d) return; if (isWork(d.kind)) put({ ...d, answered: true }); else if (d.restate) { items.delete(lc(key)); save(); } },
    clearWork(kind, keep) { let gone = false; for (const [k, d] of items) if (d.kind === kind && !keep.has(k)) gone = items.delete(k); if (gone) save(); },
    restate(key) { const d = card(key); if (d) { const { set: _s, answered: _a, ...rest } = d; put({ ...rest, restate: { text: textOf(d) } }); } },
    takeLegacy() { const out = legacy.splice(0); if (out.length) save(); return out; },
    reports() {
      const out = new Map<string, PrReport>();
      for (const d of items.values()) if (!d.answered && !hidden(d)) out.set(`https://github.com/${lc(d.key.slice(0, d.key.indexOf('#')))}/pull/${d.key.slice(d.key.indexOf('#') + 1)}`, { owner: 'me', state: 'escalated', verdict: 'escalate', group: 'decision', decisionKind: d.kind, ask: d.ask, problem: d.problem, proposal: d.proposal, tag: d.tag, ...(d.set ? { question: d.set } : {}), pinned: true });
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
