/**
 * The agent dispatcher: records each step an agent is to do. It starts no agent.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DispatchKind, DispatchRequest } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from './actions';

/** What a caller asks for. `command` is already filled in. */
export interface DispatchInput { key: string; kind: DispatchKind; repoClass: DispatchRequest['repoClass']; command?: string }

/**
 * The seam to whatever launches agents. This pass records; a later pass reads the queue and starts them.
 * @req FR:reactor/actions/dispatch.record
 */
export interface AgentDispatcher {
  /** Records a request, or answers the open one for the same PR and kind. */
  dispatch(input: DispatchInput): DispatchRequest;
  list(): DispatchRequest[];
  /** Ends an open request of the PR, such as when the owner clears the mark. */
  cancel(key: string, kind?: DispatchKind): void;
}

/** The requests file: `REACTOR_DISPATCH_FILE`, else `~/.catalyst/dispatches.json`. */
export function dispatchFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_DISPATCH_FILE || join(homedir(), '.catalyst', 'dispatches.json');
}

const OPEN = new Set<DispatchRequest['status']>(['queued', 'claimed']);
/** The most finished requests the file keeps. */
const KEEP_DONE = 200;
const STATUS: DispatchRequest['status'][] = ['queued', 'claimed', 'done', 'failed', 'cancelled'];
const isRequest = (x: unknown): x is DispatchRequest => {
  const o = x as Record<string, unknown> | null;
  return !!o && typeof o === 'object' && typeof o.id === 'string' && typeof o.key === 'string' && typeof o.at === 'string' && ['review', 'sweep', 'assist'].includes(String(o.kind)) && STATUS.includes(o.status as never) && (o.repoClass === 'catalyst' || o.repoClass === 'other');
};

/**
 * @req FR:reactor/actions/dispatch.record
 * @req FR:reactor/actions/dispatch.record.once
 * @req FR:reactor/actions/dispatch.record.atomic
 * @req FR:reactor/actions/dispatch.assist
 */
export function createDispatcher({ file, now = () => new Date(), id = randomUUID }: { file: string; now?: () => Date; id?: () => string }): AgentDispatcher {
  const load = (): DispatchRequest[] => {
    try { const x: unknown = JSON.parse(readFileSync(file, 'utf8')); return Array.isArray((x as { requests?: unknown })?.requests) ? (x as { requests: unknown[] }).requests.filter(isRequest) : []; } catch { return []; }
  };
  const save = (requests: DispatchRequest[]) => {
    const open = requests.filter((r) => OPEN.has(r.status));
    const done = requests.filter((r) => !OPEN.has(r.status)).slice(-KEEP_DONE);
    writeAtomic(file, { v: 1, requests: [...done, ...open].sort((a, b) => a.at.localeCompare(b.at)) });
  };
  return {
    dispatch(input) {
      const all = load();
      const same = (r: DispatchRequest) => r.key.toLowerCase() === input.key.toLowerCase() && r.kind === input.kind && OPEN.has(r.status);
      const open = all.find(same);
      if (open) return open;
      // An assist request carries no command: the agent decides what the PR needs.
      const req: DispatchRequest = { id: id(), key: input.key, kind: input.kind, repoClass: input.repoClass, ...(input.kind !== 'assist' && input.command ? { command: input.command } : {}), status: 'queued', at: now().toISOString() };
      save([...all, req]);
      return req;
    },
    list: () => load(),
    cancel(key, kind) {
      const all = load();
      if (!all.some((r) => OPEN.has(r.status) && r.key.toLowerCase() === key.toLowerCase() && (!kind || r.kind === kind))) return;
      save(all.map((r) => (OPEN.has(r.status) && r.key.toLowerCase() === key.toLowerCase() && (!kind || r.kind === kind) ? { ...r, status: 'cancelled' as const } : r)));
    },
  };
}
