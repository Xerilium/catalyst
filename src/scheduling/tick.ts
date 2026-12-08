/**
 * Heartbeat tick: decide what is due, run the check, start a detached worker.
 * Never calls an AI provider.
 */

import type { Deps, EventType, LoadedSchedule } from './types';
import { computeDue, exhaustedKeys } from './due';

export interface TickResult {
  /** One line per problem: bad schedule files and failed schedules */
  errors: string[];
  /** Load warnings, such as a checkout parked off its default branch */
  warnings: string[];
  started: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

function record(deps: Deps, s: LoadedSchedule, type: EventType, key: string, extra: { reason?: string; attempt?: number } = {}): void {
  deps.store.append(s.scopeKey, { t: iso(deps.clock.now()), schedule: s.id, type, key, ...extra });
}

/**
 * Check contract: the last output line starts with `run` or `skip`.
 *
 * @req FR:playbook-triggers/tick.check.contract
 */
export function parseCheck(stdout: string): { verdict: 'run' | 'skip'; reason?: string } | undefined {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const m = /^(run|skip)\b\s*(.*)$/i.exec(lines[lines.length - 1] ?? '');
  if (!m) { return undefined; }
  return { verdict: m[1].toLowerCase() as 'run' | 'skip', ...(m[2] ? { reason: m[2].slice(0, 200) } : {}) };
}

/**
 * Start the detached worker; the lock already exists, so point it at the worker.
 *
 * @req FR:playbook-triggers/tick.start
 */
export function startWorker(deps: Deps, s: LoadedSchedule, key: string, slot: number): void {
  const { pid } = deps.process.spawnDetached(deps.commands.worker(s, key, slot));
  deps.store.setLock(s.scopeKey, s.id, { pid, key, started: deps.clock.now() });
}

const LOCK_SLACK_MS = 5 * 60_000;

/**
 * Free a stale lock. A lock is stale when its process is gone, or it outlived the run timeout
 * (a reused process ID after a reboot). A run with no end event counts as failed.
 *
 * @req FR:playbook-triggers/tick.concurrency
 * @req FR:playbook-triggers/tick.concurrency.stale
 * @req FR:playbook-triggers/tick.concurrency.stale.expired
 * @req FR:playbook-triggers/tick.concurrency.owner
 * @req FR:playbook-triggers/tick.dead
 */
function reapLock(deps: Deps, s: LoadedSchedule): boolean {
  const lock = deps.store.lock(s.scopeKey, s.id);
  if (!lock) { return false; }
  const expired = deps.clock.now() - lock.started > s.timeoutMs + LOCK_SLACK_MS;
  if (!expired && deps.process.isAlive(lock.pid)) { return true; }
  const last = deps.store.events(s.scopeKey, s.id).filter((e) => e.key === lock.key && e.type !== 'due' && e.type !== 'retry').pop();
  if (last === undefined || last.type === 'start') { record(deps, s, 'failed', lock.key, { reason: 'worker exited' }); }
  deps.store.clearLock(s.scopeKey, s.id, { key: lock.key, started: lock.started });
  return false;
}

/**
 * @req FR:playbook-triggers/tick.paused
 * @req FR:playbook-triggers/tick.host
 * @req FR:playbook-triggers/tick.check
 * @req FR:playbook-triggers/tick.check.skip
 * @req FR:playbook-triggers/tick.check.error
 * @req FR:playbook-triggers/tick.check.timeout
 * @req FR:playbook-triggers/tick.concurrency.check
 * @req FR:playbook-triggers/tick.stop.late
 * @req FR:playbook-triggers/tick.retry
 * @req FR:playbook-triggers/tick.escalate
 * @req FR:playbook-triggers/ledger.state
 */
async function tickOne(deps: Deps, s: LoadedSchedule, errors: string[]): Promise<boolean> {
  const now = deps.clock.now();
  const state = deps.store.state(s.scopeKey, s.id);
  state.firstTick ??= now;
  state.lastTick = now;
  deps.store.saveState(s.scopeKey, s.id, state);
  if (!s.enabled || state.paused || (s.host && s.host !== deps.host)) { return false; }
  if (reapLock(deps, s)) { return false; }

  const events = deps.store.events(s.scopeKey, s.id);
  const exhausted = exhaustedKeys(s, events);
  if (exhausted.length > 0) {
    for (const key of exhausted) { record(deps, s, 'escalated', key, { reason: 'retries exhausted' }); }
    state.paused = true;
    deps.store.saveState(s.scopeKey, s.id, state);
    errors.push(`${s.id}: paused after retries ran out (${exhausted.join(', ')})`);
    return false;
  }

  const { due, missed } = computeDue({ schedule: s, now, firstTick: state.firstTick, events });
  for (const m of missed) { record(deps, s, 'missed', m.key); }

  for (const d of due) {
    if (!deps.store.acquire(s.scopeKey, s.id, { pid: process.pid, key: d.key, started: deps.clock.now() })) { return false; }
    record(deps, s, d.attempt > 1 ? 'retry' : 'due', d.key, d.attempt > 1 ? { attempt: d.attempt } : {});
    const check = deps.commands.check(s);
    if (check) {
      let out;
      try {
        out = await deps.process.exec(check);
      } catch (e) {
        deps.store.clearLock(s.scopeKey, s.id, { key: d.key });
        record(deps, s, 'failed', d.key, { reason: 'check could not start' });
        errors.push(`${s.id}: check could not start: ${(e as Error).message}`);
        continue;
      }
      const verdict = out.timedOut || out.code !== 0 ? undefined : parseCheck(out.stdout);
      if (!verdict) {
        const reason = out.timedOut ? 'check timed out' : out.code !== 0 ? `check exit ${out.code}` : 'check printed neither run nor skip';
        deps.store.clearLock(s.scopeKey, s.id, { key: d.key });
        record(deps, s, 'failed', d.key, { reason });
        const fresh = deps.store.state(s.scopeKey, s.id);
        deps.store.saveState(s.scopeKey, s.id, { ...fresh, failures: fresh.failures + 1 });
        errors.push(`${s.id}: ${reason}`);
        continue;
      }
      if (verdict.verdict === 'skip') {
        deps.store.clearLock(s.scopeKey, s.id, { key: d.key });
        record(deps, s, 'skip', d.key, verdict.reason ? { reason: verdict.reason } : {});
        continue;
      }
    }
    // A pause or STOP that arrived while the check ran still wins
    if (deps.store.stopped() || deps.store.state(s.scopeKey, s.id).paused) {
      deps.store.clearLock(s.scopeKey, s.id, { key: d.key });
      return false; // the slot stays due, so it catches up after resume
    }
    startWorker(deps, s, d.key, d.slot);
    return true;
  }
  return false;
}

/**
 * One heartbeat over every schedule the source returns.
 *
 * @req FR:playbook-triggers/tick.@internal
 * @req FR:playbook-triggers/tick.input
 * @req FR:playbook-triggers/tick.tokens
 * @req FR:playbook-triggers/tick.stop
 * @req FR:playbook-triggers/tick.exit
 * @req FR:playbook-triggers/tick.output
 * @req NFR:playbook-triggers/idle-cost
 */
export async function tick(deps: Deps): Promise<TickResult> {
  const { schedules, errors: loadErrors, warnings } = deps.source.load();
  const result: TickResult = { errors: [...loadErrors], warnings, started: 0 };
  if (deps.store.stopped()) { return result; }
  for (const s of schedules) {
    try {
      if (await tickOne(deps, s, result.errors)) { result.started += 1; }
    } catch (e) {
      result.errors.push(`${s.id}: ${(e as Error).message}`);
    }
  }
  return result;
}

/**
 * Manual run: skips the check and the slot math, still honors STOP and the lock.
 *
 * @req FR:cli-schedule/schedule.run
 * @req FR:cli-schedule/schedule.run.stop
 */
export function runNow(deps: Deps, s: LoadedSchedule): { key: string } | { blocked: string } {
  if (deps.store.stopped()) { return { blocked: 'a STOP file exists' }; }
  if (reapLock(deps, s)) { return { blocked: 'the schedule is already running' }; }
  const now = deps.clock.now();
  const key = `${s.id}@manual-${iso(now)}`;
  if (!deps.store.acquire(s.scopeKey, s.id, { pid: process.pid, key, started: now })) {
    return { blocked: 'the schedule is already running' };
  }
  record(deps, s, 'due', key, { reason: 'manual' });
  startWorker(deps, s, key, now);
  return { key };
}
