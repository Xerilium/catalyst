/**
 * The cloud executor: it runs an AI action as a Claude Code cloud session, and reads its result from the PR context comment.
 * The CLI starts a cloud session with no prompt for input, but it has no command to read the status, the result, or to stop it.
 * So the session writes its report into the PR, and Reactor reads the PR with read-only `gh`.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { reactorPath } from '../userdir';
import type { Outcome, PrContext, RunContext, RunIn, SweepExecutor, Work } from './executor';
import type { Check } from './preflight';
import { buildPrompt, runEnv } from './safety';
import type { Run, Session } from './types';

/** Runs one command in a folder. A test replaces it, so no real `claude` or `gh` starts. */
export type CloudExec = (cmd: string, args: string[], opts: { cwd?: string; env: NodeJS.ProcessEnv }) => Promise<{ code: number; out: string }>;

/** The name of the executor, and the backend of its runs. */
export const CLOUD = 'cloud';
/** The marker of the PR context comment. @req FR:reactor/sweep-driver/context.comment */
export const CONTEXT_MARKER = '<!-- reactor-context -->';
/** The least version of Claude Code with `--cloud` that this executor was proven on. @req FR:reactor/sweep-driver/cloud.ready */
export const CLOUD_MIN_VERSION = '2.1.215';
/** How often the host reads the PR. @req FR:reactor/sweep-driver/cloud.track */
export const POLL_MS = 60_000;

/** Where runs go: `queue.agent.runIn`, `cloud` or `local` (the default). @req FR:reactor/sweep-driver/cloud.choose */
export function runInOf(values: Record<string, string>): RunIn {
  return values['queue.agent.runIn']?.trim().toLowerCase() === 'cloud' ? 'cloud' : 'local';
}

const whole = (v: string | undefined, min: number, max: number, def: number): number => {
  const n = Number(v?.trim());
  return v?.trim() && Number.isInteger(n) && n >= min && n <= max ? n : def;
};
/** The most cloud runs at once: `queue.agent.cloudMax`, 1 to 20, default 5. @req FR:reactor/sweep-driver/cloud.capacity */
export const cloudMax = (values: Record<string, string>): number => whole(values['queue.agent.cloudMax'], 1, 20, 5);
/** The wait for a result, in minutes: `queue.agent.cloudTimeoutMin`, 5 to 240, default 60. @req FR:reactor/sweep-driver/cloud.track.timeout */
export const cloudTimeoutMin = (values: Record<string, string>): number => whole(values['queue.agent.cloudTimeoutMin'], 5, 240, 60);

/** The line that ends the context comment of one run. @req FR:reactor/sweep-driver/cloud.prompt */
export const runLine = (runId: string): string => `reactor-run:${runId}`;

const list = (title: string, items: string[]) => (items.length ? [`${title}:`, ...items.map((x) => `- ${x}`)] : []);

/**
 * The prompt of a cloud run: the task and rules of every run, the PR context, and how to report.
 * @req FR:reactor/sweep-driver/cloud.prompt
 * @req FR:reactor/sweep-driver/context.prompt
 * @req FR:reactor/sweep-driver/cloud.safe
 */
export function cloudPrompt(w: Work, runId: string, branch: string): string {
  const c: PrContext | undefined = w.context;
  const context = c ? ['', `What earlier runs of ${w.key} learned:`, ...list('Decisions', c.decisions), ...list('Open threads', c.threads), ...(c.lastReport.trim() ? ['Last report:', c.lastReport.trim()] : []), ...list('Follow-ups', c.followups)] : [];
  return [
    buildPrompt(w),
    ...context,
    '',
    `You run as a Claude Code cloud session for Reactor. You are on the PR branch ${branch}. Push your commits to this branch only. Do not open a new PR.`,
    `When you finish, write your final report into the PR context comment of ${w.key}: edit the one comment that contains ${CONTEXT_MARKER}, or add it if there is none.`,
    `Keep its first line ${CONTEXT_MARKER} and its sections Decisions, Open threads, Last report, Follow-ups, and Session. Put your report under Last report and the next steps under Follow-ups.`,
    `The last line of that comment MUST be exactly: ${runLine(runId)}`,
    'Write the comment also when you stop early or fail, and say why in Last report.',
  ].join('\n');
}

/** The session id and link from the output of `claude --cloud`. @req FR:reactor/sweep-driver/cloud.start */
export function parseStart(out: string): { id?: string; url?: string } {
  const url = /View:\s*(https:\/\/\S+)/.exec(out)?.[1];
  const id = /--teleport\s+(\S+)/.exec(out)?.[1] ?? (url ? /\/code\/([\w-]+)/.exec(url)?.[1] : undefined);
  return { ...(id ? { id } : {}), ...(url ? { url: url.replace(/\?.*$/, '') } : {}) };
}

/** A start failure in words, with its fix. Undefined when the class is not known. @req FR:reactor/sweep-driver/cloud.fail */
export function classify(out: string): string | undefined {
  if (/not (logged|signed) in|failed to authenticate|auth setup failed|claude auth login|\/login/i.test(out)) return 'Claude Code is not signed in with a Claude account. Run `claude auth login`, then try again.';
  if (/disabled by your organization|allow_remote_sessions|third-party provider|bedrock|vertex/i.test(out)) return 'Cloud sessions are off for this account. Ask an Owner to turn them on, or run on This Mac.';
  if (/not on GitHub|unpushed|was not checked out/i.test(out)) return 'The PR branch is not on GitHub. Push it, then try again.';
  if (/github|environment|unable to create cloud session|create.*session/i.test(out)) return 'Claude cannot start a cloud session for this repo. Connect GitHub and set up a cloud environment at claude.ai/code, then try again.';
  return undefined;
}

/** Major, minor, patch of a version line, such as `2.1.215 (Claude Code)`. */
const semver = (s: string | undefined): number[] | undefined => {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(s ?? '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
};
const atLeast = (v: number[], min: number[]) => { for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i]! > min[i]!; return true; };

/**
 * The cloud check of the preflight: Claude Code new enough, signed in with a Claude account, and the GitHub CLI signed in.
 * The reason says the fix, so the board can show it as is.
 * @req FR:reactor/sweep-driver/cloud.ready
 */
export async function cloudCheck(run: (cmd: string, args: string[]) => Promise<{ code: number; out: string }>, version?: string, auth?: string): Promise<Check> {
  const fail = (reason: string): Check => ({ id: 'cloud', ok: false, reason });
  const v = semver(version);
  if (!v) return fail('Install Claude Code to run in the cloud.');
  if (!atLeast(v, semver(CLOUD_MIN_VERSION)!)) return fail(`Update Claude Code to ${CLOUD_MIN_VERSION} or later to run in the cloud.`);
  let method = '';
  try { const j = JSON.parse((auth ?? '').slice((auth ?? '').indexOf('{'))) as { loggedIn?: unknown; authMethod?: unknown }; method = j.loggedIn === true && typeof j.authMethod === 'string' ? j.authMethod : ''; } catch { method = ''; }
  if (method !== 'claude.ai') return fail('Sign in to Claude Code with your Claude account (`claude auth login`) to run in the cloud.');
  const gh = await run('gh', ['auth', 'status']).catch(() => ({ code: 1, out: '' }));
  if (gh.code !== 0) return fail('Sign in to the GitHub CLI (`gh auth login`) to run in the cloud.');
  return { id: 'cloud', ok: true, reason: '' };
}

/**
 * The text of the context comment that ends with the line of the run, or undefined while there is none.
 * @req FR:reactor/sweep-driver/cloud.track
 */
export function findResult(bodies: string[], runId: string): string | undefined {
  const line = runLine(runId);
  return bodies.find((b) => b.includes(CONTEXT_MARKER) && b.split(/\r?\n/).some((l) => l.trim() === line));
}

/** The Last report section of a context comment, else the whole comment with no marker and no run line. */
export function reportOf(body: string, runId: string): string {
  const m = /^#+\s*Last report\s*$([\s\S]*?)(?=^#+\s|(?![\s\S]))/im.exec(body);
  const text = m?.[1] ?? body;
  return text.split(/\r?\n/).filter((l) => l.trim() !== CONTEXT_MARKER && l.trim() !== runLine(runId)).join('\n').trim();
}

/**
 * The active cloud runs as sessions of the view: owner `reactor`, kind `Cloud`, with the link where they stop.
 * @req FR:reactor/sweep-driver/cloud.track.link
 * @req FR:reactor/sweep-driver/cloud.stop
 */
export function cloudSessions(runs: Run[]): Session[] {
  return runs.filter((r) => r.backend === CLOUD && (r.status === 'starting' || r.status === 'running')).map((r) => ({
    id: r.id, name: r.key, kind: 'cloud', kindLabel: 'Cloud', folder: '', startedAt: r.startedAt, cpu: 0, memMB: 0,
    status: 'active', owner: 'reactor', pid: 0, stoppable: false, ...(r.url ? { url: r.url } : {}),
  }));
}

export interface CloudExecutorDeps {
  exec: CloudExec;
  values: () => Record<string, string>;
  env?: NodeJS.ProcessEnv;
  /** Makes the folder of a clone. */
  scratch?: () => string;
  /** Waits `ms`, or less when the signal aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

const realSleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok) => {
  if (signal.aborted) { ok(); return; }
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal.removeEventListener('abort', done); ok(); }
  signal.addEventListener('abort', done, { once: true });
});
const cloneFolder = (): string => { const root = reactorPath('cloud'); mkdirSync(root, { recursive: true }); return mkdtempSync(join(root, 'clone-')); };

/**
 * @req FR:reactor/sweep-driver/cloud.choose
 * @req FR:reactor/sweep-driver/cloud.start
 * @req FR:reactor/sweep-driver/cloud.start.fork
 * @req FR:reactor/sweep-driver/cloud.track
 * @req FR:reactor/sweep-driver/cloud.track.timeout
 * @req FR:reactor/sweep-driver/cloud.track.link
 * @req FR:reactor/sweep-driver/cloud.stop
 * @req FR:reactor/sweep-driver/cloud.capacity
 * @req FR:reactor/sweep-driver/cloud.fail
 * @req FR:reactor/sweep-driver/cloud.safe
 * @req FR:reactor/sweep-driver/arc.seam
 */
export function createCloudExecutor({ exec, values, env = process.env, scratch = cloneFolder, sleep = realSleep, now = Date.now, log = () => undefined }: CloudExecutorDeps): SweepExecutor {
  let active = 0;
  // `gh` reads the PR with the token of the owner; the agent gets none. @req FR:reactor/sweep-driver/cloud.safe
  const gh = (args: string[]) => exec('gh', args, { env });
  const failed = (error: string, more: Partial<Outcome> = {}): Outcome => ({ status: 'failed', error, ...more });

  /** Starts the session from a shallow clone of the PR branch, and deletes the clone. */
  const start = async (w: Work, runId: string): Promise<{ url: string } | Outcome> => {
    const [repo = '', n = ''] = w.key.split('#');
    const pr = await gh(['pr', 'view', n, '-R', repo, '--json', 'headRefName,isCrossRepository']);
    if (pr.code !== 0) return failed('Reactor cannot read the PR with the GitHub CLI. Sign in with `gh auth login`, then try again.', { noRetry: true });
    let head: { headRefName?: string; isCrossRepository?: boolean };
    try { head = JSON.parse(pr.out) as typeof head; } catch { return failed('Reactor cannot read the PR branch.'); }
    if (head.isCrossRepository) return failed('Cloud runs cannot start on a PR from a fork. Run it on This Mac.', { noRetry: true });
    const branch = head.headRefName ?? '';
    if (!branch) return failed('Reactor cannot read the PR branch.');
    const dir = scratch();
    try {
      const clone = await gh(['repo', 'clone', repo, dir, '--', '--depth', '1', '--branch', branch, '--single-branch']);
      if (clone.code !== 0) return failed(`Reactor cannot clone ${repo} with the GitHub CLI. Sign in with \`gh auth login\`, then try again.`);
      const r = await exec('claude', ['--cloud', cloudPrompt(w, runId, branch)], { cwd: dir, env: runEnv(env) });
      const s = parseStart(r.out);
      if (r.code !== 0 || !s.url) {
        const why = classify(r.out);
        return failed(why ?? `The cloud session did not start: ${r.out.trim().split('\n').pop() ?? 'no output'}`, why ? { noRetry: true } : {});
      }
      return { url: s.url };
    } finally {
      // @req FR:reactor/sweep-driver/cloud.start
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* a clone left behind is removed with the folder */ }
    }
  };

  /** Reads the PR until the context comment ends with the line of the run. */
  const track = async (w: Work, runId: string, url: string, signal: AbortSignal): Promise<Outcome> => {
    const [repo = '', n = ''] = w.key.split('#');
    const min = cloudTimeoutMin(values());
    const end = now() + min * 60_000;
    while (!signal.aborted) {
      await sleep(Math.min(POLL_MS, Math.max(0, end - now())), signal);
      if (signal.aborted) break;
      const r = await gh(['api', '--paginate', `repos/${repo}/issues/${n}/comments`, '--jq', `.[] | select(.body | contains("${CONTEXT_MARKER}")) | .body`]).catch(() => ({ code: 1, out: '' }));
      // A read that fails tries again at the next poll.
      const body = r.code === 0 ? findResult([r.out], runId) : undefined;
      if (body) return { status: 'done', report: reportOf(body, runId) };
      if (now() >= end) return failed(`No result in ${min} min. Open the session: ${url}`, { noRetry: true });
    }
    // A stop ends the tracking only; the session stops at its link. @req FR:reactor/sweep-driver/cloud.stop
    return { status: 'cancelled', error: `Reactor stopped tracking. Stop the session at ${url}` };
  };

  return {
    name: CLOUD,
    place: 'cloud',
    canRun: (w) => (w.runIn ?? runInOf(values())) === 'cloud',
    admit: () => (active >= cloudMax(values()) ? `${active} cloud runs are active, the limit is ${cloudMax(values())}.` : undefined),
    // The driver timer is a backstop after the wait of the tracking.
    timeoutMs: () => (cloudTimeoutMin(values()) + 5) * 60_000,
    async run(w: Work, ctx: RunContext): Promise<Outcome> {
      active++;
      try {
        const runId = ctx.runId ?? w.id;
        const s = await start(w, runId);
        if (!('url' in s)) { log('cloud.start-failed', { key: w.key, error: s.error }); return s; }
        ctx.spawned({ backend: CLOUD, url: s.url });
        log('cloud.start', { key: w.key, run: runId, url: s.url });
        return await track(w, runId, s.url, ctx.signal);
      } finally { active--; }
    },
  };
}
