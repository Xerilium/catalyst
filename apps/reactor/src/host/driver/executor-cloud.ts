/**
 * The cloud executor: it runs an AI action as a Claude Code cloud session, and reads its result from the PR context comment.
 * The CLI starts a cloud session with no prompt for input, but it has no command to read the status, the result, or to stop it.
 * So the session writes its report into the PR, and Reactor reads the PR with read-only `gh`.
 */
import { UNKNOWN_BLOCKER, onlyWaits, blockerLine, cloudBlockerNote, parseBlocker, type Blocker } from './blocker';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { entryMatches, parseCollections } from '@xerilium/catalyst-queue/policy';
import { reactorPath } from '../userdir';
import { REACTOR_TRAILER } from '../trailer';
import { cloudRoot } from './cloud-dir';
import { createCloudStore, type CloudStore, type RepoCheck } from './executor-cloud-store';
import type { Outcome, PrContext, RunContext, RunIn, SetupNeed, SweepExecutor, Work } from './executor';
import type { Pty, SpawnPty } from './executor-cloud-setup';
import type { Check } from './preflight';
import { buildPrompt, runEnv, taskOf } from './safety';
import { gitCause, redact } from './errors';
import { repoLabel } from '@xerilium/catalyst-queue/settings';
import { runFacts, type Run, type Session } from './types';
import { POLL_MS, POLL_MAX_MS, START_MS, CHECK_MIN } from '../limits';
export { POLL_MS, POLL_MAX_MS, START_MS, CHECK_MIN };

/** Runs one command in a folder. A test replaces it, so no real `claude`, `git`, or `gh` starts. */
export type CloudExec = (cmd: string, args: string[], opts: { cwd?: string; env: NodeJS.ProcessEnv; timeoutMs?: number }) => Promise<{ code: number; out: string }>;

/** The name of the executor, and the backend of its runs. */
export const CLOUD = 'cloud';
/** The marker of the PR context comment. @req FR:reactor/sweep-driver/context.comment */
export const CONTEXT_MARKER = '<!-- reactor-context -->';
/** The least version of Claude Code with `--cloud` that this executor was proven on. @req FR:reactor/sweep-driver/cloud.ready */
export const CLOUD_MIN_VERSION = '2.1.215';
/** The most characters of start output the run log keeps. */
const START_LOG_CHARS = 2000;
/** The marker of the comment of a cloud check. @req FR:reactor/sweep-driver/cloud.validate */
export const CHECK_MARKER = '<!-- reactor-cloud-check -->';
/** The settings of where runs go, per repo and per collection. @req FR:reactor/sweep-driver/cloud.choose */
export const RUN_IN_PRS = 'queue.agent.runIn.prs';
export const RUN_IN_REPOS = 'queue.agent.runIn.repos';
export const RUN_IN_COLLECTIONS = 'queue.agent.runIn.collections';

const placeOf = (v: string | undefined): RunIn | undefined => { const x = v?.trim().toLowerCase(); return x === 'cloud' || x === 'local' ? x : undefined; };

/** Where runs go by default: `queue.agent.runIn`, `cloud` or `local` (the default). @req FR:reactor/sweep-driver/cloud.choose */
export function runInOf(values: Record<string, string>): RunIn {
  return placeOf(values['queue.agent.runIn']) ?? 'local';
}

/** `{name}={local|cloud}` pairs split by `;`, by lowercase name. */
export function runInPairs(s: string | undefined): Record<string, RunIn> {
  const out: Record<string, RunIn> = {};
  for (const part of (s ?? '').split(';')) {
    const i = part.lastIndexOf('=');
    const name = part.slice(0, i).trim().toLowerCase();
    const place = placeOf(part.slice(i + 1));
    if (i > 0 && name && place) out[name] = place;
  }
  return out;
}

/** Sets or removes (`undefined`, which inherits) the place of one name in a map setting. */
export function setRunIn(s: string | undefined, name: string, place: RunIn | undefined): string {
  const rest = (s ?? '').split(';').map((x) => x.trim()).filter((x) => x && x.slice(0, x.lastIndexOf('=')).trim().toLowerCase() !== name.toLowerCase());
  return [...rest, ...(place ? [`${name}=${place}`] : [])].join(';');
}

/** The collection of a repo, as the board names it: a collection that names the repo, else one that names its owner, else the owner. */
export function collectionOfRepo(values: Record<string, string>, repo: string): string {
  const list = parseCollections(values['queue.collections'] ?? '');
  const named = (slash: boolean) => list.find((c) => c.match.some((m) => m.includes('/') === slash && entryMatches(m, repo)));
  return (named(true) ?? named(false))?.name ?? repo.split('/')[0] ?? '';
}

/**
 * Where the runs of one repo go: the PR setting when a key is given, then the repo setting, then its collection, then the default.
 * @req FR:reactor/sweep-driver/cloud.choose
 */
export function runInFor(values: Record<string, string>, repo: string, key?: string): RunIn {
  return (key ? runInPairs(values[RUN_IN_PRS])[key.toLowerCase()] : undefined) ?? runInPairs(values[RUN_IN_REPOS])[repo.toLowerCase()] ?? runInPairs(values[RUN_IN_COLLECTIONS])[collectionOfRepo(values, repo).toLowerCase()] ?? runInOf(values);
}

/** Whether any setting sends runs to the cloud. @req FR:reactor/sweep-driver/cloud.ready */
export function anyCloud(values: Record<string, string>): boolean {
  return runInOf(values) === 'cloud' || [RUN_IN_PRS, RUN_IN_REPOS, RUN_IN_COLLECTIONS].some((k) => Object.values(runInPairs(values[k])).includes('cloud'));
}

/** The base clone of a repo. @req FR:reactor/sweep-driver/cloud.base */
export const baseDir = (repo: string, values: Record<string, string> = {}): string => join(cloudRoot(values), ...repo.split('/'));

/** The fix of a base clone that Claude Code does not trust yet. @req FR:reactor/sweep-driver/cloud.base.trust */
export const trustFix = (repo: string): string => `The folder of ${repo} is not trusted. Set up cloud for it in Settings.`;

/**
 * Whether Claude Code trusts a folder: it reads `~/.claude.json` and never writes it.
 * @req FR:reactor/sweep-driver/cloud.base.trust
 */
export function isTrusted(dir: string, file = join(homedir(), '.claude.json')): boolean {
  let projects: Record<string, { hasTrustDialogAccepted?: unknown }> = {};
  try { projects = readProjects(file); } catch { return false; }
  let real = dir;
  try { real = realpathSync(dir); } catch { /* a folder not made yet */ }
  return [dir, real].some((d) => projects[d]?.hasTrustDialogAccepted === true);
}

/** The projects of the Claude Code file, read again only when the file changes, because each look of the driver asks. @req NFR:reactor/sweep-driver/cost */
let trustCache: { file: string; stamp: string; projects: Record<string, { hasTrustDialogAccepted?: unknown }> } | undefined;
function readProjects(file: string): Record<string, { hasTrustDialogAccepted?: unknown }> {
  const st = statSync(file);
  const stamp = `${st.mtimeMs}:${st.size}`;
  if (trustCache?.file === file && trustCache.stamp === stamp) return trustCache.projects;
  const projects = (JSON.parse(readFileSync(file, 'utf8')) as { projects?: Record<string, { hasTrustDialogAccepted?: unknown }> }).projects ?? {};
  trustCache = { file, stamp, projects };
  return projects;
}

/** The words of the trust dialog of Claude Code. */
const TRUST_ASK = /quick safety check|trust this folder|do you trust/i;

/** The fix of a start that found no terminal. @req FR:reactor/sweep-driver/cloud.fail @req FR:reactor/sweep-driver/cloud.start.pty */
export const NO_TERMINAL = 'Claude Code found no terminal for the cloud session. Restart Reactor and try again. If it fails again, run on this computer.';

/**
 * Runs `claude --cloud {prompt}` in a pseudo terminal (ConPTY on Windows), and answers its output when it shows the link, exits, or the wait ends.
 * No wrapper command such as `script` starts it, because a wrapper fails when its own input is not a terminal.
 * @req FR:reactor/sweep-driver/cloud.start
 * @req FR:reactor/sweep-driver/cloud.start.pty
 */
export function startInPty(pty: SpawnPty, prompt: string, o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<{ out: string; timedOut: boolean }> {
  return new Promise((ok) => {
    let out = '';
    let done = false;
    let p: Pty;
    const end = (timedOut: boolean) => { if (done) return; done = true; clearTimeout(t); try { p.kill(); } catch { /* it ended */ } ok({ out, timedOut }); };
    const t = setTimeout(() => end(true), o.timeoutMs);
    t.unref?.();
    try { p = pty('claude', ['--cloud', prompt], { cwd: o.cwd, env: o.env, cols: 200, rows: 50 }); } catch (e) { done = true; clearTimeout(t); ok({ out: e instanceof Error ? e.message : String(e), timedOut: false }); return; }
    // The session goes on in the cloud once the link shows, so Reactor stops the local command there; a trust dialog waits for keys that never come.
    p.onData((d) => { out += d; if (parseStart(out).url || TRUST_ASK.test(plain(out))) end(false); });
    p.onExit(() => end(false));
  });
}

/** The text of terminal output with no color codes and no carriage returns. */
// eslint-disable-next-line no-control-regex
export const plain = (s: string): string => s.replace(/\x1b\][^\x07]*\x07|\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[()][A-Z0-9]/g, '').replace(/\r/g, '');

const whole = (v: string | undefined, min: number, max: number, def: number): number => {
  const n = Number(v?.trim());
  return v?.trim() && Number.isInteger(n) && n >= min && n <= max ? n : def;
};
/** The most cloud runs at once: `queue.agent.cloudMax`, 1 to 20, default 5. @req FR:reactor/sweep-driver/cloud.capacity */
export const cloudMax = (values: Record<string, string>): number => whole(values['queue.agent.cloudMax'], 1, 20, 5);
/** The wait for a result, in minutes: `queue.agent.cloudTimeoutMin`, 5 to 240, default 60. @req FR:reactor/sweep-driver/cloud.track.timeout */
export const cloudTimeoutMin = (values: Record<string, string>): number => whole(values['queue.agent.cloudTimeoutMin'], 5, 240, 60);

/** The line that ends the context comment of one run, with no status. @req FR:reactor/sweep-driver/cloud.prompt */
export const runLine = (runId: string): string => `reactor-run:${runId}`;

/** The status a cloud session keeps on the last line of the context comment. @req FR:reactor/sweep-driver/cloud.prompt.status */
export type RunStatusLine = { status: 'working' } | { status: 'done' } | { status: 'blocked'; reason: string };

/**
 * The status of one run from a comment: the line `reactor-run:{id} {status}`. A bare line, from an older prompt, is done.
 * Undefined when the comment has no line of the run.
 * @req FR:reactor/sweep-driver/cloud.prompt.status
 * @req FR:reactor/sweep-driver/cloud.track
 */
export function statusOf(body: string, runId: string): RunStatusLine | undefined {
  const line = runLine(runId);
  let found: RunStatusLine | undefined;
  for (const raw of body.split(/\r?\n/)) {
    const l = raw.trim();
    if (l !== line && !l.startsWith(`${line} `)) continue;
    const rest = l.slice(line.length).trim();
    const m = /^blocked\b:?\s*(.*)$/i.exec(rest);
    // The last line of the run wins, so an update in place reads as the newest status.
    found = m ? { status: 'blocked', reason: m[1]?.trim() || 'The session did not say why.' } : /^working\b/i.test(rest) ? { status: 'working' } : { status: 'done' };
  }
  return found;
}

const list = (title: string, items: string[]) => (items.length ? [`${title}:`, ...items.map((x) => `- ${x}`)] : []);

/**
 * The prompt of a cloud run: the task and rules of every run, the PR context, and how to report.
 * @req FR:reactor/sweep-driver/cloud.prompt
 * @req FR:reactor/sweep-driver/context.prompt
 * @req FR:reactor/sweep-driver/cloud.safe
 * @req FR:reactor/sweep-driver/run.trailer
 */
export function cloudPrompt(w: Work, runId: string, branch: string): string {
  return [
    ...(usesCatalyst(w) ? [...catalystSteps(), ''] : []),
    buildPrompt(w),
    '',
    `You run as a Claude Code cloud session for Reactor. You are on the PR branch ${branch}. Push your commits to this branch only. Do not open a new PR.`,
    'Use `gh api` REST calls for GitHub, because GraphQL is blocked in the cloud.',
    // The cloud session has no env of ours, so the prompt names the driver. @req FR:reactor/sweep-driver/context.comment.driver
    'Reactor is the driver of this run: In your shell, before any Catalyst command, set `CATALYST_DRIVER=reactor` and `CATALYST_DRIVER_TRAILER=' + REACTOR_TRAILER + '`, and use driver=reactor when a playbook takes it as an input.',
    `When you finish, write your final report into the PR context comment of ${w.key}: edit the one comment that contains ${CONTEXT_MARKER}, or add it if there is none.`,
    `Keep its first line ${CONTEXT_MARKER} and its sections Decisions, Open threads, Last report, Suggested tasks, and Session. Put your report under Last report and the next steps under Suggested tasks. State each decision, open thread, and task once, in one short line; leave a section out when it has nothing new.`,
    `The last line of that comment MUST always be the status of this run. Right after you start, write the comment with the last line exactly: ${runLine(runId)} working`,
    `When you finish, set that line to exactly: ${runLine(runId)} done`,
    `When you cannot finish, such as when a step fails or you need the owner, set that line to: ${runLine(runId)} blocked: {the reason in one sentence}`,
    cloudBlockerNote(runId),
    'Write the comment also when you stop early or fail, and say why in Last report.',
    FILE_RULE,
  ].join('\n');
}

/** Whether a run needs Catalyst: a Catalyst command, or a repo of the Catalyst class. */
/** A cloud session that cannot start here can run on this Mac. */
const NEEDS_LOCAL: Blocker = { type: 'needs-local', steps: [] };

export const usesCatalyst = (w: Work): boolean => /\/catalyst:/.test(w.command ?? '') || (w.repoClass === 'catalyst' && !!w.command?.trim());

/** The text a session reports when Catalyst does not load. @req FR:reactor/sweep-driver/cloud.catalyst.fail */
export const NO_CATALYST = 'Catalyst did not load';

/**
 * The first steps of a run that needs Catalyst: a cloud session has no Catalyst plugin, so it installs the package and follows its skill files.
 * @req FR:reactor/sweep-driver/cloud.catalyst
 * @req FR:reactor/sweep-driver/cloud.catalyst.fail
 */
export function catalystSteps(): string[] {
  return [
    'Before the task, load Catalyst, because this cloud session has no Catalyst plugin:',
    '1. In the repo root, run `npx -y -p @xerilium/catalyst catalyst-bootstrap`. If it fails, run `npm install --no-save --no-package-lock @xerilium/catalyst`.',
    '2. For each `/catalyst:{skill}` command in the task, read `node_modules/@xerilium/catalyst/skills/{skill}/SKILL.md` and follow it in place of the command.',
    `If Catalyst does not load, write \`${NO_CATALYST}: {error}\` as the Last report of the PR context comment, and stop.`,
  ];
}

/** The fix of a run that could not load Catalyst. @req FR:reactor/sweep-driver/cloud.catalyst.fail */
export function catalystFix(repo: string, report: string): string | undefined {
  const m = new RegExp(`${NO_CATALYST}:?\\s*(.*)`, 'i').exec(report);
  if (!m) return undefined;
  const why = m[1]?.trim().replace(/\.$/, '');
  return `${NO_CATALYST} in the cloud${why ? `: ${why}` : ''}. Let the cloud environment reach registry.npmjs.org, or run it on this computer.`;
}

/**
 * The prompt of a cloud check of a repo: read the repo, load Catalyst, change nothing, and write one result comment.
 * @req FR:reactor/sweep-driver/cloud.validate
 */
export function checkPrompt(repo: string, n: string, line: string): string {
  return [
    `This is a Reactor cloud check of ${repo}. Do not edit files, commit, or push.`,
    '1. Run `git remote -v` and `git status`, to show that you can read the repo.',
    '2. Load Catalyst: Run `npx -y -p @xerilium/catalyst catalyst-bootstrap`. If it fails, run `npm install --no-save --no-package-lock @xerilium/catalyst`. Then make sure that `node_modules/@xerilium/catalyst/skills/pr-review/SKILL.md` exists.',
    `3. Write one comment on PR ${n} of ${repo} with \`gh api\` REST calls, because GraphQL is blocked: Edit the comment that contains ${CHECK_MARKER}, or add it if there is none.`,
    `Its lines: ${CHECK_MARKER}, then ⚛️ [Catalyst][Reactor] Reactor cloud check, then \`Result: pass\` or \`Result: fail: {the step that failed and its error}\`, and last exactly: ${line}`,
    FILE_RULE,
  ].join('\n');
}

/** How a session posts a comment from a file. @req FR:reactor/sweep-driver/cloud.track.stray */
const FILE_RULE = 'To post text from a file, use `gh api -F body=@file` with a capital F, or `gh pr comment --body-file file`. A lower-case `-f body=@file` or `--body @file` posts the file name and not the text, and the owner then sees no result.';

/** The result of a cloud check comment: pass, or the reason it failed. */
export function checkResult(body: string): { ok: boolean; reason?: string } {
  const m = /^Result:\s*(pass|fail)\b:?\s*(.*)$/im.exec(body);
  if (m?.[1]?.toLowerCase() === 'pass') return { ok: true };
  return { ok: false, reason: m?.[2]?.trim() || 'The cloud check did not say pass.' };
}

/** The session id and link from the output of `claude --cloud`. @req FR:reactor/sweep-driver/cloud.start */
export function parseStart(raw: string): { id?: string; url?: string } {
  const out = plain(raw);
  const url = /View:\s*(https:\/\/\S+)/.exec(out)?.[1];
  const id = /--teleport\s+(\S+)/.exec(out)?.[1] ?? (url ? /\/code\/([\w-]+)/.exec(url)?.[1] : undefined);
  return { ...(id ? { id } : {}), ...(url ? { url: url.replace(/\?.*$/, '') } : {}) };
}

/** A start failure in words, with its fix. Undefined when the class is not known. @req FR:reactor/sweep-driver/cloud.fail */
export function classify(raw: string, repo = ''): string | undefined {
  const out = plain(raw);
  if (TRUST_ASK.test(out)) return trustFix(repo);
  if (/tcgetattr|ioctl|not a tty|inappropriate ioctl|operation not supported on socket|raw mode is not supported/i.test(out)) return NO_TERMINAL;
  if (/not (logged|signed) in|failed to authenticate|auth setup failed|claude auth login|\/login/i.test(out)) return 'Claude Code is not signed in with a Claude account. Run `claude auth login`, then try again.';
  if (/disabled by your organization|allow_remote_sessions|third-party provider|bedrock|vertex/i.test(out)) return 'Cloud sessions are off for this account. Ask an Owner to turn them on, or run on this computer.';
  if (/not on GitHub|unpushed|was not checked out/i.test(out)) return 'The PR branch is not on GitHub. Push it, then try again.';
  // Only output that names the GitHub connection or the cloud environment counts; a loose match guessed a cause the output did not show.
  if (/unable to create cloud session|failed to create (?:a )?(?:cloud )?(?:remote )?session|no (?:cloud )?environments? (?:found|available|configured|selected)|environment (?:is )?(?:required|not found|not configured)|github (?:app|integration|connection) (?:is )?(?:not|required|missing)|connect (?:your )?github/i.test(out)) return 'Claude could not start a cloud session. Check your GitHub connection and cloud environment at claude.ai/code.';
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
  if (method !== 'claude.ai') return fail('Sign in to Claude Code with your Claude account to run in the cloud. Run `claude auth login`.');
  const gh = await run('gh', ['auth', 'status']).catch(() => ({ code: 1, out: '' }));
  if (gh.code !== 0) return fail('Sign in to GitHub to run in the cloud. Run `gh auth login`.');
  return { id: 'cloud', ok: true, reason: '' };
}

/**
 * The text of the context comment that ends with the line of the run, or undefined while there is none.
 * @req FR:reactor/sweep-driver/cloud.track
 */
export function findResult(bodies: string[], runId: string): string | undefined {
  return bodies.find((b) => b.includes(CONTEXT_MARKER) && !!statusOf(b, runId));
}

/** The Last report section of a context comment, else the whole comment with no marker and no run line. */
export function reportOf(body: string, runId: string): string {
  const m = /^#+\s*Last report\s*$([\s\S]*?)(?=^#+\s|(?![\s\S]))/im.exec(body);
  const text = m?.[1] ?? body;
  const line = runLine(runId);
  return text.split(/\r?\n/).filter((l) => l.trim() !== CONTEXT_MARKER && l.trim() !== line && !l.trim().startsWith(`${line} `)).join('\n').trim();
}

/**
 * The active cloud runs as sessions of the view: owner `reactor`, kind `Cloud`, with the link where they stop.
 * @req FR:reactor/sweep-driver/cloud.track.link
 * @req FR:reactor/sweep-driver/cloud.stop
 */
export function cloudSessions(runs: Run[]): Session[] {
  return runs.filter((r) => r.backend === CLOUD && (r.status === 'starting' || r.status === 'running')).map((r) => ({
    id: r.id, name: r.key, kind: 'cloud', kindLabel: 'Cloud', folder: '', startedAt: r.startedAt, cpu: 0, memMB: 0,
    status: 'active', owner: 'reactor', pid: 0, stoppable: false, ...(r.url ? { url: r.url } : {}), ...runFacts(r),
  }));
}


export interface CloudExecutorDeps {
  exec: CloudExec;
  values: () => Record<string, string>;
  env?: NodeJS.ProcessEnv;
  store?: CloudStore;
  /** The base clone of a repo. */
  base?: (repo: string) => string;
  /** Whether Claude Code trusts a folder. */
  trusted?: (dir: string) => boolean;
  /** The pseudo terminal the session starts in; undefined when node-pty cannot load. @req FR:reactor/sweep-driver/cloud.start.pty */
  pty?: SpawnPty;
  /** Waits `ms`, or less when the signal aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  id?: () => string;
  log?: (event: string, fields: Record<string, unknown>) => void;
  /** Why the cloud check fails, or undefined while it passes or has not run. @req FR:reactor/sweep-driver/cloud.hold */
  notReady?: () => string | undefined;
  /** Whether the base clone of a repo exists. @req FR:reactor/sweep-driver/cloud.hold */
  hasBase?: (dir: string) => boolean;
}

/** The cloud executor, with the cloud check of a repo and a read for a late result. */
export interface CloudExecutor extends SweepExecutor {
  /** Where a run of the repo, or of one PR, goes by the settings. @req FR:reactor/sweep-driver/cloud.choose */
  where(repo: string, key?: string): RunIn;
  /** What the cloud setup of a repo lacks, in words; empty when a run can start. @req FR:reactor/sweep-driver/cloud.hold */
  missing(repo: string): string[];
  /** Starts a cloud check of a repo, and answers the state at once. @req FR:reactor/sweep-driver/cloud.validate */
  validate(repo: string): Promise<RepoCheck>;
  /** Reads the PR once for a run that waits for a result. @req FR:reactor/sweep-driver/cloud.track.repoll */
  recheck(runId: string): Promise<{ found: boolean; report?: string; error?: string }>;
  /** Which of these PRs hold a comment of a session that is only a file name. @req FR:reactor/sweep-driver/cloud.track.scan */
  scanStray(prs: { key: string; since: string }[]): Promise<string[]>;
  /** The kept state: the tracked sessions and the check of each repo. */
  state(): ReturnType<CloudStore['get']>;
  /** Makes the base clone of a repo when there is none. @req FR:reactor/sweep-driver/cloud.setup */
  ensureBase(repo: string): Promise<{ dir: string } | { error: string }>;
  /** Whether Claude Code trusts the base clone of a repo. @req FR:reactor/sweep-driver/cloud.setup.detect */
  trustedBase(repo: string): boolean;
}

const realSleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok) => {
  if (signal.aborted) { ok(); return; }
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal.removeEventListener('abort', done); ok(); }
  signal.addEventListener('abort', done, { once: true });
});

/** The fix of a repo with no cloud pass yet. @req FR:reactor/sweep-driver/cloud.hold */
export const checkFirst = (repo: string): string => `Set up cloud for ${repo} in Settings first.`;

/**
 * @req FR:reactor/sweep-driver/cloud.choose
 * @req FR:reactor/sweep-driver/cloud.choose.seam
 * @req FR:reactor/sweep-driver/cloud.hold
 * @req FR:reactor/sweep-driver/cloud.hold.start
 * @req FR:reactor/sweep-driver/cloud.base
 * @req FR:reactor/sweep-driver/cloud.base.trust
 * @req FR:reactor/sweep-driver/cloud.start
 * @req FR:reactor/sweep-driver/cloud.start.fork
 * @req FR:reactor/sweep-driver/cloud.start.once
 * @req FR:reactor/sweep-driver/cloud.start.pty
 * @req FR:reactor/sweep-driver/cloud.start.output
 * @req FR:reactor/sweep-driver/cloud.track
 * @req FR:reactor/sweep-driver/cloud.track.timeout
 * @req FR:reactor/sweep-driver/cloud.track.link
 * @req FR:reactor/sweep-driver/cloud.track.nolink
 * @req FR:reactor/sweep-driver/cloud.stop
 * @req FR:reactor/sweep-driver/cloud.capacity
 * @req FR:reactor/sweep-driver/cloud.fail
 * @req FR:reactor/sweep-driver/cloud.catalyst.fail
 * @req FR:reactor/sweep-driver/cloud.validate
 * @req FR:reactor/sweep-driver/cloud.validate.none
 * @req FR:reactor/sweep-driver/cloud.validate.keep
 * @req FR:reactor/sweep-driver/cloud.track.blocked
 * @req FR:reactor/sweep-driver/cloud.local
 * @req FR:reactor/sweep-driver/cloud.safe
 * @req FR:reactor/sweep-driver/arc.seam
 */
export function createCloudExecutor({
  exec, values, env = process.env, store = createCloudStore(), base = (repo: string) => join(cloudRoot(values()), ...repo.split('/')), trusted = (d) => isTrusted(d), pty,
  sleep = realSleep, now = Date.now, id = () => Math.random().toString(36).slice(2, 10), log = () => undefined, notReady = () => undefined,
  hasBase = (dir) => existsSync(join(dir, '.git')),
}: CloudExecutorDeps): CloudExecutor {
  let active = 0;
  /** Where a run goes by the settings alone: a repo that needs setup holds its work, and never runs on this Mac in its place. @req FR:reactor/sweep-driver/cloud.hold */
  const whereOf = (repo: string, key?: string): RunIn => runInFor(values(), repo, key);
  /** What the setup of a repo lacks, in the words of the steps of Set up cloud. @req FR:reactor/sweep-driver/cloud.hold */
  const missingOf = (repo: string): string[] => {
    const dir = base(repo);
    const why = notReady();
    const pass = store.repo(repo)?.state === 'pass';
    const out: string[] = [];
    if (why) out.push(why.replace(/\.$/, ''));
    if (!hasBase(dir)) out.push('Copy the repo');
    if (!trusted(dir)) out.push('Trust the folder');
    if (!pass) out.push(store.repo(repo)?.state === 'checking' ? 'Check cloud (running now)' : 'Check cloud');
    return out;
  };
  const need = (repo: string): SetupNeed | undefined => { const m = missingOf(repo); return m.length ? { repo, missing: m } : undefined; };
  // `gh` and `git` run with the sign-in of the owner; the agent gets no token. @req FR:reactor/sweep-driver/cloud.safe
  const gh = (args: string[]) => exec('gh', args, { env }).catch(() => ({ code: 1, out: '' }));
  const git = (dir: string, args: string[]) => exec('git', ['-C', dir, ...args], { env }).catch(() => ({ code: 1, out: '' }));
  /** The friendly name of a repo, for every message the owner reads. @req FR:reactor/sweep-driver/block.notice.names */
  const label = (repo: string) => repoLabel(repo, values()['queue.names']);
  /** A cause, as a sentence after the failure; empty when the output shows none. */
  const because = (cause: string | undefined) => (cause ? ` ${cause}` : '');
  const failed = (error: string, more: Partial<Outcome> = {}): Outcome => ({ status: 'failed', error, ...more });
  const stamp = () => new Date(now()).toISOString();
  // One start per repo at a time, because each start checks out a branch in the one base clone.
  const locks = new Map<string, Promise<unknown>>();
  const serial = <T>(repo: string, fn: () => Promise<T>): Promise<T> => {
    const k = repo.toLowerCase();
    const next = (locks.get(k) ?? Promise.resolve()).then(fn, fn);
    locks.set(k, next.catch(() => undefined));
    return next;
  };

  /** Makes the base clone when there is none. @req FR:reactor/sweep-driver/cloud.base */
  const ensure = async (repo: string): Promise<{ dir: string } | Outcome> => {
    const dir = base(repo);
    if (existsSync(join(dir, '.git'))) return { dir };
    mkdirSync(dirname(dir), { recursive: true });
    const c = await gh(['repo', 'clone', repo, dir, '--', '--depth', '1']);
    return c.code === 0 ? { dir } : failed(`Reactor could not clone ${label(repo)}.${because(gitCause(c.out))}`);
  };

  /** Makes the base clone when there is none, checks its trust, and checks out the branch. */
  const prepare = async (repo: string, branch: string): Promise<{ dir: string } | Outcome> => {
    const b = await ensure(repo);
    if (!('dir' in b)) return b;
    const dir = b.dir;
    // Reactor reads the trust and never answers the dialog. @req FR:reactor/sweep-driver/cloud.base.trust
    if (!trusted(dir)) return failed(trustFix(label(repo)), { noRetry: true, setup: { repo, missing: ['Trust the folder'] } });
    const f = await git(dir, ['fetch', '--depth', '1', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
    if (f.code !== 0) return failed(`Reactor could not fetch ${branch} from ${label(repo)}.${because(gitCause(f.out))}`);
    const co = await git(dir, ['checkout', '--force', '-B', branch, `origin/${branch}`]);
    if (co.code !== 0) return failed(`Reactor could not check out ${branch}.${because(gitCause(co.out))}`);
    return { dir };
  };

  /** Starts the session from the base clone in a pseudo terminal, and answers its link. */
  const launch = async (repo: string, branch: string, prompt: string): Promise<{ url: string } | Outcome> => {
    if (!pty) return failed(NO_TERMINAL, { noRetry: true, offerLocal: true, blocker: NEEDS_LOCAL });
    return serial(repo, async () => {
      const p = await prepare(repo, branch);
      if (!('dir' in p)) return p;
      const r = await startInPty(pty, prompt, { cwd: p.dir, env: runEnv(env), timeoutMs: START_MS });
      const text = plain(r.out).trim();
      // The run log keeps the real output, clipped. @req FR:reactor/sweep-driver/cloud.start.output
      log('cloud.start-output', { repo, branch, ...(r.timedOut ? { timedOut: true } : {}), out: text.slice(-START_LOG_CHARS) });
      const s = parseStart(r.out);
      if (s.url) return { url: s.url };
      // A session may exist after a start with no link, so no start is tried again; the notice offers this Mac. @req FR:reactor/sweep-driver/cloud.start.once @req FR:reactor/sweep-driver/cloud.start.output
      const why = classify(r.out, label(repo)) ?? (r.timedOut ? `The cloud session showed no link in ${START_MS / 60_000} min.` : 'The cloud session did not start. See the run log for the output of Claude Code.');
      return failed(why, { noRetry: true, offerLocal: true, blocker: NEEDS_LOCAL });
    });
  };

  /** The PR head branch, or the reason the run cannot use it. */
  const headOf = async (repo: string, n: string): Promise<{ branch: string } | Outcome> => {
    const pr = await gh(['pr', 'view', n, '-R', repo, '--json', 'headRefName,isCrossRepository']);
    if (pr.code !== 0) return failed(`Reactor could not read the PR from GitHub.${because(gitCause(pr.out))}`, { noRetry: true });
    let head: { headRefName?: string; isCrossRepository?: boolean };
    try { head = JSON.parse(pr.out) as typeof head; } catch { return failed('Reactor could not read the branch of this PR.'); }
    if (head.isCrossRepository) return failed('This PR is from a fork. Run it on this computer.', { noRetry: true });
    return head.headRefName ? { branch: head.headRefName } : failed('Reactor could not read the branch of this PR.');
  };

  /** The marked comments of a PR that carry a line of the run that ends it, read once with read-only `gh`. A `working` line does not end it. */
  // The session writes the comment with the sign-in of the owner, so only that author counts: no one else can forge a result or a report on a PR. A login that is unknown reads nothing. @req NFR:reactor/sweep-driver/safe
  let me: Promise<string> | undefined;
  const login = (): Promise<string> => (me ??= gh(['api', 'user', '--jq', '.login']).then((r) => { const l = r.out.trim(); return r.code === 0 && /^[A-Za-z0-9-]{1,39}(\[bot\])?$/.test(l) ? l : ''; }).then((l) => { if (!l) me = undefined; return l; }));
  const read = async (repo: string, n: string, marker: string, line: string): Promise<string | undefined> => {
    const who = await login();
    if (!who) return undefined;
    const r = await gh(['api', '--paginate', `repos/${repo}/issues/${n}/comments`, '--jq', `.[] | select(.user.login == "${who}" and (.body | contains("${marker}"))) | .body`]);
    if (r.code !== 0 || !r.out.includes(marker)) return undefined;
    // @req FR:reactor/sweep-driver/cloud.prompt.status
    const st = statusOf(r.out, line.slice('reactor-run:'.length));
    return st && st.status !== 'working' ? r.out : undefined;
  };

  /**
   * A comment of the owner after the session started whose whole text is a file name, such as `@/tmp/report.md`: the session finished and posted its path and not its report.
   * @req FR:reactor/sweep-driver/cloud.track.stray
   */
  const stray = async (repo: string, n: string, since: string): Promise<boolean> => {
    const r = await gh(['api', '--paginate', `repos/${repo}/issues/${n}/comments`, '--jq', `.[] | select(.created_at >= "${since}") | .body | @json`]);
    if (r.code !== 0) return false;
    // One JSON string for each comment; the text before a footer rule is the text the session meant. @req FR:reactor/sweep-driver/cloud.track.stray
    return r.out.split(/\r?\n/).some((l) => { try { const b: unknown = JSON.parse(l); return typeof b === 'string' && /^\s*@\S+\s*$/.test(b.split(/\r?\n-{3,}\r?\n/)[0] ?? ''); } catch { return false; } });
  };
  const STRAY = (url: string) => `The cloud session finished, but its comment holds a file name and not its result. Open the session: ${url}`;

  /** Reads the PR after 30 seconds, then at a wait that doubles up to 2 minutes, until the line shows or the wait ends. */
  const track = async (repo: string, n: string, marker: string, line: string, min: number, signal: AbortSignal): Promise<{ body?: string; aborted?: boolean }> => {
    const end = now() + min * 60_000;
    let wait = POLL_MS;
    while (!signal.aborted) {
      await sleep(Math.min(wait, Math.max(0, end - now())), signal);
      if (signal.aborted) break;
      wait = Math.min(wait * 2, POLL_MAX_MS);
      // A read that fails tries again at the next wait.
      const body = await read(repo, n, marker, line);
      if (body) return { body };
      if (now() >= end) return {};
    }
    return { aborted: true };
  };

  /** The outcome of a context comment: done with its report, or failed when Catalyst did not load. */
  const outcomeOf = (repo: string, body: string, lineId: string): Outcome => {
    const st = statusOf(body, lineId);
    // A blocked session asks the owner; the owner may run the action on this Mac. @req FR:reactor/sweep-driver/cloud.track.blocked
    // A session that only waits for another did its work. @req FR:reactor/sweep-driver/run.wait
    const typed = st?.status === 'blocked' ? parseBlocker(body, blockerLine(lineId.slice(runLine('').length))) : undefined;
    const reason = st?.status === 'blocked' ? st.reason.replace(/\.$/, '') : '';
    if (st?.status === 'blocked' && (typed?.type === 'waiting' || (!typed && onlyWaits([reason])))) return { status: 'done', report: reportOf(findResult([body], lineId) ?? body, lineId), waits: typed ? typed.steps : [reason] };
    // The report goes along: a question in it becomes the card. @req FR:reactor/decisions/card.run
    if (st?.status === 'blocked') return { ...failed(`The cloud session is blocked: ${st.reason.replace(/\.$/, '')}.`, { noRetry: true, offerLocal: true, blocker: typed ?? UNKNOWN_BLOCKER }), report: reportOf(findResult([body], lineId) ?? body, lineId) };
    const report = reportOf(findResult([body], lineId) ?? body, lineId);
    const noCatalyst = catalystFix(repo, report);
    return noCatalyst ? failed(noCatalyst, { noRetry: true }) : { status: 'done', report };
  };

  const ex: CloudExecutor = {
    name: CLOUD,
    place: 'cloud',
    canRun: (w) => (w.runIn ?? whereOf(w.key.split('#')[0] ?? '', w.key)) === 'cloud',
    where: whereOf,
    missing: missingOf,
    // A run starts in the cloud only once the repo is set up; the driver holds the work and asks the owner. @req FR:reactor/sweep-driver/cloud.hold
    setup: (w) => (store.session(w.id) ? undefined : need(w.key.split('#')[0] ?? '')),
    admit: () => (active >= cloudMax(values()) ? `${active} cloud ${active === 1 ? 'run is' : 'runs are'} active, and the limit is ${cloudMax(values())}. This run waits.` : undefined),
    // The driver timer is a backstop after the wait of the tracking.
    timeoutMs: () => (cloudTimeoutMin(values()) + 5) * 60_000,
    async run(w: Work, ctx: RunContext): Promise<Outcome> {
      const [repo = '', n = ''] = w.key.split('#');
      active++;
      try {
        // A session that an earlier run started is tracked again, not started twice. @req FR:reactor/sweep-driver/cloud.start.once
        let s = store.session(w.id);
        if (!s) {
          // @req FR:reactor/sweep-driver/cloud.hold.start
          if (store.repo(repo)?.state !== 'pass') return failed(checkFirst(label(repo)), { noRetry: true, setup: { repo, missing: ['Check cloud'] } });
          const head = await headOf(repo, n);
          if (!('branch' in head)) return head;
          const line = ctx.runId ?? w.id;
          const started = await launch(repo, head.branch, cloudPrompt(w, line, head.branch));
          if (!('url' in started)) { log('cloud.start-failed', { key: w.key, error: started.error }); return started; }
          s = { request: w.id, line, run: ctx.runId ?? w.id, key: w.key, url: started.url, at: stamp() };
          log('cloud.start', { key: w.key, run: line, url: started.url });
        } else log('cloud.resume', { key: w.key, run: s.line, url: s.url });
        s = { ...s, run: ctx.runId ?? s.run, waiting: false };
        store.put(s);
        // @req FR:reactor/sweep-driver/registry.record.command @req FR:reactor/sweep-driver/registry.record.with
        ctx.spawned({ backend: CLOUD, url: s.url, command: redact(taskOf(w).split('\n')[0]!.trim()) ?? 'claude --cloud', ranWith: 'claude --cloud' });
        const min = cloudTimeoutMin(values());
        const t = await track(repo, n, CONTEXT_MARKER, runLine(s.line), min, ctx.signal);
        if (t.body) {
          store.drop(w.id);
          const out = outcomeOf(repo, t.body, s.line);
          // A run that ends well proves the cloud for the repo. @req FR:reactor/sweep-driver/cloud.validate.keep
          if (out.status === 'done') store.setRepo(repo, { state: 'pass', at: stamp(), url: s.url });
          return out;
        }
        if (t.aborted) {
          // A quit keeps the session, and the next start tracks it again. @req FR:reactor/sweep-driver/cloud.start.quit
          if (ctx.signal.reason === 'shutdown') return { status: 'cancelled', detached: true };
          store.drop(w.id);
          // A stop ends the tracking only; the session stops at its link. @req FR:reactor/sweep-driver/cloud.stop
          return { status: 'cancelled', error: `Reactor stopped tracking this session. To stop it, open ${s.url}.` };
        }
        // The run waits for a result: a check reads the PR again, and no second session starts. @req FR:reactor/sweep-driver/cloud.track.repoll
        store.put({ ...s, waiting: true });
        // The session may have finished with a comment that holds only a file name; say that, not a timeout. @req FR:reactor/sweep-driver/cloud.track.stray
        if (await stray(repo, n, s.at)) return failed(STRAY(s.url), { noRetry: true, offerLocal: true });
        // The owner may run it on this Mac. @req FR:reactor/sweep-driver/cloud.local
        return failed(`No result in ${min} min. Open the session: ${s.url}`, { noRetry: true, offerLocal: true });
      } finally { active--; }
    },

    async validate(repo) {
      const cur = store.repo(repo);
      if (cur?.state === 'checking') return cur;
      const set = (c: Omit<RepoCheck, 'at'>) => { const v = { ...c, at: stamp() }; store.setRepo(repo, v); return v; };
      const fail = (reason: string, url?: string) => set({ state: 'fail', reason, ...(url ? { url } : {}) });
      // An open PR of the owner first, else any open PR that is not from a fork. @req FR:reactor/sweep-driver/cloud.validate.none
      const list = async (mine: boolean) => {
        const r = await gh(['pr', 'list', '-R', repo, '--state', 'open', '--json', 'number,headRefName,isCrossRepository', '--limit', '20', ...(mine ? ['--author', '@me'] : [])]);
        try { return r.code === 0 ? (JSON.parse(r.out) as { number: number; headRefName: string; isCrossRepository: boolean }[]).filter((p) => !p.isCrossRepository) : []; } catch { return []; }
      };
      const pr = (await list(true))[0] ?? (await list(false))[0];
      if (!pr) return fail('Open a PR in this repo, then check again.');
      const checking = set({ state: 'checking' });
      const line = runLine(`check-${id()}`);
      void (async () => {
        active++;
        try {
          const startedAt = new Date(now()).toISOString();
          const started = await launch(repo, pr.headRefName, checkPrompt(repo, String(pr.number), line));
          if (!('url' in started)) { fail(started.error ?? 'The cloud check did not start.'); return; }
          set({ state: 'checking', url: started.url });
          log('cloud.check', { repo, url: started.url });
          const t = await track(repo, String(pr.number), CHECK_MARKER, line, CHECK_MIN, new AbortController().signal);
          if (!t.body) { fail(await stray(repo, String(pr.number), startedAt) ? STRAY(started.url) : `No result in ${CHECK_MIN} min. Open the session: ${started.url}`, started.url); return; }
          const r = checkResult(t.body);
          if (r.ok) set({ state: 'pass', url: started.url }); else fail(r.reason ?? 'The cloud check failed.', started.url);
        } catch (e) { fail(e instanceof Error ? e.message : String(e)); } finally { active--; }
      })();
      return checking;
    },

    async scanStray(prs) {
      const out: string[] = [];
      for (const p of prs) { const [repo = '', n = ''] = p.key.split('#'); if (repo && n && await stray(repo, n, p.since).catch(() => false)) out.push(p.key); }
      return out;
    },

    async recheck(runId) {
      const s = store.byRun(runId);
      if (!s?.waiting) return { found: false, error: 'This run does not wait for a result.' };
      const [repo = '', n = ''] = s.key.split('#');
      const body = await read(repo, n, CONTEXT_MARKER, runLine(s.line));
      if (!body) return (await stray(repo, n, s.at)) ? { found: true, error: STRAY(s.url) } : { found: false };
      store.drop(s.request);
      const out = outcomeOf(repo, body, s.line);
      if (out.status !== 'done') return { found: true, error: out.error ?? '' };
      store.setRepo(repo, { state: 'pass', at: stamp(), url: s.url });
      return { found: true, report: out.report ?? '' };
    },

    state: () => store.get(),

    ensureBase: (repo) => serial(repo, () => ensure(repo)).then((r) => ('dir' in r ? r : { error: r.error ?? 'Reactor cannot copy the repo.' })),
    trustedBase: (repo) => trusted(base(repo)),
  };
  return ex;
}
