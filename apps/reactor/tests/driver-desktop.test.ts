import { describe, expect, it } from 'vitest';
import { createDesktop } from '../src/host/driver/desktop';
import type { Run } from '../src/host/driver/types';

const run = (o: Partial<Run> = {}): Run => ({ id: 'r1', key: 'o/r#5', kind: 'review', backend: 'cli', startedAt: '2026-12-20T10:00:00Z', status: 'done', servers: 0, attempt: 1, sessionId: 'a1b2c3d4-0000-4000-8000-000000000000', cwd: '/w/o_r_5', ...o } as Run);

const rig = (o: { there?: boolean; restoreFails?: boolean; launchFails?: boolean } = {}) => {
  const calls: string[] = [];
  let there = o.there ?? true;
  const d = createDesktop({
    root: () => '/w', exists: () => there,
    restore: async (key, folder) => { calls.push(`restore ${key} ${folder}`); if (o.restoreFails) throw new Error('no clone'); there = true; },
    launch: async (cwd, id) => { calls.push(`launch ${cwd} ${id}`); if (o.launchFails) throw new Error('not installed'); },
  });
  return { d, calls };
};

describe('open a session in Claude Desktop', () => {
  // @req FR:reactor/sweep-driver/talk.desktop
  it('starts the session from the working folder of the run', async () => {
    const { d, calls } = rig();
    expect(await d.open(run())).toEqual({ ok: true, restored: false });
    expect(calls).toEqual(['launch /w/o_r_5 a1b2c3d4-0000-4000-8000-000000000000']);
  });
  // @req FR:reactor/sweep-driver/talk.desktop.restore
  it('makes the worktree again at the same path when it was removed, then opens the session', async () => {
    const { d, calls } = rig({ there: false });
    expect(await d.open(run())).toEqual({ ok: true, restored: true });
    expect(calls).toEqual(['restore o/r#5 o_r_5', 'launch /w/o_r_5 a1b2c3d4-0000-4000-8000-000000000000']);
  });
  // @req FR:reactor/sweep-driver/talk.desktop.refuse
  it('says why it cannot open: no run, a cloud run, no session, no folder, a folder outside the root, a failed restore, a failed launch', async () => {
    expect(await rig().d.open(undefined)).toMatchObject({ ok: false, status: 404 });
    expect(await rig().d.open(run({ backend: 'cloud' }))).toMatchObject({ ok: false, status: 409, message: expect.stringContaining('web') });
    expect(await rig().d.open(run({ sessionId: undefined }))).toMatchObject({ ok: false, status: 409, message: expect.stringContaining('no saved session') });
    expect(await rig().d.open(run({ sessionId: 'x; rm -rf' }))).toMatchObject({ ok: false, status: 409 });
    expect(await rig().d.open(run({ cwd: undefined }))).toMatchObject({ ok: false, status: 409 });
    const out = rig({ there: false });
    expect(await out.d.open(run({ cwd: '/home/me/code' }))).toMatchObject({ ok: false, status: 409, message: expect.stringContaining('gone') });
    expect(out.calls).toEqual([]);
    expect(await rig({ there: false, restoreFails: true }).d.open(run())).toMatchObject({ ok: false, status: 500, message: expect.stringContaining('no clone') });
    expect(await rig({ launchFails: true }).d.open(run())).toMatchObject({ ok: false, status: 500, message: expect.stringContaining('not installed') });
  });
});
