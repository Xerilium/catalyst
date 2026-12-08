/** Run worker: runs the playbook, records the outcome, frees the lock. */

import type { Deps, EventType, LoadedSchedule } from './types';

/**
 * Run one scheduled playbook to its end. Never throws.
 *
 * @req FR:playbook-triggers/tick.events
 * @req FR:playbook-triggers/tick.timeout
 * @req FR:playbook-triggers/tick.release
 * @req FR:playbook-triggers/tick.diagnose
 * @req FR:playbook-triggers/ledger.no-content
 */
export async function runWorker(
  deps: Deps,
  args: { schedule: LoadedSchedule; key: string; slot: number; attempt?: number }
): Promise<EventType> {
  const { schedule: s, key } = args;
  const log = (type: EventType, extra: { reason?: string; attempt?: number } = {}): void =>
    deps.store.append(s.scopeKey, { t: new Date(deps.clock.now()).toISOString(), schedule: s.id, type, key, ...extra });

  const writeLog = (text: string): void => {
    try { deps.store.writeLog(s.scopeKey, s.id, text); } catch { /* diagnostics never fail a run */ }
  };

  log('start', args.attempt ? { attempt: args.attempt } : {});
  let outcome: EventType = 'done';
  try {
    const res = await deps.process.exec({ ...deps.commands.playbook(s), timeoutMs: s.timeoutMs });
    if (res.timedOut) { outcome = 'timeout'; log('timeout', { reason: 'run exceeded its timeout' }); }
    else if (res.code !== 0) { outcome = 'failed'; log('failed', { reason: `exit ${res.code}` }); }
    else { log('done'); }
    if (outcome !== 'done') { writeLog(`${new Date(deps.clock.now()).toISOString()} ${outcome} key=${key}\n${res.stderr ?? ''}`); }
  } catch (e) {
    outcome = 'failed';
    log('failed', { reason: 'run could not start' });
    writeLog(`${new Date(deps.clock.now()).toISOString()} failed key=${key}\n${(e as Error).message}`);
  } finally {
    const state = deps.store.state(s.scopeKey, s.id);
    state.failures = outcome === 'done' ? 0 : state.failures + 1;
    deps.store.saveState(s.scopeKey, s.id, state);
    deps.store.clearLock(s.scopeKey, s.id, { key });
  }
  return outcome;
}
