/**
 * The owner's actions: each one acts when it is picked. Plain GitHub steps run here, agent steps are recorded, and the rest is saved.
 */
import { readFileSync } from 'node:fs';
import { readJsonFile, renameRetry, writeJsonAtomic } from './atomic';
import { dirname, join } from 'node:path';
import type { Log } from './log';
import { ACTION_KINDS, DISPATCH_KINDS, FLAG_KINDS, type ActResult, type BlockWay, type DispatchKind, type FlagKind, type PrAction, type PrSavedComment, type SavedActions } from '@xerilium/catalyst-queue/schema';
import { prLabel } from '@xerilium/catalyst-queue/settings';
import { WriteError, commandFor, labelNames, repoClassOf, type GitHubWriter } from '@xerilium/catalyst-queue/write';
import type { AgentDispatcher } from './dispatch';
import { reactorPath } from './userdir';
import { ActionError, statusOf } from './action-error';
import { createPrEdits, type PrEdits } from './pr-edits';

/** The one line for a repo without the Autopilot label. Kept here, so the autopilot module can import the error class. */
export const NOT_AVAILABLE = "Autopilot isn't available in this repo.";

export { ActionError };

/** The milestone and dependency edits are optional, as a host with no GitHub writer has none. */
export interface Actions extends Partial<PrEdits> {
  /** Saved snoozes, queued requests, and comments; an expired snooze is left out. */
  get(): SavedActions;
  /**
   * Does the action now and answers what happened. Rejects with an `ActionError` and leaves the PR as it was.
   * @req FR:reactor/actions/set.result
   */
  act(key: string, body: unknown): Promise<ActResult>;
  /** Clears a saved snooze or queued request. */
  clearAction(key: string): void;
  /** Takes a label off a PR by its name, through the same safe write; no error when the PR lacks it. @req FR:reactor/sweep-driver/stale.wip */
  dropLabel(key: string, label: string, o?: { reread?: boolean }): Promise<boolean>;
  /** Adds a label to a PR with no PR re-read, and says whether it was added (false when the PR had it). Never creates the label. @req FR:reactor/sweep-driver/wip.start */
  ensureLabel(key: string, label: string): Promise<{ added: boolean }>;
  /** Creates the WIP label in a repo, on the owner's click. @req FR:reactor/sweep-driver/wip.nolabel.add */
  createWipLabel?(repo: string, name: string): Promise<void>;
  /** Whether the PR has the label now; a read, never an add. @req FR:reactor/sweep-driver/wip.held.status */
  hasLabel?(key: string, label: string): Promise<boolean>;
  /** Runs the failed jobs of a workflow run of a PR again. @req FR:reactor/sweep-driver/checks.rerun */
  rerunFailed?(key: string, run: string): Promise<void>;
  setComment(key: string, body: unknown): PrSavedComment;
  clearComment(key: string): void;
  /** Marks a saved note as delivered to the chat session of its PR, or seen by its agent. @req FR:reactor/chat/note.deliver */
  markComment?(key: string, at: string, delivery: 'delivered' | 'seen'): void;
  /** Called after each save of a note, so the host can deliver it to a live chat session. @req FR:reactor/chat/note.deliver */
  onComment?: (c: PrSavedComment) => void;
  subscribe(fn: () => void): () => void;
  /** Gives the actions the store's one-PR read, its relist, and the Autopilot check of a repo, once the store exists. */
  /** Reads whether a PR is open and whether it conflicts, straight from GitHub. @req FR:reactor/sweep-driver/bot.rebase.check */
  prInfo(key: string): Promise<{ state: 'open' | 'closed' | 'merged'; mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' }>;
  /** Asks Dependabot or Renovate to rebase its own PR with the command the bot listens for. Refuses a PR from a fork and any other bot. @req FR:reactor/sweep-driver/bot.rebase */
  botRebase(key: string, bot: string): Promise<void>;
  /** The people who can be assigned in a repo, for the hand-off picker. @req FR:reactor/actions/assign.pick */
  collaborators(repo: string): Promise<{ login: string; name?: string }[]>;
  bind(deps: { needsSweep?: (key: string) => Promise<boolean> | boolean; release?: (key: string) => void; refresh?: (key: string) => Promise<void>; relist?: () => void; autopilotAvailable?: (repo: string) => Promise<boolean>; draftReview?: (key: string) => Promise<boolean> | boolean; /** The next AI action of a PR by its group: `review` or `sweep`. @req FR:reactor/actions/run-now */ nextKind?: (key: string) => Promise<'review' | 'sweep' | undefined> | 'review' | 'sweep' | undefined }): void;
}

/** The saved actions file: `REACTOR_ACTIONS_FILE`, else `~/.xe/reactor/actions.json`. */
export function actionsFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_ACTIONS_FILE || reactorPath('actions.json');
}
/** The page state file: `REACTOR_STATE_FILE`, else `~/.xe/reactor/reactor-state.json`. */
export function stateFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_STATE_FILE || reactorPath('reactor-state.json');
}

/** Writes beside the file, then renames: a crash leaves the old file or the new one. */
/** Waits without a timer, for the short retry of a rename. */
export { renameRetry };

/** Writes the file atomically. */
export function writeAtomic(f: string, data: unknown): void { writeJsonAtomic(f, data); }

const str = (v: unknown): v is string => typeof v === 'string';
const opt = (v: unknown): boolean => v === undefined || str(v);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Whether the owner accepted this one confirm: `true` takes every one, a name or a list of names takes only those. @req FR:reactor/actions/draft.confirm */
const accepted = (body: unknown, what: string): boolean => obj(body) && (body.confirm === true || body.confirm === what || (Array.isArray(body.confirm) && body.confirm.includes(what)));
/** `owner/repo#n` with safe names: no `.` or `..` part, so a key never walks out of a folder. @req FR:reactor/sweep-driver/run.worktree.repo */
const KEY = /^(?!\.{1,2}\/)[A-Za-z0-9._-]+\/(?!\.{1,2}#)[A-Za-z0-9._-]+#\d+$/;

/** @req FR:reactor/actions/set.store.shape
 * @req FR:reactor/queue/$pr-action
 * @req FR:reactor/queue/$pr-comment
 */
export const isAction = (v: unknown): v is PrAction => obj(v) && str(v.key) && KEY.test(v.key) && (ACTION_KINDS as readonly unknown[]).includes(v.kind) && str(v.at) && opt(v.until) && opt(v.error);
export const isComment = (v: unknown): v is PrSavedComment => obj(v) && str(v.key) && KEY.test(v.key) && str(v.text) && str(v.at);

/** The coming Monday at 00:00 local time, always after `now`. @req FR:reactor/actions/set.kinds */
export function nextMonday(now: Date): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return d;
}

/** The page state, or an empty object. @req FR:reactor/queue-feed/fresh.@http.state.shape */
export function readState(f: string): Record<string, unknown> {
  try { const x: unknown = readJsonFile(f); return obj(x) ? x : {}; } catch { return {}; }
}

export interface ActionsOptions {
  file: string;
  /** The pinned PRs. @req FR:reactor/actions/pin */
  pins?: Pick<import('./pins').Pins, 'set' | 'has'>;
  now?: () => Date;
  /** The GitHub writer, signed in as the owner. Rejects when there is no sign-in. */
  writer?: () => Promise<GitHubWriter>;
  /** The agent dispatcher. */
  dispatcher?: AgentDispatcher;
  /** The `queue.repo-commands` setting. */
  settings?: () => Record<string, string>;
  /** The Autopilot label of the policy, when it sets one. */
  autopilotLabel?: () => string | undefined;
  /** The review and update commands a repo has installed, for the guidance of a Loop. @req FR:reactor/actions/dispatch.command.loop */
  prCommands?: (repo: string) => import('@xerilium/catalyst-queue/commands').PrCommands | Promise<import('@xerilium/catalyst-queue/commands').PrCommands>;
  /** Reads one PR again and tells the page. */
  refresh?: (key: string) => Promise<void>;
  /** Tells the page a snooze ended, with no GitHub read. */
  relist?: () => void;
  /** False when the repo does not have the Autopilot label. */
  autopilotAvailable?: (repo: string) => Promise<boolean>;
  /** The PRs of others the owner took on or handed off. @req FR:reactor/actions/assign */
  adopted?: Pick<import('./adopted').Adopted, 'adopt' | 'handOff'> & Partial<Pick<import('./adopted').Adopted, 'adopted'>>;
}

const FLAG = new Set<string>(FLAG_KINDS);
const DISPATCH = new Set<string>(DISPATCH_KINDS);
/** The longest wait of one timer; a longer snooze waits in more than one step. */
const MAX_TIMER = 2 ** 31 - 1;
const short = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const A_AN: Record<DispatchKind, string> = { review: 'a review of', sweep: 'a sweep of', assist: 'an assist on', loop: 'a loop on' };

/**
 * @req FR:reactor/actions/set.one
 * @req FR:reactor/actions/set.kinds
 * @req FR:reactor/actions/set.input
 * @req FR:reactor/actions/set.result
 * @req FR:reactor/actions/set.result.error
 * @req FR:reactor/actions/set.store
 * @req FR:reactor/actions/set.store.atomic
 * @req FR:reactor/actions/set.kinds.autopilot
 * @req FR:reactor/actions/snooze.until
 * @req FR:reactor/actions/snooze.until.expire
 * @req FR:reactor/actions/refresh.one
 * @req FR:reactor/actions/approve.review
 * @req FR:reactor/actions/label.toggle
 * @req FR:reactor/actions/label.undo
 * @req FR:reactor/actions/approve.review.own
 * @req FR:reactor/actions/comment.instruction
 * @req FR:reactor/actions/dispatch.record
 * @req FR:reactor/actions/dispatch.command
 * @req FR:reactor/actions/comment.input
 * @req FR:reactor/actions/comment.pending
 * @req FR:reactor/actions/comment.edit
 * @req FR:reactor/actions/comment.coexist
 */
export function createActions({ file, now = () => new Date(), writer, dispatcher, settings = () => ({}), autopilotLabel = () => undefined, prCommands, refresh: refresh0 = async () => undefined, relist: relist0 = () => undefined, autopilotAvailable: available0 = async () => true, pins, adopted }: ActionsOptions): Actions & PrEdits {
  let dep = { needsSweep: (_key: string): Promise<boolean> | boolean => false, release: (_key: string): void => undefined, refresh: refresh0, relist: relist0, autopilotAvailable: available0, draftReview: (_key: string): Promise<boolean> | boolean => false, nextKind: (_key: string): Promise<'review' | 'sweep' | undefined> | 'review' | 'sweep' | undefined => undefined };
  const refresh = (key: string) => dep.refresh(key);
  const relist = () => dep.relist();
  const subs = new Set<() => void>();
  const busy = new Set<string>();
  /** True once the owner saw the cost note of Loop in this session. @req FR:reactor/actions/loop.cost.host */
  let loopNoted = false;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const load = (): SavedActions => {
    try {
      const x: unknown = readJsonFile(file);
      if (!obj(x)) return { actions: [], comments: [] };
      const seen = new Set<string>();
      const actions = (Array.isArray(x.actions) ? x.actions : []).filter(isAction).filter((a) => !seen.has(a.key) && !!seen.add(a.key));
      const cs = new Set<string>();
      const comments = (Array.isArray(x.comments) ? x.comments : []).filter(isComment).filter((c) => !cs.has(c.key) && !!cs.add(c.key));
      return { actions, comments };
    } catch { return { actions: [], comments: [] }; }
  };
  const live = (a: PrAction) => !(a.kind === 'snooze' && a.until && Date.parse(a.until) <= now().getTime());
  /** An ask for the AI holds its PR only while its request is open: after the run ends, ends badly, or never started, it does not. @req FR:reactor/actions/set.ended */
  const asked = (a: PrAction): boolean => !dispatcher || !DISPATCH.has(a.kind) || dispatcher.list().some((r) => (r.status === 'queued' || r.status === 'claimed') && r.key.toLowerCase() === a.key.toLowerCase());
  const get = (): SavedActions => { const s = load(); return { actions: s.actions.filter(live).filter(asked), comments: s.comments }; };
  const save = (s: SavedActions) => { writeAtomic(file, s); for (const fn of subs) fn(); };
  const keyed = (key: string) => { if (!KEY.test(key)) throw new ActionError(400, 'That is not a PR.'); return key; };

  /** Tells the page when a snooze ends, so the row leaves Snoozed with no owner step. */
  const watch = (key: string, until: string) => {
    clearTimeout(timers.get(key));
    const wait = Date.parse(until) - now().getTime();
    if (!(wait > 0)) return;
    const t = setTimeout(() => { if (wait > MAX_TIMER) watch(key, until); else relist(); }, Math.min(wait, MAX_TIMER) + 50);
    t.unref?.();
    timers.set(key, t);
  };
  for (const a of get().actions) if (a.kind === 'snooze' && a.until) watch(a.key, a.until);

  const signedIn = async (): Promise<GitHubWriter> => {
    if (!writer) throw new ActionError(503, 'This version of Reactor cannot reach GitHub.');
    try { return await writer(); } catch (e) { throw new ActionError(401, e instanceof Error ? e.message : 'No GitHub sign-in.'); }
  };
  /** Reads the PR again. A failed read does not undo a step that worked. */
  const reread = async (key: string) => { await refresh(key).catch(() => undefined); };
  const setSaved = (a: PrAction) => { const s = get(); save({ ...s, actions: [...s.actions.filter((x) => x.key !== a.key), a] }); };

  let onComment: ((c: PrSavedComment) => void) | undefined;
  return {
    // The milestone and dependency edits of the owner. @req FR:reactor/actions/milestone.set @req FR:reactor/actions/blocks.click
    ...createPrEdits({
      signedIn, reread, label: (key) => prLabel(key, settings()['queue.names']),
      async locked(key, fn) {
        if (busy.has(key)) throw new ActionError(409, `Another action on ${prLabel(key, settings()['queue.names'])} is still running.`);
        busy.add(key);
        try { return await fn(); } finally { busy.delete(key); }
      },
    }),
    get onComment() { return onComment; },
    set onComment(f) { onComment = f; },
    get,
    async act(key, body) {
      keyed(key);
      const kind = obj(body) ? body.kind : undefined;
      if (!(ACTION_KINDS as readonly unknown[]).includes(kind)) throw new ActionError(400, 'That is not an action.');
      const k = kind as PrAction['kind'];
      const op = obj(body) && (body.op === 'add' || body.op === 'remove') ? body.op : undefined;
      const repo = key.slice(0, key.indexOf('#'));
      const n = Number(key.slice(key.indexOf('#') + 1));
      const at = prLabel(key, settings()['queue.names']);
      // A failed check counts as available, as the board does. @req FR:reactor/actions/set.kinds.autopilot
      if (k === 'autopilot' && !(await dep.autopilotAvailable(repo).catch(() => true))) throw new ActionError(409, NOT_AVAILABLE);
      // Approve is for the PRs of others and Autopilot for the PRs of the owner, never the other way. @req FR:reactor/actions/author.rule
      const loopKind = k === 'loop' || (k as string) === 'loop-autopilot';
      // Loop costs many tokens: Tori only proposes it, and the owner's click on the card is the start. Auto-sweep never starts one. @req FR:reactor/actions/loop.cost.owner
      if (loopKind && obj(body) && body.source === 'tori' && body.confirmed !== true) throw new ActionError(409, `Blocked: Tori only proposes a Loop. You start it from the card or the menu of ${at}.`);
      const merging = k === 'approve-merge';
      // Tori never takes a bot PR over: the owner's click does. @req FR:reactor/actions/approve.bot.merge
      if (merging && obj(body) && body.source === 'tori' && body.confirmed !== true) throw new ActionError(409, `Blocked: Tori only proposes this. You start it from the card or the menu of ${at}.`);
      if (k === 'autopilot' || k === 'approve' || merging || k === 'request-changes' || loopKind) {
        const w = await signedIn();
        const mine = (adopted?.adopted?.() ?? []).some((x) => x.toLowerCase() === key.toLowerCase()) || await (async () => { try { const [by, me] = await Promise.all([w.authoredBy(repo, n), w.me()]); return by.login.toLowerCase() === me.toLowerCase(); } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; } })();
        // A bot PR is approved, never put on Autopilot by itself. @req FR:reactor/actions/approve.bot
        const bot = k === 'approve' || merging || k === 'autopilot' || (k as string) === 'loop-autopilot' ? await w.authoredBy(repo, n).then((by) => by.bot).catch(() => false) : false;
        if (merging && !bot) throw new ActionError(409, `Blocked: Approve and merge is only for bot PRs. ${at} is by a person.`);
        if (bot && (k === 'autopilot' || (k as string) === 'loop-autopilot')) throw new ActionError(409, `Blocked: Use Approve and merge for ${at}, which a bot wrote.`);
        if (merging && !(await dep.autopilotAvailable(repo).catch(() => true))) throw new ActionError(409, NOT_AVAILABLE);
        if (k === 'autopilot' && !mine) throw new ActionError(409, `Blocked: Autopilot is only for your own PRs. ${at} is by someone else.`);
        if (loopKind && !mine) throw new ActionError(409, `Blocked: Loop is only for your own PRs. ${at} is by someone else.`);
        if (k !== 'autopilot' && !loopKind && !(bot && (k === 'approve' || merging)) && mine) throw new ActionError(409, `Blocked: You cannot ${k === 'approve' ? 'approve' : 'request changes on'} your own PR. ${at} is yours.`);
        // Loop then Autopilot is for a PR that has no Autopilot yet. @req FR:reactor/actions/loop.autopilot
        if ((k as string) === 'loop-autopilot' && await (async () => { try { const names = autopilotLabel() ? [autopilotLabel()!] : labelNames('autopilot', (await w.repoInfo(repo)).labels); for (const nm of names) if (await w.hasLabel(repo, n, nm)) return true; return false; } catch { return false; } })()) throw new ActionError(409, `Blocked: ${at} has Autopilot on already. Use Loop alone.`);
      }
      if (busy.has(key)) throw new ActionError(409, `Another action on ${at} is still running.`);
      busy.add(key);
      try {
        if (k === 'snooze') {
          const until = nextMonday(now());
          setSaved({ key, kind: k, at: now().toISOString(), until: until.toISOString() });
          watch(key, until.toISOString());
          return { key, kind: k, until: until.toISOString(), message: `Snoozed ${at} until ${short(until)}.` };
        }
        // A pin is no AI and no GitHub call: it changes a file and the list. @req FR:reactor/actions/pin
        if (k === 'pin') {
          const on = !(obj(body) && body.op === 'remove');
          if (!pins) throw new ActionError(503, 'This version of Reactor cannot pin.');
          pins.set(key, on);
          relist();
          return { key, kind: k, message: `${on ? 'Pinned' : 'Unpinned'} ${at}.` };
        }
        // The owner's click sets whose turn a PR is: one GitHub write with the owner's token. Reactor drops its own work for a PR that is not the owner's turn. @req FR:reactor/actions/assign
        if (k === 'assign-me' || k === 'hand-off' || k === 'assign-back') {
          const w = await signedIn();
          try {
            // A PR from a fork is not the owner's to take over or hand off: Reactor cannot push to it. @req FR:reactor/actions/assign.fork
            if (k !== 'assign-back' && (await w.authoredBy(repo, n)).fork) throw new ActionError(403, `${at} comes from a fork. Reactor cannot push to a fork, so it does not take over or hand off its PRs.`);
            const who = k === 'hand-off' ? (obj(body) && str(body.assignee) ? body.assignee.trim() : '') : await w.me();
            if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}|[A-Za-z0-9-]{0,34}\[bot\])$/.test(who)) throw new ActionError(400, 'Pick the person to hand it off to.');
            try { await w.assign(repo, n, [who]); } catch (e) {
              // A bot PR that GitHub will not assign stays the owner's by a local mark. @req FR:reactor/queue/rows.adopted
              if (k !== 'assign-me' || !(e instanceof WriteError) || ![403, 404, 422].includes(e.status) || !(adopted && (await w.authoredBy(repo, n)).bot)) throw e;
              adopted.adopt(key, true);
              await reread(key);
              return { key, kind: k, message: `${at} is yours in Reactor. Assign yourself on GitHub too.` };
            }
            if (k === 'hand-off') { adopted?.handOff(key, true, who); adopted?.adopt(key, false); dep.release(key); }
            else {
              adopted?.handOff(key, false);
              // The click takes over the PR of anyone, and that unlocks code changes. @req FR:reactor/sweep-driver/switch.untrusted.takeover
              if (k === 'assign-me') adopted?.adopt(key, true);
            }
            await reread(key);
            return { key, kind: k, message: k === 'hand-off' ? `Handed ${at} off to ${who}.` : `Assigned ${at} to you.` };
          } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
        }
        // Asks the reviewers again: one GitHub write with the owner's token. @req FR:reactor/actions/re-request-review
        if (k === 're-request-review') {
          const w = await signedIn();
          try {
            const who = await w.requestReview(repo, n);
            await reread(key);
            return { key, kind: k, message: who.length ? `Asked ${who.join(', ')} to review ${at} again.` : `No reviewer asked for changes on ${at}, so nobody was asked.` };
          } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
        }
        if (k === 'done' || k === 'refresh') {
          await refresh(key).catch((e: unknown) => { throw new ActionError(502, e instanceof Error ? e.message : 'The read failed.'); });
          // A PR of the owner with open threads is work: Refresh queues it. @req FR:reactor/actions/refresh.threads
          // Only the owner's click: Reactor refreshes a PR after each of its own runs, and that must never start another.
          if (k === 'refresh' && obj(body) && body.clicked === true && (await Promise.resolve(dep.needsSweep(key)).catch(() => false))) {
            // The sweep is its own action, so the refresh lets the PR go first.
            busy.delete(key);
            const swept = await this.act(key, { kind: 'sweep' }).then(() => true, () => false);
            if (swept) return { key, kind: k, message: `Refreshed ${at} and queued a sweep for its open threads.` };
          }
          return { key, kind: k, message: `Refreshed ${at}.` };
        }
        // Run now: the next AI action of the PR as an owner request, which starts before all Auto-sweep work. @req FR:reactor/actions/run-now
        if (DISPATCH.has(k) || k === 'autopilot' || (k as string) === 'run-now' || (k as string) === 'loop-autopilot') {
          // The first Loop of a session shows a one-line cost note; the setting turns it off. @req FR:reactor/actions/loop.cost.host
          if (loopKind && !accepted(body, 'loop-cost') && !loopNoted && settings()['queue.loop.confirm'] !== 'false') throw new ActionError(409, 'Loop runs several rounds and uses more tokens. Start?', { confirm: 'loop-cost' });
          // An AI run can change the comments of a draft review and break where they attach, so the owner confirms first. Autopilot is the owner's "done" act: it never asks, and its sweep waits. @req FR:reactor/actions/draft.confirm
          if (k !== 'autopilot' && !accepted(body, 'draft-review') && (await dep.draftReview(key))) throw new ActionError(409, `You have a draft review on ${at}. An AI run can change its comments and break where they attach. Confirm to run it anyway.`, { confirm: 'draft-review' });
          const w = await signedIn();
          let label: { label: string; added: boolean } | undefined;
          // A draft never merges: the owner's Autopilot click takes it out of draft first, with the owner's token. A PR that is no draft skips this; a refusal stops before the label. @req FR:reactor/actions/autopilot.ready
          let readied = false;
          if (k === 'autopilot') {
            try { await w.markReady(repo, n); readied = true; } catch (e) {
              if (!(e instanceof WriteError && e.status === 409)) throw e instanceof WriteError ? new ActionError(e.status === 403 ? 403 : statusOf(e), `${e.message} Autopilot was not added.`) : e;
            }
          }
          if (k === 'autopilot') label = await w.setLabel(repo, n, 'autopilot', 'add', autopilotLabel()).catch((e: unknown) => { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; });
          const dk: DispatchKind = k === 'autopilot' ? 'sweep' : loopKind ? 'loop' : (k as string) === 'run-now' ? ((await dep.nextKind?.(key)) ?? 'sweep') : (k as DispatchKind);
          const repoClass = repoClassOf(await w.repoInfo(repo));
          const authored = dk === 'sweep' && repoClass === 'other' ? await w.authored(repo, n) : false;
          const has = dk === 'loop' && repoClass === 'other' ? await Promise.resolve(prCommands?.(repo)).catch(() => undefined) : undefined;
          const command = dk === 'assist' ? undefined : commandFor(dk, repoClass, repo, n, settings(), authored, has);
          if (!dispatcher) throw new ActionError(503, 'This version of Reactor cannot ask an agent.');
          const origin = k === 'run-now' ? 'run-now' : k === 'autopilot' ? 'autopilot' : obj(body) && body.source === 'tori' ? 'tori' : 'owner';
          const request = dispatcher.dispatch({ key, kind: dk, repoClass, origin, ...(command ? { command } : {}), ...((k as string) === 'loop-autopilot' ? { then: 'autopilot' as const } : {}) });
          // The cost note counts as shown only when the run was accepted; a declined draft review shows it again. @req FR:reactor/actions/loop.cost.host
          if (loopKind) loopNoted = true;
          setSaved({ key, kind: dk, at: now().toISOString() });
          if (label) await reread(key);
          return { key, kind: k, request, ...(label ? { label: label.label, added: label.added } : {}), ...(readied ? { ready: true } : {}), message: label ? (readied ? `Took ${at} out of draft, added ${label.label}, and queued a sweep.` : `Added ${label.label} to ${at} and queued a sweep.`) : `Queued ${A_AN[dk]} ${at}.` };
        }
        const w = await signedIn();
        try {
          // The owner takes the bot PR over: approve, then Autopilot applied by the owner, last. The driver's merge step does the rest. @req FR:reactor/actions/approve.bot.merge
          if (k === 'approve-merge') {
            await w.markReady(repo, n).catch((e: unknown) => { if (!(e instanceof WriteError && e.status === 409)) throw e; });
            await w.approve(repo, n);
            const name = autopilotLabel();
            const names = name ? [name] : labelNames('autopilot', (await w.repoInfo(repo)).labels);
            for (const nm of names) if (await w.hasLabel(repo, n, nm)) { await w.setLabel(repo, n, 'autopilot', 'remove', name); break; }
            await w.setLabel(repo, n, 'autopilot', 'add', name);
            adopted?.handOff(key, false);
            adopted?.adopt(key, true);
            await reread(key);
            return { key, kind: k, message: `Approved ${at} and turned on Autopilot. Reactor merges it once its checks pass.` };
          }
          if (k === 'approve') {
            await w.approve(repo, n);
            await reread(key);
            return { key, kind: k, message: `Approved ${at}.` };
          }
          // A draft goes ready for review by the owner's click and token only; no agent can. @req FR:reactor/actions/ready
          if (k === 'ready') {
            await w.markReady(repo, n);
            await reread(key);
            return { key, kind: k, message: `Took ${at} out of draft.` };
          }
          // A separate Request changes review: the earlier comments are the blocker. The owner's click is the confirmation. @req FR:reactor/actions/request-changes
          // @req FR:reactor/actions/request-changes.identity
          if (k === 'request-changes') {
            const said = obj(body) && str(body.body) ? body.body.trim().slice(0, 2000) : '';
            await w.requestChanges(repo, n, said || '🤖 [AI] Changes requested: my earlier comments on this PR are still open. Please resolve them.');
            await reread(key);
            return { key, kind: k, message: `Requested changes on ${at}.` };
          }
          if (FLAG.has(k)) {
            const replaces = obj(body) && typeof body.replaces === 'string' && FLAG.has(body.replaces) ? (body.replaces as FlagKind) : undefined;
            const r = await (replaces ? w.setLabel(repo, n, k as FlagKind, op, undefined, replaces) : w.setLabel(repo, n, k as FlagKind, op));
            await reread(key);
            return { key, kind: k, label: r.label, added: r.added, message: `${r.added ? 'Added' : 'Removed'} ${r.label} ${r.added ? 'to' : 'from'} ${at}.` };
          }
        } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
        throw new ActionError(400, 'That is not an action.');
      } finally { busy.delete(key); }
    },
    async createWipLabel(repo, name) {
      try { await (await signedIn()).createLabel(repo, { name, color: '000000', description: 'Someone is working on this now; automation skips it' }); } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
    },
    async hasLabel(key, label) {
      keyed(key);
      const [repo = '', n = ''] = key.split('#');
      try { return await (await signedIn()).hasLabel(repo, Number(n), label); } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
    },
    async ensureLabel(key, label) {
      keyed(key);
      const [repo = '', n = ''] = key.split('#');
      try { const r = await (await signedIn()).ensureLabel(repo, Number(n), label); return { added: r.added }; } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
    },
    async dropLabel(key, label, o) {
      keyed(key);
      const [repo = '', n = ''] = key.split('#');
      try { const r = await (await signedIn()).setLabel(repo, Number(n), 'autopilot', 'remove', label); if (o?.reread !== false) await reread(key); return !r.added; } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
    },
    async rerunFailed(key, run) {
      keyed(key);
      const [repo = '', n = ''] = key.split('#');
      try { await (await signedIn()).rerunFailed(repo, Number(n), run); } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
    },
    clearAction(key) {
      keyed(key);
      const s = get();
      const gone = s.actions.find((x) => x.key === key);
      clearTimeout(timers.get(key));
      save({ ...s, actions: s.actions.filter((x) => x.key !== key) });
      if (gone && DISPATCH.has(gone.kind)) dispatcher?.cancel(key, gone.kind as DispatchKind, { reason: 'You cleared it.', by: 'owner' });
    },
    setComment(key, body) {
      keyed(key);
      const text = obj(body) && str(body.text) ? body.text.trim() : '';
      if (!text) throw new ActionError(400, 'The comment is empty.');
      const c: PrSavedComment = { key, text, at: now().toISOString() };
      const s = get();
      save({ ...s, comments: [...s.comments.filter((x) => x.key !== key), c] });
      try { onComment?.(c); } catch { /* A failed delivery leaves the note saved. */ }
      return c;
    },
    markComment(key, at, delivery) { const s = get(); if (!s.comments.some((x) => x.key === key && x.at === at)) return; save({ ...s, comments: s.comments.map((x) => (x.key === key && x.at === at ? { ...x, delivery } : x)) }); },
    clearComment(key) { keyed(key); const s = get(); save({ ...s, comments: s.comments.filter((x) => x.key !== key) }); },
    async prInfo(key) {
      keyed(key);
      const [repo = '', n = ''] = key.split('#');
      try { return await (await signedIn()).prInfo(repo, Number(n)); } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
    },
    // @req FR:reactor/sweep-driver/bot.rebase.gate
    async botRebase(key, bot) {
      keyed(key);
      const [repo = '', n = ''] = key.split('#');
      try {
        // Only the two bots that read a rebase request. @req FR:reactor/actions/bot.rebase.scope
        if (!/^(?:dependabot|renovate)\[bot\]$/i.test(bot)) throw new ActionError(400, `Reactor does not ask ${bot || 'that author'} to rebase.`);
        const w = await signedIn();
        const info = await w.authoredBy(repo, Number(n));
        if (info.fork) throw new ActionError(403, `${prLabel(key, settings()['queue.names'])} comes from a fork, so Reactor does not ask the bot to rebase it.`);
        // Dependabot reads a comment; Renovate reads the rebase label. @req FR:reactor/sweep-driver/bot.rebase
        if (/^renovate\[bot\]$/i.test(bot)) await w.refreshLabel(repo, Number(n), 'rebase');
        else await w.comment(repo, Number(n), '@dependabot rebase');
      } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
    },
    async collaborators(repo) {
      if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) throw new ActionError(400, 'That is not a repo.');
      try { return await (await signedIn()).collaborators(repo); } catch (e) { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; }
    },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    bind(d) { dep = { release: d.release ?? dep.release, refresh: d.refresh ?? dep.refresh, relist: d.relist ?? dep.relist, autopilotAvailable: d.autopilotAvailable ?? dep.autopilotAvailable, draftReview: d.draftReview ?? dep.draftReview, nextKind: d.nextKind ?? dep.nextKind, needsSweep: d.needsSweep ?? dep.needsSweep }; },
  };
}

/**
 * The same actions, with each owner action and each agent dispatch record written to the app log.
 * @req FR:reactor/queue-feed/fresh.log.events
 */
export function withLog(actions: Actions, log: Log): Actions {
  const logged = async <T extends { message: string }>(key: string, kind: string, run: () => Promise<T>): Promise<T> => {
    const began = Date.now();
    try {
      const r = await run();
      log.write('action', { key, kind, ok: true, ms: Date.now() - began, message: r.message });
      return r;
    } catch (e) {
      log.write('action', { key, kind, ok: false, ms: Date.now() - began, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  };
  return {
    ...actions,
    ...(actions.setMilestone ? { setMilestone: (key: string, body: unknown) => logged(key, 'milestone', () => actions.setMilestone!(key, body)) } : {}),
    ...(actions.setBlocks ? { setBlocks: (key: string, body: unknown, way?: BlockWay) => logged(key, way === 'blockedBy' ? 'blocked-by' : 'blocks', () => actions.setBlocks!(key, body, way)) } : {}),
    get onComment() { return actions.onComment; },
    set onComment(f) { actions.onComment = f; },
    async act(key, body) {
      const kind = (body as { kind?: unknown } | undefined)?.kind;
      const began = Date.now();
      try {
        const r = await actions.act(key, body);
        log.write('action', { key, kind, ok: true, ms: Date.now() - began, message: r.message });
        if (r.request) log.write('dispatch', { key, kind, request: r.request });
        return r;
      } catch (e) {
        log.write('action', { key, kind, ok: false, ms: Date.now() - began, error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    },
  };
}
