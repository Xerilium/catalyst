/**
 * The test steps of a live test that the PR body does not have: an AI session derives them from the linked issue and the diff, and Reactor keeps them in its own state, never in the PR.
 * @req FR:reactor/sweep-driver/live.steps.derive
 */
import { readJsonFile } from '../atomic';
import { readFileSync } from 'node:fs';
import { writeAtomic } from '../actions';

/** What the AI session answered, or why it did not. */
export interface StepsResult {
  /** The steps for the live test, each markdown: a brief step, then sub-bullets for its context. @req FR:reactor/sweep-driver/live.steps.shape */
  steps?: string[];
  /** No UI behavior changed, so no live test is needed; the reason. */
  none?: string;
  /** The owner accepted that no live test is needed. */
  accepted?: boolean;
  /** The session did not give steps; the cause. */
  error?: string;
  at: string;
}

export interface LiveSteps {
  get(key: string): StepsResult | undefined;
  put(key: string, r: Omit<StepsResult, 'at'>): void;
  /** Asks for the steps of a PR: an AI session derives them. */
  want(key: string): void;
  /** The PRs that wait for an AI session to derive their steps. */
  wanting(): string[];
  /** The PR left the live group: a request for its steps goes; the steps it has stay. */
  drop(key: string): void;
  /** Tells `fn` after a result arrives. */
  subscribe(fn: () => void): () => void;
}

const lc = (k: string) => k.toLowerCase();
const KEEP = 300;
const MAX_STEPS = 12;

/** The task of the AI session that derives the steps. */
export const stepsTask = (): string => [
  'Write the steps of a live test for this PR, for a person who will try the running app. Do not change the PR, its branch, or its comments.',
  'Read the PR body, the issue the PR links (its acceptance criteria), and the diff (`gh pr diff`).',
  'If the diff changes something a user sees or does in the UI, answer with steps. Each step is brief, in short plain sentences, and says one thing to do or to check. Add context as sub-bullets (lines that start with "- ") under the step, in markdown.',
  'If it changes no UI behavior (tests, docs, build, or code with no visible effect), answer with the reason instead.',
  'End your answer with one JSON object on its own last line, and nothing after it: {"steps":["Brief step\n- context"]} or {"none":"reason in one sentence"}.',
].join('\n');

/** One step as markdown: a string as given, or an object with its notes as sub-bullets. @req FR:reactor/sweep-driver/live.steps.shape */
function stepText(s: unknown): string | undefined {
  if (typeof s === 'string') return s.trim() ? s.trim().slice(0, 1200) : undefined;
  if (s && typeof s === 'object') {
    const { step, notes } = s as { step?: unknown; notes?: unknown };
    if (typeof step !== 'string' || !step.trim()) return undefined;
    const subs = (Array.isArray(notes) ? notes : []).filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => `- ${n.trim()}`);
    return [step.trim(), ...subs].join('\n').slice(0, 1200);
  }
  return undefined;
}

/** Reads the answer of the session: the last JSON object of its report. */
export function parseSteps(text: string | undefined): Omit<StepsResult, 'at'> | undefined {
  if (!text) return undefined;
  for (const line of text.split(/\r?\n/).reverse()) {
    const t = line.trim();
    if (!t.startsWith('{') || !t.endsWith('}')) continue;
    try {
      const o = JSON.parse(t) as { steps?: unknown; none?: unknown };
      if (Array.isArray(o.steps)) {
        const steps = o.steps.map(stepText).filter((s): s is string => !!s).slice(0, MAX_STEPS);
        if (steps.length) return { steps };
      }
      if (typeof o.none === 'string' && o.none.trim()) return { none: o.none.trim().slice(0, 300) };
    } catch { /* not the answer */ }
  }
  return undefined;
}

/** The store of one file; none keeps the steps in memory. */
export function createSteps({ file, now = () => new Date() }: { file?: string; now?: () => Date } = {}): LiveSteps {
  const items = new Map<string, StepsResult>();
  const asked = new Map<string, string>();
  const subs = new Set<() => void>();
  if (file) {
    try { for (const [k, v] of Object.entries((readJsonFile(file) as { steps?: Record<string, StepsResult> }).steps ?? {})) if (v && typeof v === 'object') items.set(k, v); } catch { /* no file yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, steps: Object.fromEntries(items) }); } catch { /* the next change saves again */ } } };
  return {
    get: (key) => items.get(lc(key)),
    put(key, r) {
      items.set(lc(key), { ...r, at: now().toISOString() });
      asked.delete(lc(key));
      while (items.size > KEEP) items.delete(items.keys().next().value as string);
      save();
      for (const fn of subs) fn();
    },
    want(key) { if (!items.has(lc(key)) && !asked.has(lc(key))) asked.set(lc(key), key); },
    wanting: () => [...asked.values()],
    drop(key) { asked.delete(lc(key)); },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}
