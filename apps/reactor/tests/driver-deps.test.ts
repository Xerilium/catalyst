import { describe, expect, it } from 'vitest';
import { createDeps, installOf, localBin, type DepsExec } from '../src/host/driver/deps';

const fake = (out: { code: number; out: string } = { code: 0, out: '' }) => {
  const calls: { cmd: string; args: string[]; cwd: string }[] = [];
  const exec: DepsExec = async (cmd, args, o) => { calls.push({ cmd, args, cwd: o.cwd }); return out; };
  return { exec, calls };
};

describe('install of the repo before catalyst runs', () => {
  // @req FR:reactor/sweep-driver/status.deps
  it('runs the install its lock file names, else npm, and never a fetch of catalyst', () => {
    const has = (...files: string[]) => (p: string) => files.some((f) => p.endsWith(f));
    expect(installOf('/r', has('pnpm-lock.yaml'))).toEqual(['pnpm', ['install']]);
    expect(installOf('/r', has('yarn.lock'))).toEqual(['yarn', ['install']]);
    expect(installOf('/r', has('bun.lock'))).toEqual(['bun', ['install']]);
    expect(installOf('/r', has('package-lock.json'))).toEqual(['npm', ['install']]);
    expect(installOf('/r', has())).toEqual(['npm', ['install']]);
    expect(localBin('/r', 'darwin')).toBe('/r/node_modules/.bin/catalyst');
    expect(localBin('/r', 'win32')).toMatch(/catalyst\.cmd$/);
  });
  // @req FR:reactor/sweep-driver/status.deps
  it('installs once per folder, and not at all when Catalyst is in node_modules', async () => {
    const f = fake();
    const deps = createDeps({ exists: (p) => p.endsWith('pnpm-lock.yaml') || p.endsWith('.bin/catalyst'), platform: 'darwin' });
    expect(await deps.ensure('/a', 'o/a', f.exec, {})).toEqual({ ok: true, bin: '/a/node_modules/.bin/catalyst' });
    expect(await deps.ensure('/a', 'o/a', f.exec, {})).toEqual({ ok: true, bin: '/a/node_modules/.bin/catalyst' });
    expect(f.calls).toEqual([{ cmd: 'pnpm', args: ['install'], cwd: '/a' }]);
    const there = fake();
    expect(await createDeps({ exists: (p) => p.endsWith('node_modules/@xerilium/catalyst/package.json') || p.endsWith('.bin/catalyst'), platform: 'darwin' }).ensure('/b', 'o/b', there.exec, {})).toEqual({ ok: true, bin: '/b/node_modules/.bin/catalyst' });
    expect(there.calls).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/status.deps
  // @req FR:reactor/sweep-driver/cause
  it('names the cause of a failed install, else a plain sentence, keeps the error line apart, and tries again next time', async () => {
    const net = fake({ code: 1, out: 'npm error code ENOTFOUND\nnpm error network request failed' });
    const deps = createDeps({ exists: () => false });
    expect(await deps.ensure('/a', 'o/a', net.exec, {})).toMatchObject({ ok: false, error: 'The package registry could not be reached.', details: 'npm error code ENOTFOUND' });
    const odd = fake({ code: 1, out: 'something odd' });
    expect(await deps.ensure('/a', 'o/a', odd.exec, {})).toMatchObject({ ok: false, error: 'Could not install the dependencies of o/a.' });
    expect(odd.calls).toHaveLength(1);
    // An install that leaves no bin names the plain cause, and runs no npx.
    const none = fake();
    expect(await createDeps({ exists: () => false }).ensure('/c', 'o/c', none.exec, {})).toMatchObject({ ok: false, error: 'Catalyst is not installed in o/c.' });
    expect(none.calls.map((c) => c.cmd)).toEqual(['npm']);
  });
});
