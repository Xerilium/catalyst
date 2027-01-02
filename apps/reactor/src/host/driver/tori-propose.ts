/**
 * The second tier of the action tools of Tori: a proposal never runs. It raises one decision of the PR that names the exact action and text,
 * and the host runs it through the normal path only when the owner confirms it on the card.
 * @req FR:reactor/chat/tori.propose
 */
import { cutWord, LIMITS, type QuestionSet } from '@xerilium/catalyst-queue/question';
import { fitsAuthor } from '@xerilium/catalyst-queue/valid';
import type { Decision } from '../decisions';

/** The actions of the page that only the owner's Confirm runs: each goes through the same host path and guard as its button. @req FR:reactor/chat/tori.parity */
export const OWNER_KINDS = ['ready', 'live', 'blocker', 'priority', 'stretch', 'assign-me', 'hand-off', 'assign-back', 're-request-review'] as const;
export const PROPOSALS = ['approve', 'approve-merge', 'request-changes', 'comment', 'close', 'setting', 'autopilot', 'loop', 'loop-autopilot', ...OWNER_KINDS] as const;
export type ProposalKind = (typeof PROPOSALS)[number];
/** What Tori never does, with any text: the host blocks each one with the plain reason. */
export const NEVER = /^(merge|label|add-label|remove-label|push|permission|permission-mode|delete|force-push)$/i;

export const CONFIRM = 'Confirm';
export const SKIP = 'Skip';

export interface Proposal { kind: ProposalKind; key: string; text: string; payload?: Record<string, unknown> }

const WORDS: Record<ProposalKind, (label: string, t: string) => string> = {
  approve: (l) => `Approve ${l}?`,
  'approve-merge': (l) => `Approve ${l} and merge it? It merges once its checks pass.`,
  'request-changes': (l, t) => `Request changes on ${l} with this text: ${t}`,
  comment: (l, t) => `Post this comment on ${l} as you: ${t}`,
  close: (l) => `Close ${l} without merging?`,
  ready: (l) => `Mark ${l} ready for review?`,
  live: (l) => `Flag ${l} as Live, or take the flag off if it has it?`,
  blocker: (l) => `Flag ${l} as a Blocker, or take the flag off if it has it?`,
  priority: (l) => `Flag ${l} as Priority, or take the flag off if it has it?`,
  stretch: (l) => `Flag ${l} as Stretch, or take the flag off if it has it?`,
  'assign-me': (l) => `Assign ${l} to you?`,
  'hand-off': (l, t) => `Hand ${l} off to ${t}?`,
  'assign-back': (l) => `Take ${l} back from the other person?`,
  're-request-review': (l) => `Ask the reviewers of ${l} for a new review?`,
  // Autopilot merges the PR when it is ready, so the card says so and only the owner's Confirm adds it. @req FR:reactor/chat/tori.parity
  autopilot: (l) => `Add Autopilot to ${l}? It merges the PR once it is ready.`,
  setting: (_l, t) => `Change this setting: ${t}`,
  // Loop costs many tokens: the card says so, and only the owner's Confirm starts it. @req FR:reactor/actions/loop.cost.owner
  loop: (l) => `Run a loop on ${l}? It runs several rounds and uses more tokens.`,
  'loop-autopilot': (l) => `Run a loop on ${l}, then add Autopilot if it ends clean? It runs several rounds and uses more tokens.`,
};

/** The text of the proposal as the card and the History show it, or a plain reason it is no proposal. */
export function proposalOf(kind: string, key: string, payload: Record<string, unknown> | undefined, label: string): { ok: true; proposal: Proposal; question: string } | { ok: false; message: string } {
  if (NEVER.test(kind)) return { ok: false, message: 'Blocked: Tori never merges, labels, marks ready, pushes, changes a permission mode, or deletes. Ask the owner to do it.' };
  if (!(PROPOSALS as readonly string[]).includes(kind)) return { ok: false, message: `Blocked: Tori cannot propose ${kind}. She can propose: ${PROPOSALS.join(', ')}.` };
  const k = kind as ProposalKind;
  const body = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if ((k === 'comment' || k === 'request-changes') && !body) return { ok: false, message: 'Blocked: A comment needs its text. Send the exact text in the payload.' };
  const setting = k === 'setting' ? `${String(payload?.key ?? '')} = ${String(payload?.value ?? '')}` : '';
  if (k === 'setting' && (!payload?.key || payload.value === undefined)) return { ok: false, message: 'Blocked: A setting needs its key and its value in the payload.' };
  if (k === 'hand-off' && typeof payload?.assignee !== 'string') return { ok: false, message: 'Blocked: Say who gets the PR: Send the person in the payload as assignee.' };
  const text = k === 'setting' ? setting : k === 'hand-off' ? String(payload!.assignee).trim() : body;
  return { ok: true, proposal: { kind: k, key, text, ...(payload ? { payload } : {}) }, question: cutWord(WORDS[k](label, text), LIMITS.question) };
}

/** The decision that holds a proposal: one question, Confirm or Skip. */
export function proposalDecision(p: Proposal, question: string, id: string): Omit<Decision, 'at' | 'answered'> {
  const set: QuestionSet = {
    version: 1, id: `tori-${id}`, summary: question, state: 'open', source: 'tori', tori: { kind: p.kind, key: p.key, text: p.text, ...(p.payload ? { payload: p.payload } : {}) }, action: 'chat', asked: new Date().toISOString(),
    questions: [{ id: 'q0', header: cutWord(`Tori proposes: ${p.kind}`, LIMITS.header), question, options: [{ label: CONFIRM, recommended: true, description: 'Tori proposes it, and nothing runs before you confirm.' }, { label: SKIP, consequence: 'Nothing runs.' }] }],
  } as QuestionSet;
  return { key: p.key, kind: 'ai-question', ask: question, tag: 'Confirm', set, problem: `Tori proposes this. It runs only when you confirm: ${question}`, proposal: 'Confirm runs it once. Skip drops it.', actions: ['Confirm', 'Skip'] } as Omit<Decision, 'at' | 'answered'>;
}

export interface ToriHostDeps {
  /** The action of a button: the same host path, with its guards and History. */
  act: (key: string, body: unknown) => Promise<unknown>;
  setComment: (key: string, body: unknown) => unknown;
  refreshPr: (key: string) => Promise<unknown>;
  /** Why a PR waits, said with its refresh so Tori can answer it. @req FR:reactor/chat/tori.why */
  why?: (key: string) => string | undefined;
  rebuild: () => Promise<unknown>;
  answer: (id: string, answers: import('@xerilium/catalyst-queue/question').Answer[]) => Promise<{ status: number; message?: string }>;
  resolveThreads: (repo: string, n: number, id: string) => Promise<void>;
  startAnyway: () => void;
  comment: (key: string, text: string) => Promise<void>;
  close: (repo: string, n: number) => Promise<void>;
  setting: (key: string, value: string) => void;
  decisions: { open(key: string): { set?: QuestionSet } | undefined; raise(d: Omit<Decision, 'at' | 'answered'>): void };
  label: (key: string) => string;
  /** Whether the owner wrote the PR; none when the host cannot tell yet. @req FR:reactor/chat/tori.parity */
  mine?: (key: string) => Promise<boolean | undefined>;
  id: () => string;
}

const plain = (e: unknown): string => (e instanceof Error ? e.message.split('\n')[0]! : String(e));
const split = (key: string): [string, number] => [key.slice(0, key.indexOf('#')), Number(key.slice(key.indexOf('#') + 1))];

/**
 * The action tools of Tori as host calls. Tier one runs at once through the paths of the buttons; a proposal only raises a decision, and `confirm` runs it on the click of the owner.
 * @req FR:reactor/chat/tori.act
 * @req FR:reactor/chat/tori.propose
 */
export function createToriActs(d: ToriHostDeps) {
  const run = async (f: () => Promise<unknown>, done: string): Promise<{ ok: boolean; message: string }> => {
    try { await f(); return { ok: true, message: done }; } catch (e) { return { ok: false, message: plain(e) }; }
  };
  return {
    sweep: (key: string) => run(() => d.act(key, { kind: 'sweep', source: 'tori' }), 'Requested the sweep.'),
    review: (key: string) => run(() => d.act(key, { kind: 'review', source: 'tori' }), 'Requested the review.'),
    async assign(key: string, task: string) {
      return run(async () => { d.setComment(key, { text: task }); await d.act(key, { kind: 'assist', source: 'tori' }); }, 'Gave the PR to the AI with your task.');
    },
    pin: (key: string) => run(() => d.act(key, { kind: 'pin', source: 'tori' }), 'Pinned the PR, or unpinned it if it was pinned.'),
    done: (key: string) => run(() => d.act(key, { kind: 'done', source: 'tori' }), 'Marked the PR done.'),
    snooze: (key: string) => run(() => d.act(key, { kind: 'snooze', source: 'tori' }), 'Snoozed the PR until Monday.'),
    async refresh(key?: string) {
      const r = await run(() => (key ? d.refreshPr(key) : d.rebuild()), key ? 'Read the PR again.' : 'Read the board again.');
      const why = r.ok && key ? d.why?.(key) : undefined;
      return why ? { ...r, message: `${r.message} Merge waits: ${why}` } : r;
    },
    async answer(id: string, answers: Record<string, string>) {
      const r = await d.answer(id, Object.entries(answers).map(([question, option]) => ({ question, options: [option] })));
      return r.status === 200 ? { ok: true, message: 'Answered the decision.' } : { ok: false, message: r.message ?? 'The decision did not take the answer.' };
    },
    resolveThreads: (key: string, ids: string[]) => { const [repo, n] = split(key); return run(async () => { for (const id of ids) await d.resolveThreads(repo, n, id); }, `Resolved ${ids.length} review ${ids.length === 1 ? 'thread' : 'threads'}.`); },
    startAnyway: async () => { d.startAnyway(); return { ok: true, message: 'Started the waiting requests.' }; },
    async propose(kind: string, key: string, payload?: Record<string, unknown>) {
      const p = proposalOf(kind, key, payload, d.label(key));
      if (!p.ok) return { ok: false, message: p.message };
      // The author rule holds at the proposal too: approve and request changes on the PRs of others, Autopilot and Loop on the PRs of the owner. @req FR:reactor/queue/valid.author
      if ((OWNER_KINDS as readonly string[]).includes(p.proposal.kind) === false && p.proposal.kind !== 'comment' && p.proposal.kind !== 'close' && p.proposal.kind !== 'setting' && d.mine) {
        const mine = await d.mine(key).catch(() => undefined);
        if (mine !== undefined && !fitsAuthor(p.proposal.kind, mine)) return { ok: false, message: `Blocked: ${p.proposal.kind === 'approve' || p.proposal.kind === 'request-changes' ? `You cannot ${p.proposal.kind === 'approve' ? 'approve' : 'request changes on'} your own PR` : `${p.proposal.kind === 'autopilot' ? 'Autopilot' : 'Loop'} is only for your own PRs`}. ${d.label(key)} is ${mine ? 'yours' : 'by someone else'}.` };
      }
      const open = d.decisions.open(key);
      if (open && open.set?.source !== 'tori') return { ok: false, message: 'Blocked: The PR has a decision open already. Ask the owner to answer it first.' };
      d.decisions.raise(proposalDecision(p.proposal, p.question, d.id()));
      return { ok: true, message: 'Proposed. The owner confirms on the card in Needs decision or Focus. Nothing ran.' };
    },
    /** Runs a confirmed proposal through the normal host path. @req FR:reactor/chat/tori.propose */
    async confirm(t: NonNullable<QuestionSet['tori']>): Promise<{ ok: boolean; message: string }> {
      const [repo, n] = split(t.key);
      switch (t.kind) {
        case 'approve': return run(() => d.act(t.key, { kind: 'approve' }), 'Approved.');
        case 'approve-merge': return run(() => d.act(t.key, { kind: 'approve-merge', source: 'tori', confirmed: true }), 'Approved and turned on Autopilot.');
        case 'request-changes': return run(() => d.act(t.key, { kind: 'request-changes', body: t.text }), 'Requested changes.');
        case 'comment': return run(() => d.comment(t.key, t.text), 'Posted the comment.');
        case 'close': return run(() => d.close(repo, n), 'Closed the PR.');
        case 'ready': case 'live': case 'blocker': case 'priority': case 'stretch': case 'assign-me': case 'assign-back': case 're-request-review':
          return run(() => d.act(t.key, { kind: t.kind, source: 'tori', confirmed: true }), `Done: ${t.kind}.`);
        case 'hand-off': return run(() => d.act(t.key, { kind: 'hand-off', source: 'tori', confirmed: true, assignee: t.text }), 'Handed the PR off.');
        case 'autopilot': return run(() => d.act(t.key, { kind: 'autopilot', source: 'tori', confirmed: true }), 'Turned on Autopilot.');
        case 'loop': case 'loop-autopilot': return run(() => d.act(t.key, { kind: t.kind, source: 'tori', confirmed: true, confirm: true }), t.kind === 'loop' ? 'Started the loop.' : 'Started the loop. Autopilot goes on only if it ends clean.');
        case 'setting': return run(async () => d.setting(String(t.payload?.key ?? ''), String(t.payload?.value ?? '')), 'Changed the setting.');
        default: return { ok: false, message: `Blocked: Tori cannot run ${t.kind}.` };
      }
    },
  };
}
