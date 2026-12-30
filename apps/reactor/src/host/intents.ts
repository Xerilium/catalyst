/**
 * The intent journal: a click writes its intent to a file before anything else and answers at once; the work runs from the journal, and a restart resumes what was not finished.
 * @req FR:reactor/actions/intent
 */
import { readJsonFile } from './atomic';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { FLAG_KINDS, type ActResult, type FlagKind, type LabelActionKind, type QueueList, type SavedActions } from '@xerilium/catalyst-queue/schema';
import { ActionError, writeAtomic, type Actions } from './actions';
import { reactorPath } from './userdir';
import { KEEP_FAILED_MS } from './limits';

export interface Intent {
  id: string;
  key: string;
  kind: string;
  op?: 'add' | 'remove';
  /** The flag this one swaps out, in the same action. @req FR:reactor/actions/label.replace */
  replaces?: FlagKind;
  body: unknown;
  at: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  /** Why it failed, in plain words. */
  error?: string;
  message?: string;
  endedAt?: string;
}

/** What the page reads of an intent: enough to show a row as pending, or the failure. */
export type PendingIntent = Pick<Intent, 'id' | 'key' | 'kind' | 'op' | 'replaces' | 'at' | 'status' | 'error'>;

export const intentsFile = (env: NodeJS.ProcessEnv = process.env): string => env.REACTOR_INTENTS_FILE || reactorPath('intents.json');

const MAX = 200;
/** Kinds that only touch this machine: they run before the answer, so the row changes at once. */
const LOCAL = new Set(['snooze']);

export interface IntentActions extends Actions {
  /** Runs each intent the last run left unfinished. */
  resume(): void;
  /** Intents that wait, run, or failed lately. */
  pending(): PendingIntent[];
  /** Waits for the intents in flight; for tests and for a quiet quit. */
  idle(): Promise<void>;
  /** Removes a failed intent the owner has seen. */
  dismiss(id: string): void;
}

/**
 * @req FR:reactor/actions/intent.journal
 * @req FR:reactor/actions/intent.resume
 * @req FR:reactor/actions/intent.pending
 */
/**
 * What an action works on, in words: the action and the PR, so a notice of work in flight says what it is.
 * The answer also carries the structured `pr`, `action` (the key of its label), and `state`, so the page builds its own sentence.
 * No sentence carries an action id.
 * @req FR:reactor/actions/intent.context
 */
export function workingOn(kind: string, op: string | undefined, label: string): string {
  const off = op === 'remove';
  const flag: Record<string, string> = { live: 'Needs live test', blocker: 'Blocker', priority: 'Priority', stretch: 'Stretch' };
  const phrase = flag[kind] ? `${off ? 'removing' : 'adding'} the ${flag[kind]} label ${off ? 'from' : 'to'} ${label}`
    : kind === 'approve' ? `approving ${label}` : kind === 'ready' ? `marking ${label} ready for review` : kind === 'review' ? `asking for a review of ${label}` : kind === 'sweep' ? `asking for a sweep of ${label}`
    : kind === 'assist' ? `asking for help with ${label}` : kind === 'autopilot' ? `${off ? 'turning off' : 'turning on'} Autopilot for ${label}` : kind === 'refresh' ? `reading ${label} again`
    : kind === 'done' ? `marking ${label} done` : kind === 'run-now' ? `starting the next AI action on ${label}` : kind === 'snooze' ? `snoozing ${label}` : kind === 'pin' ? `pinning ${label}` : `updating ${label}`;
  return `${phrase[0]!.toUpperCase()}${phrase.slice(1)}.`;
}

export function withIntents(actions: Actions, { file, now = () => new Date(), id = randomUUID, has = () => false, onChange = () => undefined, label = (k: string) => k }: {
  file?: string; now?: () => Date; id?: () => string;
  /** True when an earlier run already did the intent, so a resume does not do it twice. */
  has?: (i: Intent) => boolean;
  /** Tells the host that the pending list or an effect changed, so the page reads it with no poll. */
  onChange?: () => void;
  /** The PR as the owner knows it: its friendly name. @req FR:reactor/actions/intent.context */
  label?: (key: string) => string;
} = {}): IntentActions {
  let items: Intent[] = [];
  if (file) {
    try { const x = readJsonFile(file) as { intents?: Intent[] }; items = (x.intents ?? []).filter((i) => i && typeof i.id === 'string' && typeof i.key === 'string' && typeof i.kind === 'string'); } catch { /* no journal yet */ }
  }
  const unfinished = (i: Intent) => i.status === 'pending' || i.status === 'running';
  // What the last run left; an intent of this run is never resumed.
  const left = new Set(items.filter(unfinished).map((i) => i.id));
  const flying = new Set<Promise<void>>();
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, intents: items }); } catch { /* the next change saves again */ } } };
  const prune = () => {
    const t = now().getTime();
    items = items.filter((i) => i.status === 'pending' || i.status === 'running' || (i.status === 'failed' && t - Date.parse(i.endedAt ?? i.at) < KEEP_FAILED_MS)).slice(-MAX);
  };
  const set = (i: Intent, patch: Partial<Intent>) => { Object.assign(i, patch); prune(); save(); onChange(); };

  const run = async (i: Intent): Promise<ActResult> => {
    set(i, { status: 'running' });
    try {
      const r = await actions.act(i.key, i.body);
      set(i, { status: 'done', message: r.message, endedAt: now().toISOString() });
      return r;
    } catch (e) {
      set(i, { status: 'failed', error: e instanceof Error ? e.message : String(e), endedAt: now().toISOString() });
      throw e;
    }
  };
  const background = (i: Intent) => {
    const p = run(i).then(() => undefined, () => undefined).finally(() => { flying.delete(p); });
    flying.add(p);
  };

  const pending = (): PendingIntent[] => { prune(); return items.map(({ id: x, key, kind, op, replaces, at, status, error }) => ({ id: x, key, kind, op, ...(replaces ? { replaces } : {}), at, status, ...(error ? { error } : {}) } as PendingIntent)); };
  return {
    ...actions,
    get(): SavedActions { return { ...actions.get(), pending: pending() }; },
    async act(key, body) {
      const kind = (body as { kind?: unknown } | undefined)?.kind;
      // A request that is no action fails now, with the same refusal as before; nothing is journaled.
      if (typeof kind !== 'string' || !/^[\w.-]+\/[\w.-]+#\d+$/.test(key)) return actions.act(key, body);
      const op = (body as { op?: unknown }).op;
      const rep = (body as { replaces?: unknown }).replaces;
      const i: Intent = { id: id(), key, kind, ...(op === 'add' || op === 'remove' ? { op } : {}), ...(typeof rep === 'string' && (FLAG_KINDS as readonly string[]).includes(rep) ? { replaces: rep as FlagKind } : {}), body, at: now().toISOString(), status: 'pending' };
      // The intent is on disk before anything else happens. @req FR:reactor/actions/intent.journal
      items = [...items.filter((x) => !(x.key === key && x.kind === kind && x.status === 'failed')), i];
      save();
      onChange();
      if (LOCAL.has(kind)) return run(i);
      background(i);
      return { key, kind: kind as ActResult['kind'], message: workingOn(kind, op === 'add' || op === 'remove' ? op : undefined, label(key)), pending: true, intent: i.id, pr: key, action: kind, state: 'requested' } as ActResult;
    },
    resume() {
      // Read again: the host that held the lock may have ended an intent while this one waited. @req FR:reactor/actions/intent.resume.locked
      const disk = file ? new Set(((readJsonFile(file) as { intents?: Intent[] } | undefined)?.intents ?? []).filter(unfinished).map((i) => i.id)) : undefined;
      for (const i of items.filter((x) => left.delete(x.id) && unfinished(x))) {
        if (disk && !disk.has(i.id)) { items = items.filter((x) => x !== i); onChange(); continue; }
        if (has(i)) { set(i, { status: 'done', message: 'Done before the restart.', endedAt: now().toISOString() }); continue; }
        i.status = 'pending';
        background(i);
      }
    },
    pending,
    async idle() { while (flying.size) await Promise.all([...flying]); },
    dismiss(x) { const n = items.length; items = items.filter((i) => i.id !== x || i.status === 'pending' || i.status === 'running'); if (items.length !== n) { save(); onChange(); } },
  };
}

/**
 * The list with the effect of each intent in flight on its row: a flag shows or goes at once, and the row says what it waits for.
 * @req FR:reactor/actions/intent.effect
 */
export function withPending(list: QueueList, pending: PendingIntent[] | undefined): QueueList {
  const live = (pending ?? []).filter((p) => p.status !== 'done');
  if (!live.length) return list;
  const rows = list.rows.map((r) => {
    const mine = live.filter((p) => p.key.toLowerCase() === `${r.repo}#${r.number}`.toLowerCase());
    if (!mine.length) return r;
    let flags = [...(r.detail?.flags ?? [])];
    for (const p of mine) {
      if (p.status === 'failed' || !(FLAG_KINDS as readonly string[]).includes(p.kind)) continue;
      const f = p.kind as FlagKind;
      flags = p.op === 'remove' ? flags.filter((x) => x !== f) : flags.includes(f) ? flags : [...flags, f];
      if (p.replaces && p.op !== 'remove') flags = flags.filter((x) => x !== p.replaces);
    }
    const { flags: _f, applied: _a, ...rest } = r.detail ?? ({} as NonNullable<typeof r.detail>);
    const applied = [...new Set([...(r.detail?.applied ?? []).filter((x) => x === 'autopilot'), ...flags])] as LabelActionKind[];
    return { ...r, ...(r.detail ? { detail: { ...rest, ...(flags.length ? { flags } : {}), ...(applied.length ? { applied } : {}), ...(r.detail?.mine ? { mine: true } : {}) } as NonNullable<typeof r.detail> } : {}), intents: mine.map((p) => ({ kind: p.kind, ...(p.op ? { op: p.op } : {}), status: p.status as 'pending' | 'running' | 'failed', ...(p.error ? { error: p.error } : {}) })) };
  });
  return { ...list, rows };
}

export { ActionError };
