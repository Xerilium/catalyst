import { describe, expect, it } from 'vitest';
import { createSignIn } from '../src/host/driver/signin';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('sign-in flow', () => {
  function rig(opts: { passes?: boolean } = {}) {
    const calls: string[] = [];
    let end!: (r: { code: number; out: string }) => void;
    let ok = false;
    const s = createSignIn({
      run: (cmd, args) => { calls.push(`${cmd} ${args.join(' ')}`); return new Promise((res) => { end = res; }); },
      check: async () => { calls.push('check'); return { ok: ok || !!opts.passes }; },
      resume: () => { calls.push('resume'); },
    });
    return { s, calls, end: (r: { code: number; out: string } = { code: 0, out: '' }) => end(r), pass: () => { ok = true; } };
  }
  // @req FR:reactor/sweep-driver/signin.start
  it('starts the sign-in of claude once, shows it as running, then checks again and resumes when the sign-in is valid', async () => {
    const r = rig();
    expect(r.s.start()).toEqual({ started: true });
    expect(r.s.start()).toEqual({ started: false });
    expect(r.s.running()).toBe(true);
    expect(r.calls).toEqual(['claude auth login']);
    r.pass();
    r.end();
    await flush();
    expect(r.s.running()).toBe(false);
    expect(r.calls).toEqual(['claude auth login', 'check', 'resume']);
  });
  // @req FR:reactor/sweep-driver/signin.start
  it('resumes nothing when the check still fails, so the hold and its notice stay', async () => {
    const r = rig();
    r.s.start();
    r.end({ code: 1, out: 'cancelled' });
    await flush();
    expect(r.calls).toEqual(['claude auth login', 'check']);
    expect(r.s.running()).toBe(false);
    expect(r.s.start()).toEqual({ started: true });
  });
});
