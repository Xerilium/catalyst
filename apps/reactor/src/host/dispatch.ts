/**
 * The agent dispatcher: records each step an agent is to do. It starts no agent.
 */
import { beforeFlush, lazyWritesOn, pendingText, readJsonFile, writeJsonAtomic, writeJsonLazy } from './atomic';

/** The origins of work that the owner asked for. */
export const OWNER_ORIGINS = new Set(['owner', 'run-now', 'autopilot', 'tori']);
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DispatchKind, DispatchRequest } from '@xerilium/catalyst-queue/schema';
import { reactorPath } from './userdir';
import { DISPATCH_WRITE_MS } from './limits';

export type TrailState = 'requested' | 'claimed' | 'started' | 'held' | 'released' | 'failed' | 'done' | 'cancelled' | 'dropped';
/** Who ended a request: the owner, a quit of the app, a limit or time cap, a newer request, or a step of Reactor itself. @req FR:reactor/sweep-driver/request.trail.by */
export type EndedBy = 'owner' | 'quit' | 'limiter' | 'superseded' | 'system';
export interface TrailEntry { at: string; state: TrailState; reason?: string; by?: EndedBy }

/** What a caller asks for. `command` is already filled in. */
export interface DispatchInput { /** A Loop chained to Autopilot. @req FR:reactor/actions/loop.autopilot */ then?: 'autopilot'; answer?: string; key: string; kind: DispatchKind; origin?: import('@xerilium/catalyst-queue/schema').RequestOrigin; repoClass: DispatchRequest['repoClass']; command?: string; /** Where this one request runs, over the setting. @req FR:reactor/sweep-driver/cloud.local */ runIn?: DispatchRequest['runIn']; lean?: boolean }

/**
 * The seam to whatever launches agents. This pass records; a later pass reads the queue and starts them.
 * @req FR:reactor/actions/dispatch.record
 */
export interface AgentDispatcher {
  /** Records a request, or answers the open one for the same PR and kind. */
  dispatch(input: DispatchInput): DispatchRequest;
  list(): DispatchRequest[];
  /** Marks that the chain of a request ran, so no restart or second click runs it again. @req FR:reactor/actions/loop.autopilot.once */
  markChained(id: string): boolean;
  /** Ends an open request of the PR, such as when the owner clears the mark. */
  cancel(key: string, kind?: DispatchKind, why?: { reason?: string; by: EndedBy }): void;
  /** Takes a queued request for a run. False when it is not queued any more. @req FR:reactor/sweep-driver/run.claim */
  claim(id: string): boolean;
  /** Ends a claimed request. A request the owner cancelled stays cancelled. @req FR:reactor/sweep-driver/run.output */
  finish(id: string, status: 'done' | 'failed' | 'cancelled', reason?: string, by?: EndedBy): void;
  /** Adds a state to the trail of a request; the same state and reason twice in a row adds one. @req FR:reactor/sweep-driver/request.trail */
  note(id: string, state: TrailState, reason?: string, by?: EndedBy): void;
  /** Every state a request went through, oldest first, with when and why. @req FR:reactor/sweep-driver/request.trail */
  trail(id: string): TrailEntry[];
  /** Returns one claimed request to queued, for a retry. @req FR:reactor/sweep-driver/run.retry */
  release(id: string): void;
  /** Returns each claimed request that has no live run to queued. Answers their ids. @req FR:reactor/sweep-driver/run.claim.reconcile */
  reclaim(live: Set<string>): string[];
}

/** The requests file: `REACTOR_DISPATCH_FILE`, else `~/.xe/reactor/dispatches.json`. */
export function dispatchFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_DISPATCH_FILE || reactorPath('dispatches.json');
}

const OPEN = new Set<DispatchRequest['status']>(['queued', 'claimed']);
/** The most finished requests the file keeps. */
const KEEP_DONE = 200;
const STATUS: DispatchRequest['status'][] = ['queued', 'claimed', 'done', 'failed', 'cancelled'];
const isRequest = (x: unknown): x is DispatchRequest => {
  const o = x as Record<string, unknown> | null;
  return !!o && typeof o === 'object' && typeof o.id === 'string' && typeof o.key === 'string' && typeof o.at === 'string' && ['review', 'sweep', 'assist', 'loop'].includes(String(o.kind)) && STATUS.includes(o.status as never) && (o.repoClass === 'catalyst' || o.repoClass === 'other');
};

/**
 * @req FR:reactor/actions/dispatch.record
 * @req FR:reactor/actions/dispatch.record.once
 * @req FR:reactor/actions/dispatch.record.atomic
 * @req FR:reactor/actions/dispatch.assist
 */
export function createDispatcher({ file, now = () => new Date(), id = randomUUID }: { file: string; now?: () => Date; id?: () => string }): AgentDispatcher {
  const load = (): DispatchRequest[] => {
    try { const x: unknown = read(file); return Array.isArray((x as { requests?: unknown })?.requests) ? (x as { requests: unknown[] }).requests.filter(isRequest) : []; } catch { return []; }
  };
  // A change lands on the disk a moment later, so a read takes the waiting text first. @req NFR:reactor/sweep-driver/perf.stall
  const parsed = new Map<string, { text: string; value: unknown }>();
  const onDisk = new Map<string, { sig: string; value: unknown }>();
  const read = (f: string): unknown => {
    if (waiting.has(f)) return waiting.get(f);
    const p = pendingText(f);
    if (p !== undefined) {
      const hit = parsed.get(f);
      if (hit && hit.text === p) return hit.value;
      try { const value: unknown = JSON.parse(p); parsed.set(f, { text: p, value }); return value; } catch { /* the file is read instead */ }
    }
    // A file that did not change since the last read is not parsed again. @req NFR:reactor/sweep-driver/perf.tick
    let sig = '';
    try { const st = statSync(f); sig = `${st.mtimeMs}:${st.size}`; } catch { return readJsonFile(f); }
    const hit = onDisk.get(f);
    if (hit && hit.sig === sig) return hit.value;
    const value = readJsonFile(f);
    onDisk.set(f, { sig, value });
    return value;
  };
  // A write keeps the value it wrote, so the next read parses nothing. @req NFR:reactor/sweep-driver/perf.tick
  // The value stays in memory and is written a moment later, once for a burst of changes. @req NFR:reactor/sweep-driver/perf.tick
  const waiting = new Map<string, unknown>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const drain = (): void => { clearTimeout(timer); timer = undefined; for (const [f, value] of [...waiting]) { waiting.delete(f); writeJsonLazy(f, value); } };
  beforeFlush.add(drain);
  // A request of the owner, and its claim, are on the disk before the call returns; a kill at once loses neither. @req FR:reactor/actions/dispatch.record.through
  const put = (f: string, value: unknown, through = false): void => {
    if (through) { waiting.delete(f); writeJsonAtomic(f, value); return; }
    if (!lazyWritesOn()) { writeJsonLazy(f, value); return; }
    waiting.set(f, value);
    timer ??= (() => { const t = setTimeout(drain, DISPATCH_WRITE_MS); t.unref?.(); return t; })();
  };
  const trailFile = `${file}.trail`;
  const loadTrails = (): Record<string, TrailEntry[]> => { try { const x = read(trailFile); return x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, TrailEntry[]>) : {}; } catch { return {}; } };
  const note = (rid: string, state: TrailState, reason?: string, by?: EndedBy) => {
    const cur = loadTrails();
    const list = cur[rid] ?? [];
    const last = list.at(-1);
    if (last && last.state === state && last.reason === reason && state !== 'requested') return;
    // The trail object is the one this process keeps, so a note adds to it with no copy of the other 1000.
    const all = Object.assign(cur, { [rid]: [...list, { at: now().toISOString(), state, ...(reason ? { reason: reason.slice(0, 300) } : {}), ...(by ? { by } : {}) }].slice(-30) });
    put(trailFile, all);
  };
  const save = (requests: DispatchRequest[], through = false) => {
    const open = requests.filter((r) => OPEN.has(r.status));
    const done = requests.filter((r) => !OPEN.has(r.status)).slice(-KEEP_DONE);
    put(file, { v: 1, requests: [...done, ...open].sort((a, b) => a.at.localeCompare(b.at)) }, through);
  };
  return {
    dispatch(input) {
      // A Loop costs many tokens: only the owner's click starts one, never Auto-sweep, a brief, or a follow-up. @req FR:reactor/actions/loop.cost.owner
      if (input.kind === 'loop' && input.origin !== undefined && !['owner', 'run-now', 'autopilot', 'tori'].includes(input.origin)) throw new Error('Blocked: Only you start a Loop.');
      const all = load();
      const same = (r: DispatchRequest) => r.key.toLowerCase() === input.key.toLowerCase() && r.kind === input.kind && OPEN.has(r.status);
      const open = all.find(same);
      // An ask for work that is open already counts, so a park of that work ends. @req FR:reactor/sweep-driver/wip.held.park
      if (open) { const again = { ...open, asked: (open.asked ?? 0) + 1, ...(input.origin === 'owner' || input.origin === 'run-now' ? { origin: input.origin } : {}), ...(input.then && !open.then ? { then: input.then } : {}) }; save(all.map((r) => (r.id === open.id ? again : r))); note(open.id, 'requested', 'asked again'); return again; }
      // An assist request carries no command: the agent decides what the PR needs.
      const req: DispatchRequest = { id: id(), key: input.key, kind: input.kind, ...(input.origin ? { origin: input.origin } : {}), ...(input.origin ? { origin: input.origin } : {}), repoClass: input.repoClass, ...(input.kind !== 'assist' && input.command ? { command: input.command } : {}), ...(input.runIn ? { runIn: input.runIn } : {}), ...(input.lean ? { lean: true } : {}), ...(input.then ? { then: input.then } : {}), ...(input.answer ? { answer: input.answer } : {}), status: 'queued', at: now().toISOString() };
      save([...all, req], OWNER_ORIGINS.has(String(input.origin)));
      note(req.id, 'requested');
      return req;
    },
    list: () => load(),
    claim(rid) {
      const all = load();
      if (!all.some((r) => r.id === rid && r.status === 'queued')) return false;
      save(all.map((r) => (r.id === rid ? { ...r, status: 'claimed' as const } : r)), OWNER_ORIGINS.has(String(all.find((r) => r.id === rid)?.origin)));
      note(rid, 'claimed');
      return true;
    },
    finish(rid, status, reason, by) {
      const all = load();
      if (!all.some((r) => r.id === rid && r.status === 'claimed')) return;
      save(all.map((r) => (r.id === rid ? { ...r, status } : r)));
      note(rid, status, reason, by);
    },
    markChained(rid) {
      const all = load();
      const r = all.find((x) => x.id === rid);
      if (!r?.then || r.chained) return false;
      save(all.map((x) => (x.id === rid ? { ...x, chained: true } : x)));
      return true;
    },
    note,
    trail: (rid) => loadTrails()[rid] ?? [],
    release(rid) {
      const all = load();
      if (!all.some((r) => r.id === rid && r.status === 'claimed')) return;
      save(all.map((r) => (r.id === rid ? { ...r, status: 'queued' as const } : r)));
      note(rid, 'released');
    },
    reclaim(live) {
      const all = load();
      const stale = all.filter((r) => r.status === 'claimed' && !live.has(r.id)).map((r) => r.id);
      if (stale.length) save(all.map((r) => (stale.includes(r.id) ? { ...r, status: 'queued' as const } : r)));
      return stale;
    },
    cancel(key, kind, why) {
      const all = load();
      if (!all.some((r) => OPEN.has(r.status) && r.key.toLowerCase() === key.toLowerCase() && (!kind || r.kind === kind))) return;
      const hit = (r: DispatchRequest) => OPEN.has(r.status) && r.key.toLowerCase() === key.toLowerCase() && (!kind || r.kind === kind);
      for (const r of all.filter(hit)) note(r.id, 'dropped', why?.reason, why?.by);
      save(all.map((r) => (hit(r) ? { ...r, status: 'cancelled' as const } : r)));
    },
  };
}
