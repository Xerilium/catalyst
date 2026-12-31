/**
 * The activity feed of one PR: what Reactor and its actors did for it, one row for each event, built from the History notes, the requests with their trail, the runs, the decisions, and the saved notes,
 * so it stays after a restart and shows with no live chat session. The chat merges it into its thread by time.
 * @req FR:reactor/chat/activity.feed
 */
import type { Note, Run } from './types';
import type { TrailEntry } from '../dispatch';

export type ActivityState = 'requested' | 'queued' | 'started' | 'done' | 'failed' | 'cancelled' | 'held' | 'saved' | 'delivered' | 'acked' | 'info';
export type ActivityActor = 'owner' | 'tori' | 'reactor' | 'agent';
/**
 * What the page shows when a row expands. Each field is here only when Reactor recorded it, so a missing one is never a guess.
 * @req FR:reactor/chat/activity.detail
 */
export interface ActivityDetail {
  /** What started it: Owner, Run now, Autopilot, Tori, Auto-sweep, Brief, Sweep-driver follow-up, or Decision answer. */
  trigger?: string;
  /** What was asked: the command or prompt Reactor sent, or the saved action. */
  asked?: string;
  reason?: string;
  by?: string;
  queuedAt?: string;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  /** The first line of the final report of the run. */
  outcome?: string;
  runId?: string;
  sessionId?: string;
  request?: string;
  /** The program and arguments that ran it, redacted. */
  ranWith?: string;
  ranArgs?: string[];
  /** The link of a cloud session. */
  url?: string;
}

export interface ActivityEvent {
  /** One line for the row. It never repeats the PR number or its name: the chat is for that PR. */
  summary: string;
  /** What the row shows on expand. */
  detail: ActivityDetail;
  /** Stable for one event, so a row updates in place: `req:` for a request, `run:` for a run, `note:` for a saved note (the same id as its message in the thread), `hist:` for a History row. */
  id: string;
  /** When the event began, as ISO 8601. */
  ts: string;
  /** When the row last changed. */
  updated: string;
  kind: string;
  text: string;
  state: ActivityState;
  actor: ActivityActor;
  key: string;
  /** Why it waits or failed, in plain words. */
  reason?: string;
  /** Who ended it, when the host recorded it: owner, quit, limiter, superseded, or system. */
  by?: string;
  /** The states a request or a run went through with their times, for the details of a row. */
  trail?: { at: string; state: string; reason?: string; by?: string }[];
  /** True when a failed or cancelled row has no recorded cause: the page says so and never guesses. */
  noReason?: true;
  /** A cloud run: its row is a separator line with the link of its session. @req FR:reactor/chat/activity.place */
  separator?: true;
  /** A separator line above the row, where the work moves back to this Mac. @req FR:reactor/chat/activity.place */
  before?: string;
}

export interface ActivityInput {
  key: string;
  notes: Note[];
  requests: { id: string; kind: string; status: string; at: string; origin?: string; command?: string; trail: TrailEntry[] }[];
  runs: Run[];
  decisions: { id?: string; ask: string; at: string; answered?: boolean }[];
  comments: { text: string; at: string; delivery?: 'saved' | 'delivered' | 'seen' }[];
  /** The friendly name of the PR, such as `FH API #36`. */
  label: string;
}

/** The History rows that are noise in a PR thread, or belong to the app and not to one PR. */
const NOISE = new Set(['pin', 'unpin', 'install', 'doctor', 'clean-worktrees', 'rebuild-queue', 'web-read', 'upgrade', 'feedback', 'chat', 'comment', 'update-status', 'worktree', 'clear', 'refresh']);
/** Notes saved before that say nothing the thread does not show. */
const SILENT = /^(Cleared the saved action|Saved the run report to the PR context)/;
/** The words for what started a request. */
export const ORIGIN_TEXT: Record<string, string> = { owner: 'You', 'run-now': 'You, Run now', autopilot: 'You, Autopilot', tori: 'Tori', 'auto-sweep': 'Auto-sweep', brief: 'Brief', 'follow-up': 'Auto-sweep follow-up' };
const STATE_WORD: Record<string, string> = { requested: 'requested', queued: 'waiting', started: 'started', done: 'finished', failed: 'failed', cancelled: 'cancelled', held: 'held' };
const REQUESTED = new Set(['sweep', 'review', 'assist', 'loop']);
/** The name of a saved action that has no request. */
const NAMED: Record<string, string> = { snooze: 'Snooze', approve: 'Approve', ready: 'Take out of draft', done: 'Mark done', priority: 'Priority flag', blocker: 'Blocker flag', stretch: 'Stretch flag', live: 'Live test flag', autopilot: 'Autopilot label' };
const VERB: Record<string, string> = { sweep: 'Sweep', review: 'Review', assist: 'Assist', comment: 'Comment' };
const RUN_NAME: Record<string, string> = { review: 'Review', sweep: 'Sweep', assist: 'Assist', loop: 'PR loop', 'update-status': 'Status update', server: 'Server', chat: 'Chat reply' };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ms = (iso: string) => Date.parse(iso) || 0;

/** Says who ended it when the host recorded who but no cause. */
export const BY_TEXT: Record<string, string> = { owner: 'You cancelled it.', quit: 'Stopped by quit.', limiter: 'Stopped at a resource limit. Raise the limit in Settings.', superseded: 'Replaced by a newer request.', system: 'Ended by Reactor.' };

const requestState = (status: string, trail: TrailEntry[]): { state: ActivityState; reason?: string; by?: string; updated?: string } => {
  const last = trail.at(-1);
  if (!last) return { state: status === 'queued' ? 'requested' : 'done' };
  const r = { ...(last.reason ? { reason: last.reason } : last.by ? { reason: BY_TEXT[last.by] ?? 'Ended.' } : {}), ...(last.by ? { by: last.by } : {}) };
  const u = { updated: last.at };
  switch (last.state) {
    case 'requested': return { state: 'requested', ...u };
    case 'held': case 'released': return { state: 'queued', ...r, ...u };
    case 'claimed': case 'started': return { state: 'started', ...u };
    case 'done': return { state: 'done', ...u };
    case 'failed': return { state: 'failed', ...r, ...u };
    default: return { state: 'cancelled', ...r, ...u };
  }
};

/**
 * Builds the feed in time order. `since` keeps the events that began or changed after it.
 * @req FR:reactor/chat/activity.feed
 */
export function activityOf(i: ActivityInput, since?: string, onDrop?: (n: Note) => void): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  const haveRequest = new Set(i.requests.map((r) => r.kind));
  for (const r of i.requests) {
    const s = requestState(r.status, r.trail);
    const ended = s.state === 'failed' || s.state === 'cancelled';
    out.push({ id: `req:${r.id}`, ts: r.at, updated: s.updated ?? r.at, kind: r.kind, text: `${VERB[r.kind] ?? r.kind} requested`, summary: '', detail: { ...(r.origin && ORIGIN_TEXT[r.origin] ? { trigger: ORIGIN_TEXT[r.origin]! } : {}), asked: r.command ?? (VERB[r.kind] ?? r.kind), queuedAt: r.at, request: r.id }, state: s.state, actor: r.origin === 'tori' ? 'tori' : 'owner', key: i.key, ...(s.reason ? { reason: s.reason } : ended ? { noReason: true as const } : {}), ...(s.by ? { by: s.by } : {}), trail: r.trail.map((t) => ({ at: t.at, state: t.state, ...(t.reason ? { reason: t.reason } : {}), ...(t.by ? { by: t.by } : {}) })) });
  }
  const byRequest = new Map(out.map((e) => [e.id, e]));
  for (const run of i.runs) {
    if (!same(run.key, i.key)) continue;
    // A run that served a request is part of its row: the final state, and a trail with both. @req FR:reactor/chat/activity.feed
    const row = run.request ? byRequest.get(`req:${run.request}`) : undefined;
    if (row) {
      const rs: ActivityState = run.status === 'running' || run.status === 'starting' ? 'started' : run.status === 'done' ? 'done' : run.status === 'cancelled' ? 'cancelled' : 'failed';
      const t = [...(row.trail ?? [])];
      t.push({ at: run.startedAt, state: 'started' });
      if (run.endedAt && !t.some((x) => x.state === rs)) t.push({ at: run.endedAt, state: rs, ...(run.error ? { reason: run.error } : {}), ...(run.by ? { by: run.by } : {}) });
      t.sort((a, b) => ms(a.at) - ms(b.at));
      row.trail = t;
      const end = run.endedAt ?? run.startedAt;
      Object.assign(row.detail, { startedAt: run.startedAt, runId: run.id, ...(run.endedAt ? { endedAt: run.endedAt, durationMs: Math.max(0, ms(run.endedAt) - ms(run.startedAt)) } : {}), ...(run.sessionId ? { sessionId: run.sessionId } : {}), ...(run.outcome ? { outcome: run.outcome } : {}), ...(run.command ? { asked: run.command } : {}), ...(run.ranWith ? { ranWith: run.ranWith } : {}), ...(run.ranArgs ? { ranArgs: run.ranArgs } : {}), ...(run.url ? { url: run.url } : {}) });
      if (ms(end) >= ms(row.updated)) {
        row.state = rs; row.updated = end;
        if (run.by) row.by = run.by;
        if (run.error) { row.reason = run.error; delete row.noReason; } else if (run.by && !row.reason) { row.reason = BY_TEXT[run.by] ?? 'Ended.'; delete row.noReason; }
        if (rs === 'started' || rs === 'done') { delete row.reason; delete row.noReason; }
      }
      continue;
    }
    // The messages of a chat turn already show it, so only a turn that stopped gets a row. @req FR:reactor/chat/activity.feed.chat-turn
    if (run.kind === 'chat' && ['starting', 'running', 'done'].includes(run.status)) continue;
    const state: ActivityState = run.status === 'running' || run.status === 'starting' ? 'started' : run.status === 'done' ? 'done' : run.status === 'cancelled' ? 'cancelled' : 'failed';
    out.push({ id: `run:${run.id}`, ts: run.startedAt, updated: run.endedAt ?? run.startedAt, kind: 'run', text: `Run ${STATE_WORD[state]}`, summary: '', detail: { startedAt: run.startedAt, runId: run.id, ...(run.endedAt ? { endedAt: run.endedAt, durationMs: Math.max(0, ms(run.endedAt) - ms(run.startedAt)) } : {}), ...(run.sessionId ? { sessionId: run.sessionId } : {}), ...(run.outcome ? { outcome: run.outcome } : {}), ...(run.command ? { asked: run.command } : {}), ...(run.ranWith ? { ranWith: run.ranWith } : {}), ...(run.ranArgs ? { ranArgs: run.ranArgs } : {}), ...(run.url ? { url: run.url } : {}), ...(run.request ? { request: run.request } : {}) }, state, actor: 'agent', key: i.key, ...(run.error && (state === 'failed' || state === 'cancelled') ? { reason: run.error } : run.by && (state === 'failed' || state === 'cancelled') ? { reason: BY_TEXT[run.by] ?? 'Ended.' } : state === 'failed' || state === 'cancelled' ? { noReason: true as const } : {}), ...(run.by ? { by: run.by } : {}), trail: [{ at: run.startedAt, state: 'started' }, ...(run.endedAt ? [{ at: run.endedAt, state, ...(run.error ? { reason: run.error } : {}), ...(run.by ? { by: run.by } : {}) }] : [])] });
  }
  for (const n of i.notes) {
    if (!same(n.key, i.key)) continue;
    const a = n.action ?? '';
    if (NOISE.has(a) || SILENT.test(n.text.replace(`${i.label}: `, '')) || (REQUESTED.has(a) && haveRequest.has(a))) continue;
    // A row with no human label is dropped and reported, never shown as a generic Action. @req FR:reactor/chat/activity.feed
    if (!/:\s*\S/.test(n.text) && !n.text.trim() || /^(?:[^:]*:\s*)?(?:Action|Request)?\.?$/.test(n.text.trim())) { onDrop?.(n); continue; }
    const held = /^Held\b/.test(n.text);
    out.push({
      id: `hist:${n.at}:${a || n.kind}`, ts: n.at, updated: n.at, kind: a || n.kind, text: n.text.startsWith(`${i.label}: `) ? n.text.slice(i.label.length + 2) : n.text, summary: '', detail: { ...(n.cause ? { reason: n.cause } : {}) },
      state: n.outcome === 'failed' ? 'failed' : held ? 'held' : 'info', actor: /^Tori\b/.test(n.text.replace(/^[^:]*: /, '')) || /^Tori\b/.test(n.text) ? 'tori' : n.kind === 'action' && n.action && !/^(fixed|wip|rebase|bot-rebase|park|escalate|draft-review|depends|ask|followup)$/.test(n.action) ? 'owner' : 'reactor',
      key: i.key, ...(n.cause ? { reason: n.cause } : {}),
    });
    const last = out[out.length - 1]!;
    last.detail.trigger = last.actor === 'owner' ? 'You' : last.actor === 'tori' ? 'Tori' : 'Reactor';
    if (VERB[a] || NAMED[a]) last.detail.asked = VERB[a] ?? NAMED[a]!;
  }
  for (const d of i.decisions) out.push({ id: `dec:${d.id ?? d.at}`, ts: d.at, updated: d.at, kind: 'decision', text: d.answered ? `Decision answered: ${d.ask}` : `Decision raised: ${d.ask}`, summary: '', detail: { trigger: d.answered ? 'Decision answer' : 'Reactor', queuedAt: d.at }, state: d.answered ? 'done' : 'requested', actor: 'reactor', key: i.key });
  for (const c of i.comments) out.push({ id: `note:${c.at}`, ts: c.at, updated: c.at, kind: 'message', text: c.text, summary: '', detail: { trigger: 'You', asked: 'Message the AI', queuedAt: c.at }, state: c.delivery === 'seen' ? 'acked' : c.delivery === 'delivered' ? 'delivered' : 'saved', actor: 'owner', key: i.key });
  // The row says what happened in one line, with the cause for a stop. @req FR:reactor/chat/activity.detail
  for (const e of out) {
    const run = i.runs.find((r) => r.id === e.detail.runId);
    const verb = VERB[e.kind] ?? (e.kind === 'run' ? RUN_NAME[run?.kind ?? ''] ?? 'AI run' : '');
    // A finished row says what came of it; a stopped one says why.
    const tail = e.reason ?? (e.state === 'done' ? e.detail.outcome : undefined);
    e.summary = e.id.startsWith('req:') || e.id.startsWith('run:') ? `${verb} ${STATE_WORD[e.state] ?? e.state}${tail ? `: ${tail.replace(/^./, (c) => c.toUpperCase())}` : ''}` : e.text;
  }
  // Where the work ran: a cloud run has no transcript here, so its row marks the place, and the first run after it says where the work went on. @req FR:reactor/chat/activity.place
  let cloud = false;
  for (const run of i.runs.filter((r) => same(r.key, i.key) && r.kind !== 'server' && r.kind !== 'update-status').sort((a, b) => ms(a.startedAt) - ms(b.startedAt))) {
    const e = out.find((x) => x.detail.runId === run.id);
    const inCloud = run.backend === 'cloud';
    if (e && inCloud) {
      e.separator = true;
      e.summary = `Cloud run ${e.state === 'done' ? 'finished' : e.state === 'started' ? 'started' : 'stopped'}`;
      if (run.url) e.detail.url = run.url;
    } else if (e && cloud) e.before = 'Continued on this computer';
    cloud = inCloud;
  }
  // The same words within one minute are one event.
  const seen = new Map<string, number>();
  const unique = out.filter((e) => {
    if (!e.id.startsWith('hist:')) return true;
    const last = seen.get(e.text);
    seen.set(e.text, ms(e.ts));
    return last === undefined || ms(e.ts) - last >= 60_000;
  });
  const sorted = unique.sort((a, b) => ms(a.ts) - ms(b.ts) || a.id.localeCompare(b.id));
  const cut = since ? ms(since) : 0;
  return cut ? sorted.filter((e) => ms(e.updated) > cut || ms(e.ts) > cut) : sorted;
}
