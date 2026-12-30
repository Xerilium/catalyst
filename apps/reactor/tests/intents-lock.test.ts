import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createHostDriver } from '../src/host/driver/host';
import { withIntents } from '../src/host/intents';
import { hostActions, hostStore } from '../src/host/queue';
import { reactorPath } from '../src/host/userdir';

const KEY = 'o/r#7';
const inner = (hang = false) => {
  const calls: string[] = [];
  const actions = { get: () => ({ comments: [] }), act: async (key: string, body: { kind: string }) => { calls.push(`${key} ${body.kind}`); if (hang) await new Promise(() => undefined); return { key, kind: body.kind, message: 'Did it.' }; } };
  return { actions: actions as never, calls };
};
const file = () => join(mkdtempSync(join(tmpdir(), 'reactor-intents-')), 'intents.json');

describe('resume and the driver lock', () => {
  // @req FR:reactor/actions/intent.resume.locked
  it('runs the resume only once this host holds the lock', async () => {
    const d = mkdtempSync(join(tmpdir(), 'reactor-lock-'));
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: d, USERPROFILE: d, REACTOR_MOCK_RUNNER: '1' };
    delete env.GH_TOKEN; delete env.GITHUB_TOKEN;
    const held = reactorPath('mock', 'host.lock');
    mkdirSync(reactorPath('mock'), { recursive: true });
    // Another live process holds it.
    writeFileSync(held, JSON.stringify({ pid: process.ppid }));
    const onLock = vi.fn();
    const actions = hostActions(d, env);
    const host = createHostDriver({ appDir: d, env, actions, store: hostStore(d, env, actions), onLock });
    host.start();
    expect(onLock).not.toHaveBeenCalled();
    await host.stop();
    rmSync(held, { force: true });
    host.start();
    expect(onLock).toHaveBeenCalledTimes(1);
    await host.stop();
    host.start();
    await host.stop();
  });

  // @req FR:reactor/actions/intent.resume.locked
  it('skips an intent the other host ended while this one waited', async () => {
    const f = file();
    const first = inner(true);
    const a = withIntents(first.actions, { file: f, id: () => 'i1' });
    await a.act(KEY, { kind: 'approve' });
    const second = inner();
    const b = withIntents(second.actions, { file: f });
    writeFileSync(f, JSON.stringify({ v: 1, intents: [] }));
    b.resume();
    await b.idle();
    expect(second.calls).toEqual([]);
    expect(b.pending()).toEqual([]);
  });

  // @req FR:reactor/actions/intent.resume.locked
  it('never runs again an intent this host already runs', async () => {
    const one = inner(true);
    const j = withIntents(one.actions, { file: file() });
    await j.act(KEY, { kind: 'approve' });
    j.resume();
    expect(one.calls).toHaveLength(1);
  });
});
