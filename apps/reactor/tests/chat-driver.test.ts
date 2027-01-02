import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDispatcher } from '../src/host/dispatch';
import { createDriver, type Clock } from '../src/host/driver/driver';
import type { Outcome, SweepExecutor, Work } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import type { Sampler } from '../src/host/driver/sampler';

const clock: Clock = { now: () => 0, every: () => () => undefined, after: () => () => undefined };
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise<void>((r) => setTimeout(r, 0)); };

function rig(o: { present?: boolean; sessions?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-chatdrv-'));
  let n = 0;
  const values: Record<string, string> = { 'queue.agent.auto': 'true', 'queue.agent.maxSessions': o.sessions ?? '3' };
  const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, n++)), id: () => `q${n}` });
  const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++n}` });
  const started: Work[] = [];
  const gates: (() => void)[] = [];
  const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (w) => new Promise<Outcome>((ok) => { started.push(w); gates.push(() => ok({ status: 'done' } as Outcome)); }) };
  const sampler: Sampler = { machine: async () => ({ cpu: 10, mem: 10 }), tree: async () => new Map() };
  const calls: string[] = [];
  const wip = { label: () => 'Status: WIP', ensure: async (k: string) => { calls.push(`add ${k}`); return { added: !o.present }; }, drop: async (k: string) => { calls.push(`drop ${k}`); } };
  const driver = createDriver({ executors: [ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry, governor: createGovernor({ limits: () => parseLimits(values) }), sampler, values: () => values, clock, file: join(dir, 'driver.json'), wip });
  return { driver, registry, dispatcher, started, calls, gates };
}

describe('chat seam of the driver', () => {
  // @req FR:reactor/chat/own.one
  // @req FR:reactor/chat/own.never
  it('holds the PR for a chat turn so no run starts on it, and lets the run start when the turn ends', async () => {
    const r = rig();
    r.driver.start();
    const c = r.driver.chat.begin('o/r#1');
    expect(c.ok).toBe(true);
    r.dispatcher.dispatch({ key: 'o/r#1', kind: 'review', repoClass: 'catalyst', command: '/c review' });
    await r.driver.tick();
    await flush();
    expect(r.started).toHaveLength(0);
    expect(r.driver.chat.begin('o/r#1')).toMatchObject({ ok: false });
    if (c.ok) await r.driver.chat.end(c.runId, { ok: true, changed: false });
    await r.driver.tick();
    await flush();
    expect(r.started.map((w) => w.key)).toEqual(['o/r#1']);
  });
  // @req FR:reactor/chat/own.busy
  it('names the run that uses the PR, and never lists a chat run as the user of the PR', async () => {
    const r = rig();
    expect(r.driver.chat.busyBy('o/r#1')).toBeUndefined();
    const c = r.driver.chat.begin('o/r#1');
    expect(r.driver.chat.busyBy('o/r#1')).toBeUndefined();
    if (c.ok) await r.driver.chat.end(c.runId, { ok: true, changed: false });
  });
  // @req FR:reactor/chat/work.count
  // @req FR:reactor/chat/work.count.over
  // @req FR:reactor/chat/work.monitor
  it('starts a chat at once even when the cap is full, counts it, shows it as Chat, and lets automation start only when the count is back under the cap', async () => {
    const r = rig({ sessions: '1' });
    r.driver.start();
    r.dispatcher.dispatch({ key: 'o/r#8', kind: 'review', repoClass: 'catalyst', command: '/c review' });
    await r.driver.tick();
    await flush();
    expect(r.started.map((w) => w.key)).toEqual(['o/r#8']);
    // The cap of 1 is full, and a chat still starts.
    const a = r.driver.chat.begin('o/r#1');
    expect(a.ok).toBe(true);
    const v = r.driver.view();
    expect(v.flyout?.sessions.reactor).toBe(2);
    expect(v.flyout?.active.flatMap((g) => g.runs).filter((x) => x.kind === 'chat')).toHaveLength(1);
    expect(v.sessions?.filter((s) => s.kindLabel === 'Chat')).toHaveLength(1);
    // Automation starts nothing new while the count is at or over the cap.
    r.dispatcher.dispatch({ key: 'o/r#9', kind: 'review', repoClass: 'catalyst', command: '/c review' });
    r.gates[0]!();
    await flush();
    await r.driver.tick();
    await flush();
    expect(r.started.map((w) => w.key)).toEqual(['o/r#8']);
    expect(r.driver.view().flyout?.sessions.reactor).toBe(1);
    // The chat keeps its slot, so the count settles at the cap.
    if (a.ok) await r.driver.chat.end(a.runId, { ok: true, changed: false });
    await r.driver.tick();
    await flush();
    expect(r.started.map((w) => w.key)).toEqual(['o/r#8', 'o/r#9']);
  });
  // @req FR:reactor/chat/work.wip
  // @req FR:reactor/chat/work.wip.read
  // @req FR:reactor/chat/work.history
  it('adds WIP once for a turn that changes the PR and removes it at the end, with one History note; a read adds nothing', async () => {
    const r = rig();
    const c = r.driver.chat.begin('o/r#1');
    if (!c.ok) throw new Error('claim');
    expect(await r.driver.chat.changed(c.runId)).toBe(true);
    expect(await r.driver.chat.changed(c.runId)).toBe(true);
    await r.driver.chat.end(c.runId, { ok: true, changed: true, summary: 'Fixed the redirect', commits: ['a1b2c3 fix: redirect'] });
    expect(r.calls).toEqual(['add o/r#1', 'drop o/r#1']);
    expect(r.driver.view().notes?.find((x) => x.action === 'chat')).toMatchObject({ text: expect.stringContaining('Fixed the redirect'), items: ['a1b2c3 fix: redirect'] });
    const read = r.driver.chat.begin('o/r#2');
    if (read.ok) await r.driver.chat.end(read.runId, { ok: true, changed: false });
    expect(r.calls).toHaveLength(2);
  });
  // @req FR:reactor/chat/work.wip
  it('keeps the label of someone else and says the turn may not change the PR', async () => {
    const r = rig({ present: true });
    const c = r.driver.chat.begin('o/r#1');
    if (!c.ok) throw new Error('claim');
    expect(await r.driver.chat.changed(c.runId)).toBe(false);
    await r.driver.chat.end(c.runId, { ok: true, changed: false });
    expect(r.calls).toEqual(['add o/r#1']);
  });
  // @req FR:reactor/chat/open.session
  // @req FR:reactor/chat/open.cloud
  it('finds the session of the last local run, and says when every run was a cloud run', () => {
    const r = rig();
    const a = r.registry.start({ key: 'o/r#1', kind: 'review', backend: 'cli' });
    r.registry.update(a.id, { sessionId: 'sess-aaaa1111', cwd: '/w/a' });
    const b = r.registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cloud' });
    r.registry.update(b.id, { sessionId: 'cloud-bbbb2222' });
    expect(r.driver.chat.lastSession('o/r#1')).toEqual({ sessionId: 'sess-aaaa1111', runId: a.id, cwd: '/w/a', cloudOnly: false });
    r.registry.start({ key: 'o/r#2', kind: 'review', backend: 'cloud' });
    expect(r.driver.chat.lastSession('o/r#2')).toEqual({ cloudOnly: true });
    expect(r.driver.chat.lastSession('o/r#3')).toEqual({ cloudOnly: false });
  });
  // @req FR:reactor/chat/own.busy
  it('names a live run of the PR as the one that uses it, and the chat cannot start until it ends', async () => {
    const r = rig();
    r.driver.start();
    r.dispatcher.dispatch({ key: 'o/r#5', kind: 'review', repoClass: 'catalyst', command: '/c review' });
    await r.driver.tick();
    await flush();
    expect(r.driver.chat.busyBy('o/r#5')).toMatchObject({ action: 'Review' });
    expect(r.driver.chat.begin('o/r#5')).toMatchObject({ ok: false, busyBy: { action: 'Review' } });
    r.gates[0]!();
    await flush();
    expect(r.driver.chat.busyBy('o/r#5')).toBeUndefined();
    expect(r.driver.chat.begin('o/r#5').ok).toBe(true);
  });
});
