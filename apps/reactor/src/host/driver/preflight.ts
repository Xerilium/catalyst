/**
 * The check before the switch turns on: what a run needs to work at all.
 */
import { anyCloud, cloudCheck } from './executor-cloud';
import type { Proc } from './safety';

export type CheckId = 'claude' | 'auth' | 'node' | 'limits' | 'cloud';
export interface Check { id: CheckId; ok: boolean; /** On the failed `auth` check: `expired` when this Mac had a sign-in, `none` when it never did or Reactor cannot tell. @req FR:reactor/sweep-driver/signin.kind */ signIn?: 'expired' | 'none'; /** An optional check never blocks the switch. */ optional?: boolean; /** Plain words; empty when the check passed. */ reason: string }
export interface Preflight { ok: boolean; checks: Check[]; /** The version line of Claude Code, when found; a change drops the proof of AI actions. @req FR:reactor/sweep-driver/verify.proof.drop */ version?: string; /** The email of the signed-in account; never logged. @req FR:reactor/sweep-driver/view.agent */ email?: string }

/** The name of each limit as the Settings page shows it. @req FR:reactor/sweep-driver/preflight.check */
export const LIMIT_NAMES: Record<string, string> = {
  'queue.agent.maxSessions': 'Max sessions', 'queue.agent.maxServers': 'Max servers', 'queue.agent.maxRetries': 'Max retries', 'queue.agent.timeoutMin': 'Run time limit', 'queue.loop.timeoutMin': 'Loop time limit',
  'queue.agent.cloudMax': 'Max cloud runs', 'queue.agent.cloudTimeoutMin': 'Cloud run time limit', 'queue.agent.quickSlots': 'Status updates at once', 'queue.agent.quickSlotsAuto': 'Status updates at once, automatic', 'queue.agent.localTimeoutMin': 'Local run time limit', 'queue.driver.nearPercent': 'Near-limit percent', 'queue.agent.cpu': 'CPU limit', 'queue.agent.mem': 'Memory limit',
};

/** The saved limits that are present but not valid, by key. @req FR:reactor/sweep-driver/preflight.check */
export function invalidLimits(values: Record<string, string>): string[] {
  const bad: string[] = [];
  const whole = (k: string, min: number, max: number) => { const v = values[k]?.trim(); if (v === undefined || v === '') return; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) bad.push(k); };
  const pair = (k: string) => {
    const v = values[k]?.trim();
    if (!v) return;
    const m = /^(\d+)\s*\/\s*(\d+)$/.exec(v);
    const [h, l] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
    if (!m || h < 10 || h > 100 || l < 10 || l > h) bad.push(k);
  };
  whole('queue.agent.maxSessions', 1, 16);
  whole('queue.agent.maxServers', 0, 16);
  whole('queue.agent.maxRetries', 0, 5);
  whole('queue.agent.timeoutMin', 1, 240);
  whole('queue.agent.localTimeoutMin', 5, 1440);
  whole('queue.loop.timeoutMin', 5, 1440);
  whole('queue.agent.quickSlots', 1, 12);
  // @req FR:reactor/sweep-driver/cloud.capacity @req FR:reactor/sweep-driver/cloud.track.timeout
  whole('queue.agent.cloudMax', 1, 20);
  whole('queue.agent.cloudTimeoutMin', 5, 240);
  whole('queue.driver.nearPercent', 50, 99);
  pair('queue.agent.cpu');
  pair('queue.agent.mem');
  return bad;
}

/**
 * @req FR:reactor/sweep-driver/preflight.check
 */
export function createPreflight({ proc, values, env = process.env, signedBefore = () => false }: {
  /** True when an AI check or run ever passed on this Mac. */
  signedBefore?: () => boolean;
  /** Runs a command. A test replaces it, so no `claude` starts. */
  proc: Proc;
  values: () => Record<string, string>;
  env?: NodeJS.ProcessEnv;
}): () => Promise<Preflight> {
  return async () => {
    const checks: Check[] = [];
    const ver = await proc('claude', ['--version'], env).catch(() => undefined);
    const found = ver?.code === 0;
    const version = found ? ver!.out.trim().split('\n')[0]?.trim().slice(0, 80) : undefined;
    checks.push({ id: 'claude', ok: found, reason: found ? '' : 'Claude Code is not installed.' });
    let signed = false;
    let auth = '';
    let email: string | undefined;
    let signIn: 'expired' | 'none' = 'none';
    if (found) {
      const r = await proc('claude', ['auth', 'status'], env).catch(() => ({ code: 1, out: '' }));
      auth = r.out;
      try {
        const j = JSON.parse(r.out.slice(r.out.indexOf('{'))) as { loggedIn?: unknown; email?: unknown };
        signed = j.loggedIn === true;
        // A method that claude still names, or an earlier pass on this Mac, means the sign-in ran out. @req FR:reactor/sweep-driver/signin.kind
        const m = (j as { authMethod?: unknown }).authMethod;
        if (!signed && ((typeof m === 'string' && m !== '' && m !== 'none') || signedBefore())) signIn = 'expired';
        if (signed && typeof j.email === 'string' && j.email.includes('@')) email = j.email;
      } catch { signed = false; if (/expired|session has ended|\/login/i.test(r.out)) signIn = 'expired'; }
    }
    checks.push({ id: 'auth', ok: signed, ...(!signed && found ? { signIn } : {}), reason: signed ? '' : found ? 'Claude Code is not signed in.' : 'Install Claude Code first.' });
    // The guard hook of a run is a Node script. @req FR:reactor/sweep-driver/preflight.check
    const node = (await proc('node', ['--version'], env).catch(() => undefined))?.code === 0;
    checks.push({ id: 'node', ok: node, reason: node ? '' : 'Node.js is not installed. Open Setup to install it.' });
    const bad = invalidLimits(values());
    checks.push({ id: 'limits', ok: bad.length === 0, reason: bad.length ? `These limits are not valid: ${bad.map((k) => LIMIT_NAMES[k] ?? k).join(', ')}.` : '' });
    // @req FR:reactor/sweep-driver/cloud.ready
    // It holds no run on this Mac: while it fails, every run goes to this Mac. @req FR:reactor/sweep-driver/cloud.hold
    if (anyCloud(values())) checks.push({ ...(await cloudCheck((c, a) => proc(c, a, env), found ? ver!.out : undefined, auth)), optional: true });
    return { ok: checks.every((c) => c.ok || c.optional), checks, ...(version ? { version } : {}), ...(email ? { email } : {}) };
  };
}
