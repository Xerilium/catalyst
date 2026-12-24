/**
 * The AI test: one short run through the backends of a real run, and the proof that AI actions work on this machine.
 */
import { readJsonFile } from '../atomic';
import { readFileSync } from 'node:fs';
import { writeAtomic } from '../actions';
import { reactorPath } from '../userdir';
import type { SweepExecutor } from './executor';
import type { Notice, Verification } from './types';

/** The limit of one test. @req FR:reactor/sweep-driver/verify.same */
export const VERIFY_MS = 90_000;
/** The least time between two tests the host runs by itself after a failed one. @req FR:reactor/sweep-driver/verify.auto */
export const RETEST_MS = 15 * 60_000;
/** The reason while no proof holds and no test has run. @req FR:reactor/sweep-driver/ai.view.reason */
export const NEED_TEST = 'Reactor checks the AI connection before the first run';

/** The test file: `REACTOR_VERIFY_FILE`, else `~/.xe/reactor/verify.json`. @req FR:reactor/sweep-driver/verify.persist */
export function verifyFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_VERIFY_FILE || reactorPath('verify.json');
}

/** Whether runs may start: a proof holds, or no test ran since the last one ended. `pending` asks the host to test before the first run. */
export interface Proof { ok: boolean; reason?: string; /** True when the last test failed. */ failed?: boolean; /** True when no proof holds yet and the host tests first. */ pending?: boolean }

export interface Verifier {
  /** Runs the test, or answers the result of the one that runs. @req FR:reactor/sweep-driver/verify.once */
  run(): Promise<Verification>;
  /** The last result, with `running` while a test runs; undefined before any. */
  view(): (Partial<Verification> & { running?: boolean }) | undefined;
  proof(): Proof;
  /** True when a test or a run ever passed on this Mac, even if the proof dropped since. @req FR:reactor/sweep-driver/signin.kind */
  everProven(): boolean;
  /** A real run ended well. */
  ran(): void;
  /** Drops the proof: a failure no retry can mend, or a sign-out. */
  broke(why: string): void;
  /** True when the host should test before the next run: no proof holds, no test runs, and a failed test is at least 15 minutes old. @req FR:reactor/sweep-driver/verify.auto */
  needed(): boolean;
  /** The notice of a failed test, for the Notifications tray. @req FR:reactor/sweep-driver/verify.notice */
  notice(): Notice | undefined;
}

interface State {
  last?: Verification;
  proof?: { at: string; via: 'test' | 'run'; runner?: string };
  dropped?: { at: string; why: string };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The fix of a failed test, in the words of the notice. */
function fixOf(error: string | undefined): string {
  if (/not (logged|signed) in|\/login|unauthorized|authentication|api key/i.test(error ?? '')) return 'Sign in to Claude Code. Reactor checks again before the next run.';
  if (/not installed|not found|ENOENT/i.test(error ?? '')) return 'Install Claude Code. Reactor checks again before the next run.';
  return 'Reactor tests again before the next run, at most every 15 min.';
}
const ms = (s: string | undefined) => (s ? Date.parse(s) : NaN);

/**
 * @req FR:reactor/sweep-driver/verify.same
 * @req FR:reactor/sweep-driver/verify.pass
 * @req FR:reactor/sweep-driver/verify.once
 * @req FR:reactor/sweep-driver/verify.persist
 * @req FR:reactor/sweep-driver/verify.proof
 * @req FR:reactor/sweep-driver/verify.proof.drop
 * @req FR:reactor/sweep-driver/verify.auto
 * @req FR:reactor/sweep-driver/verify.notice
 * @req FR:reactor/sweep-driver/block.notice.action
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
  try { const x = readJsonFile(file) as State; if (x && typeof x === 'object') state = x; } catch { /* no test yet */ }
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

  /** True when the last test failed and no proof or drop came after it. */
  const failedLast = (): boolean => {
    const last = state.last;
    if (!last || last.ok) return false;
    if (state.proof && ms(state.proof.at) > ms(last.at)) return false;
    return !(state.dropped && ms(state.dropped.at) > ms(last.at));
  };

  const once = async (): Promise<Verification> => {
    const began = now();
    const ac = new AbortController();
    let late = false;
    const t = setTimeout(() => { late = true; ac.abort(); }, timeoutMs);
    t.unref?.();
    let out: Verification;
    try {
      if (!executor.verify) throw new Error('This version of Reactor cannot run the AI test.');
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
      // A proof holds until something drops it, with no time limit. @req FR:reactor/sweep-driver/verify.proof
      if (standing()) return { ok: true };
      if (failedLast()) return { ok: false, reason: state.last!.error ? `The AI test failed: ${state.last!.error.replace(/\.$/, '')}.` : 'The AI test failed. No reason was given.', failed: true };
      return { ok: true, pending: true, reason: NEED_TEST };
    },
    everProven: () => !!state.proof || !!state.dropped,
    ran() { const r = runner(); state.proof = { at: iso(now()), via: 'run', ...(r ? { runner: r } : {}) }; save(); },
    broke(why) {
      if (!state.proof || (state.dropped && ms(state.dropped.at) >= ms(state.proof.at))) return;
      state.dropped = { at: iso(now()), why };
      save();
    },
    needed: () => !running && !standing() && !(failedLast() && now() - ms(state.last!.at) < RETEST_MS),
    notice() {
      if (!failedLast()) return undefined;
      const last = state.last!;
      return { id: 'verify:ai', at: last.at, kind: 'error', text: 'The AI test failed.', details: { explain: last.error ? `The AI test failed: ${last.error.replace(/\.$/, '')}.` : 'The AI test failed. No reason was given.', runLog: true }, fix: fixOf(last.error), action: { label: 'Check again', path: '/api/driver/verify' } };
    },
  };
}

/**
 * The verifier as the driver sees it: while runs go to the cloud, the cloud check stands for the AI test, so no local session starts and no notice of a local test shows.
 * @req FR:reactor/sweep-driver/verify.place
 */
export function placeVerifier(v: Pick<Verifier, 'everProven' | 'proof' | 'view' | 'ran' | 'broke' | 'needed' | 'run' | 'notice'>, cloud: () => boolean): Pick<Verifier, 'everProven' | 'proof' | 'view' | 'ran' | 'broke' | 'needed' | 'run' | 'notice'> {
  return {
    everProven: () => v.everProven(),
    proof: () => (cloud() ? { ok: true } : v.proof()),
    view: () => v.view(),
    ran: () => v.ran(),
    broke: (why) => v.broke(why),
    needed: () => !cloud() && v.needed(),
    run: () => v.run(),
    notice: () => (cloud() ? undefined : v.notice()),
  };
}
