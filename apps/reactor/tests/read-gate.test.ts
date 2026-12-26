import { describe, expect, it } from 'vitest';
import { createReadGate } from '../src/host/read-gate';
import { createDeps, lowPriority, type DepsExec } from '../src/host/driver/deps';

const timer = () => {
  const pending: { ms: number; fire: () => void }[] = [];
  return { wait: (ms: number) => new Promise<void>((r) => pending.push({ ms, fire: r })), pending };
};
const settled = async <T>(p: Promise<T>): Promise<boolean> => { let ok = false; void p.then(() => { ok = true; }); await new Promise((r) => setTimeout(r, 0)); return ok; };

// @req FR:reactor/sweep-driver/read.priority
describe('the read gate', () => {
  it('lets an install start at once when no read is in flight', async () => {
    expect(await settled(createReadGate().idle())).toBe(true);
  });
  it('holds an install while a read is in flight, and lets it go when the read ends', async () => {
    const g = createReadGate(timer().wait);
    const end = g.begin();
    const p = g.idle();
    expect(await settled(p)).toBe(false);
    end();
    expect(await settled(p)).toBe(true);
    expect(g.active()).toBe(0);
  });
  it('holds an install for a few seconds at most, and keeps counting two reads', async () => {
    const t = timer();
    const g = createReadGate(t.wait);
    const a = g.begin(); const b = g.begin();
    const p = g.idle(undefined, 5000);
    expect(t.pending[0]!.ms).toBe(5000);
    a();
    expect(await settled(p)).toBe(false);
    t.pending[0]!.fire();
    expect(await settled(p)).toBe(true);
    b();
    expect(g.active()).toBe(0);
  });
  it('stops waiting when the run is cancelled, and ends a read once however often it is called', async () => {
    const g = createReadGate(timer().wait);
    const end = g.begin();
    const ac = new AbortController();
    const p = g.idle(ac.signal);
    ac.abort();
    expect(await settled(p)).toBe(true);
    end(); end();
    expect(g.active()).toBe(0);
  });
});

// @req FR:reactor/sweep-driver/read.priority
describe('an install under a board read', () => {
  const ok = (calls: string[]): DepsExec => async (cmd, args) => { calls.push(`${cmd} ${args.join(' ')}`); return { code: 0, out: args.includes('--version') ? '1.0.0' : '' }; };
  const mk = (gate: ReturnType<typeof createReadGate>, priority = false) => createDeps({ exists: (p) => p.endsWith('pnpm-lock.yaml'), platform: 'darwin', version: () => undefined, stamp: () => 's', gate, priority });
  it('starts after the read ends, and not before', async () => {
    const g = createReadGate(timer().wait);
    const end = g.begin();
    const calls: string[] = [];
    const p = mk(g).ensure('/a', 'o/a', ok(calls), {});
    await new Promise((r) => setTimeout(r, 5));
    expect(calls).toEqual([]);
    end();
    await p;
    expect(calls[0]).toBe('pnpm install --ignore-scripts');
  });
  it('runs the install at a lower priority on macOS and Linux, and unchanged on Windows', async () => {
    expect(lowPriority('pnpm', ['install'], 'darwin')).toEqual(['nice', ['-n', '10', 'pnpm', 'install']]);
    expect(lowPriority('npm', ['ci'], 'linux')).toEqual(['nice', ['-n', '10', 'npm', 'ci']]);
    expect(lowPriority('npm', ['ci'], 'win32')).toEqual(['npm', ['ci']]);
    const calls: string[] = [];
    await mk(createReadGate(), true).ensure('/b', 'o/a', ok(calls), {});
    expect(calls[0]).toBe('nice -n 10 pnpm install --ignore-scripts');
  });
});
