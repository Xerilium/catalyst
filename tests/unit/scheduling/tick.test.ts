/**
 * Tests for the heartbeat tick.
 */

import { tick } from '../../../src/scheduling/tick';
import { harness, sched } from './fakes';

const NOW = '2026-11-19T10:02:00Z';
const withCheck = (over = {}) => sched({ check: { script: '.xe/g.sh' }, ...over });

describe('tick', () => {
  // @req FR:playbook-triggers/tick.stop
  it('starts nothing while STOP exists', async () => {
    const h = harness([sched()], NOW);
    h.store.stop = true;
    await tick(h.deps);
    expect(h.spawned).toEqual([]);
    expect(h.store.log).toEqual([]);
  });

  // @req FR:playbook-triggers/tick.paused
  it('skips paused and disabled schedules', async () => {
    const h = harness([sched({ id: 'a' }), sched({ id: 'b', enabled: false })], NOW);
    h.store.saveState('repo-x', 'a', { paused: true, failures: 0 });
    await tick(h.deps);
    expect(h.spawned).toEqual([]);
  });

  // @req FR:playbook-triggers/tick.host
  it('skips a schedule pinned to another host', async () => {
    const h = harness([sched({ host: 'other' })], NOW, 'laptop');
    await tick(h.deps);
    expect(h.spawned).toEqual([]);
  });

  // @req FR:playbook-triggers/ledger.state
  it('records first and last tick without running pre-existing slots', async () => {
    const h = harness([sched()], NOW);
    await tick(h.deps);
    const st = h.store.state('repo-x', 'job');
    expect(st.firstTick).toBe(Date.parse(NOW));
    expect(st.lastTick).toBe(Date.parse(NOW));
    // the 10:00 slot is after first tick? no: it is before, so nothing runs on the very first tick
    expect(h.spawned).toEqual([]);
  });

  // @req FR:playbook-triggers/tick.@internal
  // @req FR:playbook-triggers/tick.start
  // @req FR:playbook-triggers/tick.start.inputs
  // @req FR:playbook-triggers/tick.start.cwd
  // @req FR:playbook-triggers/tick.tokens
  it('starts a detached worker for a due slot with no check', async () => {
    const h = harness([sched()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    await tick(h.deps);
    expect(h.spawned).toHaveLength(1);
    expect(h.spawned[0]).toEqual({ file: 'worker', args: ['job', 'job@2026-11-19T10:00:00.000Z', String(Date.parse('2026-11-19T10:00:00Z'))] });
    expect(h.execs).toEqual([]);
    expect(h.store.types()).toEqual(['due']);
    expect(h.store.lock('repo-x', 'job')).toMatchObject({ key: 'job@2026-11-19T10:00:00.000Z' });
  });

  describe('check', () => {
    const prime = (h: ReturnType<typeof harness>) =>
      h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });

    // @req FR:playbook-triggers/tick.check
    // @req FR:playbook-triggers/tick.check.contract
    it('starts the run when the last output line starts with run', async () => {
      const h = harness([withCheck()], NOW);
      prime(h);
      h.checkResult.value = { code: 0, stdout: 'checking\nrun 3 PRs changed\n', timedOut: false };
      await tick(h.deps);
      expect(h.execs).toHaveLength(1);
      expect(h.spawned).toHaveLength(1);
    });

    // @req FR:playbook-triggers/tick.check.skip
    it('records skip with the reason and starts nothing', async () => {
      const h = harness([withCheck()], NOW);
      prime(h);
      h.checkResult.value = { code: 0, stdout: 'skip nothing changed\n', timedOut: false };
      await tick(h.deps);
      expect(h.spawned).toEqual([]);
      expect(h.store.log.map((e) => [e.type, e.reason])).toEqual([['due', undefined], ['skip', 'nothing changed']]);
    });

    // @req FR:playbook-triggers/tick.check.error
    it.each([
      ['non-zero exit', { code: 1, stdout: 'run\n', timedOut: false }],
      ['timeout', { code: null, stdout: '', timedOut: true }],
      ['neither word', { code: 0, stdout: 'hello\n', timedOut: false }],
    ])('records failed on %s', async (_n, result) => {
      const h = harness([withCheck()], NOW);
      prime(h);
      h.checkResult.value = result;
      await tick(h.deps);
      expect(h.spawned).toEqual([]);
      expect(h.store.types()).toEqual(['due', 'failed']);
    });

    // @req FR:playbook-triggers/tick.check.timeout
    it('gives the check a timeout, 30 seconds by default', async () => {
      const h = harness([withCheck()], NOW);
      prime(h);
      await tick(h.deps);
      expect(h.execs[0].timeoutMs).toBe(30_000);
    });

    it('tries the next due slot after a skip', async () => {
      const h = harness([withCheck({ catchUp: 'all', on: [{ every: '5m' }] })], '2026-11-19T09:47:00Z');
      prime(h);
      const outs = ['skip a', 'skip b', 'run c'];
      h.checkResult.value = () => ({ code: 0, stdout: outs.shift() ?? 'skip z', timedOut: false });
      await tick(h.deps);
      expect(h.store.types()).toContain('skip');
      expect(h.spawned).toHaveLength(1);
    });
  });

  // @req FR:playbook-triggers/tick.concurrency
  it('does not start a schedule whose run holds a live lock', async () => {
    const h = harness([sched()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    h.alive.add(7);
    h.store.setLock('repo-x', 'job', { pid: 7, key: 'job@old', started: Date.parse(NOW) - 60_000 });
    await tick(h.deps);
    expect(h.spawned).toEqual([]);
  });

  // @req FR:playbook-triggers/tick.concurrency.stale
  // @req FR:playbook-triggers/tick.dead
  it('clears a stale lock and records failed for the dead run', async () => {
    const h = harness([sched()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    h.store.setLock('repo-x', 'job', { pid: 7, key: 'job@2026-11-19T09:00:00.000Z', started: 1 });
    h.store.append('repo-x', { t: 'x', schedule: 'job', type: 'start', key: 'job@2026-11-19T09:00:00.000Z' });
    await tick(h.deps);
    expect(h.store.log.some((e) => e.type === 'failed' && e.key === 'job@2026-11-19T09:00:00.000Z')).toBe(true);
    expect(h.spawned).toHaveLength(1);
  });

  // @req FR:playbook-triggers/tick.dead
  it('records failed for a worker that died before writing start', async () => {
    const h = harness([sched()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    h.store.setLock('repo-x', 'job', { pid: 7, key: 'job@2026-11-19T10:00:00.000Z', started: Date.parse(NOW) - 60_000 });
    await tick(h.deps);
    expect(h.store.log.some((e) => e.type === 'failed' && e.reason === 'worker exited')).toBe(true);
  });

  // @req FR:playbook-triggers/tick.concurrency.stale.expired
  it('clears a lock that outlived the run timeout even when its pid is alive', async () => {
    const h = harness([sched()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    h.alive.add(7);
    h.store.setLock('repo-x', 'job', { pid: 7, key: 'job@old', started: Date.parse(NOW) - 3 * 3600_000 });
    await tick(h.deps);
    expect(h.spawned).toHaveLength(1);
  });

  // @req FR:playbook-triggers/tick.concurrency.check
  it('holds the lock during the check so an overlapping tick starts nothing', async () => {
    const h = harness([withCheck()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    let release: () => void = () => undefined;
    h.deps.process.exec = () => new Promise((resolve) => { release = () => resolve({ code: 0, stdout: 'run\n', timedOut: false }); });
    const first = tick(h.deps);
    await new Promise((r) => setImmediate(r));
    await tick(h.deps);
    release();
    await first;
    expect(h.spawned).toHaveLength(1);
  });

  it('frees the lock after a skip', async () => {
    const h = harness([withCheck()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    h.checkResult.value = { code: 0, stdout: 'skip no work\n', timedOut: false };
    await tick(h.deps);
    expect(h.store.lock('repo-x', 'job')).toBeUndefined();
  });

  it('keeps a pause set while the check was running', async () => {
    const h = harness([withCheck()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    h.deps.process.exec = async () => {
      h.store.saveState('repo-x', 'job', { ...h.store.state('repo-x', 'job'), paused: true });
      return { code: 1, stdout: '', timedOut: false };
    };
    await tick(h.deps);
    expect(h.store.state('repo-x', 'job')).toMatchObject({ paused: true, failures: 1 });
  });

  // @req FR:playbook-triggers/tick.escalate
  it('pauses and escalates once when retries are exhausted', async () => {
    const h = harness([sched({ retry: { max: 1, backoffMs: 1000, on: ['error'] } })], '2026-11-19T10:30:00Z');
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 2 });
    const key = 'job@2026-11-19T10:00:00.000Z';
    for (const t of ['10:01', '10:10']) {
      h.store.append('repo-x', { t: `2026-11-19T${t}:00.000Z`, schedule: 'job', type: 'failed', key });
    }
    await tick(h.deps);
    await tick(h.deps);
    expect(h.store.types().filter((x) => x === 'escalated')).toHaveLength(1);
    expect(h.store.state('repo-x', 'job').paused).toBe(true);
    expect(h.spawned).toEqual([]);
  });

  // @req FR:playbook-triggers/catchup.policy.record
  it('records missed slots', async () => {
    const h = harness([sched()], '2026-11-19T10:07:00Z');
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T08:30:00Z'), paused: false, failures: 0 });
    await tick(h.deps);
    expect(h.store.types().filter((x) => x === 'missed')).toHaveLength(1);
  });

  // @req FR:playbook-triggers/tick.input
  it('loads every schedule from the source', async () => {
    const h = harness([sched({ id: 'a' }), sched({ id: 'b', scopeKey: 'user', scope: 'user' })], NOW);
    for (const [k, id] of [['repo-x', 'a'], ['user', 'b']]) {
      h.store.saveState(k, id, { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    }
    await tick(h.deps);
    expect(h.spawned.map((s) => s.args[0]).sort()).toEqual(['a', 'b']);
  });

  // @req FR:playbook-triggers/config.invalid
  it('reports source errors without stopping other schedules', async () => {
    const h = harness([sched()], NOW);
    h.deps.source = { load: () => ({ schedules: [sched()], errors: ['bad.yaml: on'], warnings: [] }) };
    const r = await tick(h.deps);
    expect(r.errors).toEqual(['bad.yaml: on']);
  });

  // @req FR:playbook-triggers/tick.exit
  // @req FR:playbook-triggers/tick.output
  it('returns failed schedule lines and never throws on a check crash', async () => {
    const h = harness([withCheck()], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });
    h.deps.process.exec = async () => { throw new Error('boom'); };
    const r = await tick(h.deps);
    expect(r.errors.join()).toMatch(/job/);
  });
});

describe('tick lock ownership and late stop', () => {
  const prime = (h: ReturnType<typeof harness>) =>
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 0 });

  // @req FR:playbook-triggers/tick.stop.late
  it('starts nothing when STOP appears while the check runs', async () => {
    const h = harness([withCheck()], NOW);
    prime(h);
    h.deps.process.exec = async () => { h.store.stop = true; return { code: 0, stdout: 'run\n', timedOut: false }; };
    await tick(h.deps);
    expect(h.spawned).toEqual([]);
    expect(h.store.lock('repo-x', 'job')).toBeUndefined();
    // @req FR:playbook-triggers/tick.stop.late
    expect(h.store.types()).not.toContain('skip');
    h.store.stop = false;
    h.deps.process.exec = async () => ({ code: 0, stdout: 'run\n', timedOut: false });
    await tick(h.deps);
    expect(h.spawned).toHaveLength(1);
  });

  // @req FR:playbook-triggers/tick.stop.late
  it('starts nothing when a pause arrives while the check runs', async () => {
    const h = harness([withCheck()], NOW);
    prime(h);
    h.deps.process.exec = async () => {
      h.store.saveState('repo-x', 'job', { ...h.store.state('repo-x', 'job'), paused: true });
      return { code: 0, stdout: 'run\n', timedOut: false };
    };
    await tick(h.deps);
    expect(h.spawned).toEqual([]);
  });

  // @req FR:playbook-triggers/tick.concurrency.owner
  it('does not clear a lock that now belongs to another run', () => {
    const h = harness([sched()], NOW);
    h.store.setLock('repo-x', 'job', { pid: 9, key: 'job@new', started: 5 });
    h.store.clearLock('repo-x', 'job', { key: 'job@old' });
    expect(h.store.lock('repo-x', 'job')?.key).toBe('job@new');
    h.store.clearLock('repo-x', 'job', { key: 'job@new' });
    expect(h.store.lock('repo-x', 'job')).toBeUndefined();
  });
});

describe('manual runs and warnings', () => {
  // @req FR:playbook-triggers/tick.escalate.manual
  it('does not pause a schedule for a failed manual run', async () => {
    const h = harness([sched({ retry: { max: 0, backoffMs: 1000, on: ['error'] } })], NOW);
    h.store.saveState('repo-x', 'job', { firstTick: Date.parse('2026-11-19T09:30:00Z'), paused: false, failures: 1 });
    h.store.append('repo-x', { t: '2026-11-19T10:01:00.000Z', schedule: 'job', type: 'failed', key: 'job@manual-2026-11-19T10:00:00.000Z' });
    await tick(h.deps);
    expect(h.store.types()).not.toContain('escalated');
    expect(h.store.state('repo-x', 'job').paused).toBe(false);
  });

  it('returns load warnings', async () => {
    const h = harness([sched()], NOW);
    h.deps.source = { load: () => ({ schedules: [], errors: [], warnings: ['/r: not on its default branch'] }) };
    expect((await tick(h.deps)).warnings).toEqual(['/r: not on its default branch']);
  });
});
