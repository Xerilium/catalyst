/**
 * The owner's saved actions and comments, and the run that hands them to the Catalyst CLI.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ACTION_KINDS, RELEASE_KINDS, type PrAction, type PrSavedComment, type SavedActions } from '@xerilium/catalyst-queue/schema';

/** A refusal the route turns into an HTTP status and a plain message. */
export class ActionError extends Error {
  constructor(public status: number, message: string, public detail: Record<string, unknown> = {}) { super(message); }
}

export interface RunResult { ran: string[]; failed: { key: string; error: string }[]; /** Comments are kept, not run. */ skipped: string[] }
/** Runs one command in a folder; rejects with the failure text. */
export type Runner = (file: string, args: string[], cwd: string) => Promise<void>;

export interface Actions {
  /** Saved actions and comments; an expired snooze is left out. */
  get(): SavedActions;
  /** The `queue.focus` repos. @req FR:reactor/app/host.focus */
  focus(): string[];
  /** The `queue.release-repos` repos. @req FR:reactor/app/host.release */
  release(): string[];
  setAction(key: string, body: unknown): PrAction;
  clearAction(key: string): void;
  setComment(key: string, body: unknown): PrSavedComment;
  clearComment(key: string): void;
  /** Runs the saved actions, or only `only` when set. `confirm` lists the `approve` and `autopilot` keys the owner approved. */
  run(confirm: string[], only?: string): Promise<RunResult>;
  subscribe(fn: () => void): () => void;
}

/** The saved actions file: `REACTOR_ACTIONS_FILE`, else `~/.catalyst/actions.json`. */
export function actionsFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_ACTIONS_FILE || join(homedir(), '.catalyst', 'actions.json');
}
/** The page state file: `REACTOR_STATE_FILE`, else `~/.catalyst/reactor-state.json`. */
export function stateFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_STATE_FILE || join(homedir(), '.catalyst', 'reactor-state.json');
}

/** Writes beside the file, then renames: a crash leaves the old file or the new one. */
export function writeAtomic(f: string, data: unknown): void {
  mkdirSync(dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  try { writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 }); renameSync(tmp, f); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}

const str = (v: unknown): v is string => typeof v === 'string';
const opt = (v: unknown): boolean => v === undefined || str(v);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const KEY = /^[^/\s#]+\/[^/\s#]+#\d+$/;

/** @req FR:reactor/actions/set.store.shape
 * @req FR:reactor/actions/$pr-action
 * @req FR:reactor/actions/$pr-comment
 */
export const isAction = (v: unknown): v is PrAction => obj(v) && str(v.key) && KEY.test(v.key) && (ACTION_KINDS as readonly unknown[]).includes(v.kind) && str(v.at) && opt(v.until) && opt(v.error);
export const isComment = (v: unknown): v is PrSavedComment => obj(v) && str(v.key) && KEY.test(v.key) && str(v.text) && str(v.at);

/** The kinds the AI keeps: the host only marks them. @req FR:reactor/actions/run.manual */
const MANUAL: PrAction['kind'][] = ['snooze', 'live', 'refresh', 'assist', ...RELEASE_KINDS];
/**
 * True when the host runs the kind at once, with no go from the owner.
 * @req FR:reactor/actions/run.auto
 */
export const isAuto = (kind: PrAction['kind']): boolean => !MANUAL.includes(kind) && kind !== 'approve' && kind !== 'autopilot';

/** The coming Monday at 00:00 local time, always after `now`. @req FR:reactor/actions/set.kinds */
export function nextMonday(now: Date): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return d;
}

/** The page state, or an empty object. @req FR:reactor/queue-feed/fresh.@http.state.shape */
export function readState(f: string): Record<string, unknown> {
  try { const x: unknown = JSON.parse(readFileSync(f, 'utf8')); return obj(x) ? x : {}; } catch { return {}; }
}

/** The default runner: `execFile`, no shell. */
export const execRunner: Runner = (file, args, cwd) => new Promise((ok, fail) => {
  execFile(file, args, { cwd, timeout: 30 * 60_000 }, (err, _out, stderr) => (err ? fail(new Error(String(stderr).trim() || err.message)) : ok()));
});

/** The repo's folder: `checkouts` (default `~/dev`) plus the repo name. @req FR:reactor/actions/run.checkout */
export function checkoutFor(key: string, checkouts: string): string {
  return join(checkouts, key.slice(key.indexOf('/') + 1, key.indexOf('#')));
}

export interface ActionsOptions {
  file: string;
  now?: () => Date;
  /** The `queue.focus` repos, as `owner/repo`. */
  focus?: () => string[];
  /** The `queue.release-repos` repos, as `owner/repo`. */
  releaseRepos?: () => string[];
  checkouts?: () => string;
  runner?: Runner;
}

/**
 * @req FR:reactor/actions/set.one
 * @req FR:reactor/actions/set.input
 * @req FR:reactor/actions/comment.input
 * @req FR:reactor/actions/comment.pending
 * @req FR:reactor/actions/set.store
 * @req FR:reactor/actions/set.store.atomic
 * @req FR:reactor/actions/set.kinds.focus
 * @req FR:reactor/actions/set.kinds.snooze
 * @req FR:reactor/actions/comment.edit
 * @req FR:reactor/actions/comment.coexist
 * @req FR:reactor/actions/set.kinds.release
 */
export function createActions({ file, now = () => new Date(), focus = () => [], releaseRepos = () => [], checkouts = () => join(homedir(), 'dev'), runner = execRunner }: ActionsOptions): Actions {
  const subs = new Set<() => void>();
  const load = (): SavedActions => {
    try {
      const x: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (!obj(x)) return { actions: [], comments: [] };
      const seen = new Set<string>();
      const actions = (Array.isArray(x.actions) ? x.actions : []).filter(isAction).filter((a) => !seen.has(a.key) && !!seen.add(a.key));
      const cs = new Set<string>();
      const comments = (Array.isArray(x.comments) ? x.comments : []).filter(isComment).filter((c) => !cs.has(c.key) && !!cs.add(c.key));
      return { actions, comments };
    } catch { return { actions: [], comments: [] }; }
  };
  const live = (a: PrAction) => !(a.kind === 'snooze' && a.until && Date.parse(a.until) <= now().getTime());
  const get = (): SavedActions => { const s = load(); return { actions: s.actions.filter(live), comments: s.comments }; };
  const save = (s: SavedActions) => { writeAtomic(file, s); for (const fn of subs) fn(); };
  const keyed = (key: string) => { if (!KEY.test(key)) throw new ActionError(400, 'That is not a PR.'); return key; };

  return {
    get,
    focus,
    release: releaseRepos,
    setAction(key, body) {
      keyed(key);
      const kind = obj(body) ? body.kind : undefined;
      if (!(ACTION_KINDS as readonly unknown[]).includes(kind)) throw new ActionError(400, 'That is not an action.');
      const repo = key.slice(0, key.indexOf('#')).toLowerCase();
      if (kind === 'autopilot' && focus().some((r) => r.toLowerCase() === repo)) throw new ActionError(409, `Autopilot is off for ${key.slice(0, key.indexOf('#'))}: you review every PR there.`);
      if (RELEASE_KINDS.includes(kind as PrAction['kind']) && !releaseRepos().some((r) => r.toLowerCase() === repo)) throw new ActionError(409, `Release actions are off for ${key.slice(0, key.indexOf('#'))}.`);
      const at = now();
      const a: PrAction = { key, kind: kind as PrAction['kind'], at: at.toISOString(), ...(kind === 'snooze' ? { until: nextMonday(at).toISOString() } : {}) };
      const s = get();
      save({ ...s, actions: [...s.actions.filter((x) => x.key !== key), a] });
      return a;
    },
    clearAction(key) { keyed(key); const s = get(); save({ ...s, actions: s.actions.filter((x) => x.key !== key) }); },
    setComment(key, body) {
      keyed(key);
      const text = obj(body) && str(body.text) ? body.text.trim() : '';
      if (!text) throw new ActionError(400, 'The comment is empty.');
      const c: PrSavedComment = { key, text, at: now().toISOString() };
      const s = get();
      save({ ...s, comments: [...s.comments.filter((x) => x.key !== key), c] });
      return c;
    },
    clearComment(key) { keyed(key); const s = get(); save({ ...s, comments: s.comments.filter((x) => x.key !== key) }); },
    /**
     * @req FR:reactor/actions/comment.instruction
     * @req FR:reactor/actions/run.list
     * @req FR:reactor/actions/run.execute
     * @req FR:reactor/actions/run.clear
     * @req FR:reactor/actions/run.report
     * @req FR:reactor/actions/run.checkout
     * @req FR:reactor/actions/run.manual
     * @req FR:reactor/actions/run.auto
     */
    async run(confirm, only) {
      // Snooze and live test are marks only. Refresh, assist, and release kinds wait for the AI, as comments do.
      const todo = get().actions.filter((a) => !MANUAL.includes(a.kind) && (!only || a.key === only));
      const gated = todo.filter((a) => a.kind === 'approve' || a.kind === 'autopilot').map((a) => a.key);
      const open = gated.filter((k) => !confirm.includes(k));
      if (open.length) throw new ActionError(409, 'Confirm these before they run.', { pending: open });
      const result: RunResult = { ran: [], failed: [], skipped: only ? [] : [...get().comments.map((c) => c.key), ...get().actions.filter((a) => a.kind === 'refresh' || a.kind === 'assist' || RELEASE_KINDS.includes(a.kind)).map((a) => a.key)] };
      const root = checkouts();
      for (const a of todo) {
        // Re-read each time: the owner may have changed the saved set during a long run.
        const set = (error?: string) => {
          const s = get();
          save({ ...s, actions: s.actions.flatMap((x) => (x.key !== a.key || x.at !== a.at ? [x] : error === undefined ? [] : [{ ...x, error }])) });
        };
        const dir = checkoutFor(a.key, root);
        try {
          if (!existsSync(dir)) throw new Error(`No checkout at ${dir}.`);
          await runner('catalyst', ['pr', 'act', a.key.slice(a.key.indexOf('#') + 1), a.kind, '--json'], dir);
          set();
          result.ran.push(a.key);
        } catch (e) {
          const error = e instanceof Error ? e.message : 'The run failed.';
          set(error);
          result.failed.push({ key: a.key, error });
        }
      }
      return result;
    },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}
