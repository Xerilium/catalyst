import { describe, expect, it } from 'vitest';
import { createTokenSource, tokenSource } from '../src/host/token';

// @req FR:reactor/actions/intent.speed
describe('the token source', () => {
  const rig = (answers: (string | Error)[]) => {
    let at = 0;
    const calls: string[][] = [];
    const gh = async (args: string[]) => { calls.push(args); const a = answers.shift()!; if (a instanceof Error) throw a; return `${a}\n`; };
    return { calls, source: createTokenSource({}, { gh, now: () => at, ttlMs: 60_000 }), tick: (ms: number) => { at += ms; } };
  };
  it('reads the sign-in once a minute, and shares one read between callers that ask together', async () => {
    const r = rig(['t1', 't2']);
    expect(await Promise.all([r.source.get(), r.source.get()])).toEqual(['t1', 't1']);
    r.tick(59_000);
    expect(await r.source.get()).toBe('t1');
    r.tick(2_000);
    expect(await r.source.get()).toBe('t2');
    expect(r.calls).toHaveLength(2);
  });
  it('does not keep a failed read, and invalidate makes the next read fresh', async () => {
    const r = rig([new Error('no sign-in'), 't1', 't2']);
    await expect(r.source.get()).rejects.toThrow('no sign-in');
    expect(await r.source.get()).toBe('t1');
    r.source.invalidate();
    expect(await r.source.get()).toBe('t2');
  });
  it('takes GITHUB_TOKEN from the environment with no process', async () => {
    const s = createTokenSource({ GITHUB_TOKEN: ' abc ' }, { gh: async () => { throw new Error('no gh'); } });
    expect(await s.get()).toBe('abc');
  });
  it('gives one source for one environment', () => {
    const env = {};
    expect(tokenSource(env)).toBe(tokenSource(env));
    expect(tokenSource({})).not.toBe(tokenSource(env));
  });
});
