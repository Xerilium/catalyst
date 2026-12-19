import { atDefaultHome } from './home';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRegistry, dedupe, runsFile } from '../src/host/driver/registry';

const make = (max?: number) => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-runs-'));
  const file = join(dir, 'runs.json');
  let n = 0;
  return { dir, file, make: () => createRegistry({ file, now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, n)), id: () => `r${++n}`, ...(max ? { max } : {}) }) };
};

describe('registry', () => {
  // @req FR:reactor/sweep-driver/registry.record
  // @req FR:reactor/sweep-driver/$run
  // @req FR:reactor/sweep-driver/arc.backend
  it('records a run with its PR, kind, backend, pid, start, status, and figures', () => {
    const r = make().make();
    const run = r.start({ key: 'o/r#5', kind: 'sweep', backend: 'playbook', request: 'q1' });
    expect(run).toMatchObject({ id: 'r1', key: 'o/r#5', kind: 'sweep', backend: 'playbook', status: 'starting', servers: 0, attempt: 1, request: 'q1' });
    expect(run.startedAt).toMatch(/^2026-12-17T10:00:0\d\.000Z$/);
    r.update('r1', { pid: 42, status: 'running', cpu: 12.5, memMB: 300, servers: 1 });
    expect(r.get('r1')).toMatchObject({ pid: 42, status: 'running', cpu: 12.5, memMB: 300, servers: 1 });
    expect(r.active()).toHaveLength(1);
    r.finish('r1', 'done');
    expect(r.get('r1')!.endedAt).toBeDefined();
    expect(r.active()).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/registry.persist
  it('saves atomically to the file and loads it again', () => {
    const m = make();
    const r = m.make();
    r.start({ key: 'o/r#5', kind: 'review', backend: 'cli' });
    r.finish('r1', 'failed');
    expect(JSON.parse(readFileSync(m.file, 'utf8')).runs).toHaveLength(1);
    expect(readdirSync(m.dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(m.make().list()).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/registry.persist
  it('uses the env file or the reactor folder', () => {
    expect(runsFile({ REACTOR_RUNS_FILE: '/x/runs.json' })).toBe('/x/runs.json');
    expect(atDefaultHome(() => runsFile({}))).toMatch(/\.xe[\\/]reactor[\\/]runs\.json$/);
  });
  // @req FR:reactor/sweep-driver/registry.persist.prune
  it('keeps at most the newest finished runs and every active one', () => {
    const m = make(3);
    const r = m.make();
    for (let i = 0; i < 5; i++) r.finish(r.start({ key: `o/r#${i}`, kind: 'review', backend: 'cli' }).id, 'done');
    const live = r.start({ key: 'o/r#9', kind: 'sweep', backend: 'cli' });
    const all = r.list();
    expect(all.filter((x) => x.status === 'done').map((x) => x.key)).toEqual(['o/r#2', 'o/r#3', 'o/r#4']);
    expect(all.find((x) => x.id === live.id)).toBeDefined();
  });
  // @req FR:reactor/sweep-driver/registry.persist
  it('survives a corrupt file', () => {
    const m = make();
    writeFileSync(m.file, '{nope');
    expect(m.make().list()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/run.claim.reconcile
  it('reconciles runs left active by an earlier process', () => {
    const m = make();
    const a = m.make();
    a.start({ key: 'o/r#5', kind: 'sweep', backend: 'cli' });
    const b = m.make();
    expect(b.active()).toHaveLength(1);
    expect(b.reconcile()).toEqual(['r1']);
    expect(b.get('r1')).toMatchObject({ status: 'failed' });
    expect(b.active()).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/registry.@http.events
  it('tells subscribers of each change, and stops after unsubscribe', () => {
    const r = make().make();
    let n = 0;
    const off = r.subscribe(() => n++);
    r.start({ key: 'o/r#5', kind: 'review', backend: 'cli' });
    r.update('r1', { cpu: 1 });
    expect(n).toBe(2);
    off();
    r.finish('r1', 'done');
    expect(n).toBe(2);
  });
  // @req FR:reactor/sweep-driver/registry.private.body
  it('lists no prompt or token field', () => {
    const r = make().make();
    r.start({ key: 'o/r#5', kind: 'review', backend: 'cli' });
    expect(Object.keys(r.list()[0]!).sort()).toEqual(['attempt', 'backend', 'id', 'key', 'kind', 'number', 'repo', 'servers', 'startedAt', 'status']);
  });
  /**
   * @req FR:reactor/sweep-driver/registry.record.pr
   * @req FR:reactor/sweep-driver/registry.record.command
   * @req FR:reactor/sweep-driver/registry.record.with
   */
  it('records the repo, number, and title of the PR, and keeps the command and what ran it', () => {
    const r = make().make();
    const run = r.start({ key: 'o/r#5', kind: 'review', backend: 'cli', title: 'Fix the login' });
    r.update(run.id, { command: 'claude -p "/catalyst:pr-review 5"', ranWith: 'claude (local CLI)' });
    expect(r.get(run.id)).toMatchObject({ repo: 'o/r', number: 5, title: 'Fix the login', command: 'claude -p "/catalyst:pr-review 5"', ranWith: 'claude (local CLI)' });
  });
  // @req FR:reactor/sweep-driver/monitor.clear
  it('clears failed, timed-out, and gave-up runs and keeps the others', () => {
    const r = make().make();
    for (const st of ['failed', 'gaveup', 'timeout', 'done', 'cancelled'] as const) r.finish(r.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli' }).id, st);
    const live = r.start({ key: 'o/r#2', kind: 'sweep', backend: 'cli' });
    expect(r.clearFailed()).toBe(3);
    expect(r.list().map((x) => x.status).sort()).toEqual(['cancelled', 'done', 'starting']);
    expect(r.get(live.id)).toBeDefined();
    expect(r.clearFailed()).toBe(0);
  });
  // @req FR:reactor/sweep-driver/monitor.clear
  it('folds the failed rows of one request with no reason into one row on load', () => {
    const row = (id: string, request: string, status: string, error?: string) => ({ id, key: 'o/r#1', kind: 'assist', backend: 'cli', startedAt: '2026-12-17T10:00:00.000Z', status, servers: 0, attempt: 1, request, ...(error ? { error } : {}) });
    const out = dedupe([row('a', 'c1', 'failed'), row('b', 'c1', 'failed'), row('c', 'c2', 'failed'), row('d', 'c1', 'failed'), row('e', 'c1', 'done'), row('f', 'c3', 'failed', 'why'), row('g', 'c3', 'failed', 'why')] as never);
    expect(out.map((x) => [x.id, x.attempt])).toEqual([['c', 1], ['d', 3], ['e', 1], ['f', 1], ['g', 1]]);
    const m = make();
    writeFileSync(m.file, JSON.stringify({ v: 1, runs: [row('a', 'c1', 'failed'), row('b', 'c1', 'failed')] }));
    expect(m.make().list()).toHaveLength(1);
  });
});

describe('exit code', () => {
  /** @req FR:reactor/sweep-driver/registry.record */
  it('keeps the exit code of a run that ended, and answers it to the page', async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { createRegistry } = await import('../src/host/driver/registry');
    const { publicRun } = await import('../src/host/driver/routes');
    const reg = createRegistry({ file: join(mkdtempSync(join(tmpdir(), 'reactor-exit-')), 'runs.json') });
    const r = reg.start({ key: 'o/r#1', kind: 'review', backend: 'cli' });
    reg.finish(r.id, 'failed', { error: 'The agent stopped with code 2.', exitCode: 2 });
    expect(publicRun(reg.get(r.id)!)).toMatchObject({ status: 'failed', exitCode: 2 });
  });
  // @req FR:reactor/sweep-driver/governor.sessions.ai
  it('shows a status update as a check of kind status', async () => {
    const { publicRun } = await import('../src/host/driver/routes');
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { createRegistry } = await import('../src/host/driver/registry');
    const reg = createRegistry({ file: join(mkdtempSync(join(tmpdir(), 'reactor-check-')), 'runs.json') });
    const r = reg.start({ key: 'o/r#1', kind: 'update-status', backend: 'cli' });
    expect(publicRun(reg.get(r.id)!)).toMatchObject({ kind: 'status', backend: 'check' });
  });
});

describe('when of a run', () => {
  // @req FR:reactor/sweep-driver/context.history.when
  it('answers a local time with the time zone for a run that ended', async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { createRegistry } = await import('../src/host/driver/registry');
    const { publicRun } = await import('../src/host/driver/routes');
    const reg = createRegistry({ file: join(mkdtempSync(join(tmpdir(), 'reactor-when-')), 'runs.json') });
    const r = reg.start({ key: 'o/r#1', kind: 'review', backend: 'cli' });
    reg.finish(r.id, 'failed', { error: 'x' });
    expect(publicRun(reg.get(r.id)!).when).toMatch(/\d{4}.*\d{1,2}:\d{2}:\d{2}.*([A-Z]{2,5}|GMT[+-]\d+|UTC)/);
  });
});
