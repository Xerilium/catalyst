/**
 * The AI test: one short run through the backends of a real run, and the proof that AI actions work on this machine.
 */
import { readFileSync } from 'node:fs';
import { writeAtomic } from '../actions';
import { reactorPath } from '../userdir';
import type { SweepExecutor } from './executor';
import type { Verification } from './types';

/** The limit of one test. @req FR:reactor/sweep-driver/verify.same */
export const VERIFY_MS = 90_000;
/** How long a proof holds. @req FR:reactor/sweep-driver/verify.proof */
export const PROOF_MS = 24 * 3_600_000;
/** The least time between two tests the host runs by itself. @req FR:reactor/sweep-driver/verify.proof.renew */
export const RENEW_MS = 3_600_000;
/** The reason while no proof holds. @req FR:reactor/sweep-driver/ai.view.reason */
export const NEED_TEST = 'Run a test to confirm AI actions work';

/** The test file: `REACTOR_VERIFY_FILE`, else `~/.xe/reactor/verify.json`. @req FR:reactor/sweep-driver/verify.persist */
export function verifyFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_VERIFY_FILE || reactorPath('verify.json');
}

/** Whether a proof holds, and why not. */
export interface Proof { ok: boolean; reason?: string; /** True when the last test failed. */ failed?: boolean }

export interface Verifier {
  /** Runs the test, or answers the result of the one that runs. @req FR:reactor/sweep-driver/verify.once */
  run(): Promise<Verification>;
  /** The last result, with `running` while a test runs; undefined before any. */
  view(): (Partial<Verification> & { running?: boolean }) | undefined;
  proof(): Proof;
  /** A real run ended well. */
  ran(): void;
  /** Drops the proof: a failure no retry can mend, or a sign-out. */
  broke(why: string): void;
  /** True when the proof ended by time alone and no test ran by itself in the last hour. */
  due(): boolean;
  /** Marks a test the host runs by itself. */
  tried(): void;
}

interface State {
  last?: Verification;
  proof?: { at: string; via: 'test' | 'run'; runner?: string };
  dropped?: { at: string; why: string };
  tried?: string;
}

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s: string | undefined) => (s ? Date.parse(s) : NaN);

/**
 * @req FR:reactor/sweep-driver/verify.same
 * @req FR:reactor/sweep-driver/verify.pass
 * @req FR:reactor/sweep-driver/verify.once
 * @req FR:reactor/sweep-driver/verify.persist
 * @req FR:reactor/sweep-driver/verify.proof
 * @req FR:reactor/sweep-driver/verify.proof.drop
 * @req FR:reactor/sweep-driver/verify.proof.renew
 */
export function createVerifier({ executor, file = verifyFile(), now = Date.now, runner = () => undefined, timeoutMs = VERIFY_MS }: {
  executor: Pick<SweepExecutor, 'verify'>;
  file?: string;
  now?: () => number;
  /** What runs the work now, such as `cli 2.1.0`; a change drops the proof. Undefined while not known. */
  runner?: () => string | undefined;
  timeoutMs?: number;
}): Verifier {
  let state: State = {};
  try { const x = JSON.parse(readFileSync(file, 'utf8')) as State; if (x && typeof x === 'object') state = x; } catch { /* no test yet */ }
  const save = () => { try { writeAtomic(file, { v: 1, ...state }); } catch { /* the proof lives until restart */ } };
  let running: Promise<Verification> | undefined;

  /** The proof that still holds by its own facts, before the clock. */
  const standing = (): boolean => {
    const p = state.proof;
    if (!p) return false;
    if (state.dropped && ms(state.dropped.at) >= ms(p.at)) return false;
    const r = runner();
    if (p.runner && r && p.runner !== r) return false;
    return !(state.last && !state.last.ok && ms(state.last.at) >= ms(p.at));
  };

  const once = async (): Promise<Verification> => {
    const began = now();
    const ac = new AbortController();
    let late = false;
    const t = setTimeout(() => { late = true; ac.abort(); }, timeoutMs);
    t.unref?.();
    let out: Verification;
    try {
      if (!executor.verify) throw new Error('This host cannot run the AI test.');
      const r = await executor.verify(ac.signal);
      const ok = r.status === 'done' && /\bOK\b/.test(r.text ?? '');
      const error = late ? 'The test took too long, so Reactor stopped it.' : r.status === 'done' ? (ok ? undefined : 'The agent did not answer OK.') : r.status === 'cancelled' ? 'The test was stopped.' : r.error ?? 'The run failed.';
      out = { ok, at: iso(now()), durationMs: Math.max(0, now() - began), ...(error ? { error } : {}), ...(r.backend ? { backend: r.backend } : {}) };
    } catch (e) {
      out = { ok: false, at: iso(now()), durationMs: Math.max(0, now() - began), error: e instanceof Error ? e.message : String(e) };
    } finally { clearTimeout(t); }
    state.last = out;
    if (out.ok) { const r = runner(); state.proof = { at: out.at, via: 'test', ...(r ? { runner: r } : {}) }; }
    save();
    return out;
  };

  return {
    run() {
      running ??= once().finally(() => { running = undefined; });
      return running;
    },
    view: () => (state.last || running ? { ...(state.last ?? {}), ...(running ? { running: true } : {}) } : undefined),
    proof() {
      if (standing() && now() - ms(state.proof!.at) <= PROOF_MS) return { ok: true };
      const last = state.last;
      if (last && !last.ok && !(state.dropped && ms(state.dropped.at) > ms(last.at))) return { ok: false, reason: `The AI test failed: ${last.error ?? 'no reason given.'}`, failed: true };
      return { ok: false, reason: NEED_TEST };
    },
    ran() { const r = runner(); state.proof = { at: iso(now()), via: 'run', ...(r ? { runner: r } : {}) }; save(); },
    broke(why) {
      if (!state.proof || (state.dropped && ms(state.dropped.at) >= ms(state.proof.at))) return;
      state.dropped = { at: iso(now()), why };
      save();
    },
    due: () => !running && standing() && now() - ms(state.proof!.at) > PROOF_MS && !(now() - ms(state.tried) < RENEW_MS),
    tried() { state.tried = iso(now()); save(); },
  };
}
