/**
 * The executor seam, and the UI executor behind it: it launches an agent through the first backend that starts.
 */
import { existsSync, readFileSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { NO_MERGE_MS } from '../limits';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DispatchRequest } from '@xerilium/catalyst-queue/schema';
import { reactorPath } from '../userdir';
import { mergeStep, buildPrompt, runEnv, KNOWN_BOT, type MergeDeps, type MergeResult } from './safety';
import type { LaunchSpec, RunHandle, RunResult, Runner } from './runner';
import { BLOCKER_MARKER, parseBlocker } from './blocker';
import { noHooks, type Worktree, type Worktrees } from './worktree';
import { MAX_INSTRUCTIONS } from '../instructions';
import { prLabel } from '@xerilium/catalyst-queue/settings';
import { causeOf, crashed, detailLine, redact } from './errors';
import { createDeps, declaresCatalyst, ownCatalyst } from './deps';
import { prepareBranch, verifyResolved, type Verified } from './prep';
import { oldPinLine } from './safety';
/** The first Catalyst release that reads a large PR. @req FR:reactor/sweep-driver/status.enobufs */
const NEED_BUFFER = '0.4.2';
import type { HistoryEntry } from './types';

/** The repo of a key `owner/repo#n`. */
export const repoOfKey = (key: string): string => (key.includes('#') ? key.slice(0, key.indexOf('#')) : key);

/** One unit of pending work: a queued request, or a saved comment run as an assist. @req FR:reactor/sweep-driver/run.input */
export interface Work {
  /** The time of the newest comment a sweep read. @req FR:reactor/sweep-driver/merge.read.keep */
  read?: number;
  /** How many times the owner asked again for this request. */
  asked?: number;
  /** The id of the request, or `comment:{key}:{at}` for a comment. */
  id: string;
  key: string;
  kind: 'sweep' | 'review' | 'assist' | 'comment' | 'update-status' | 'loop';
  /** A Loop the owner chained to Autopilot: the label goes on only when the loop ends clean. @req FR:reactor/actions/loop.autopilot */
  then?: 'autopilot';
  repoClass: DispatchRequest['repoClass'];
  command?: string;
  /** The text of a saved comment. */
  comment?: string;
  at: string;
  /** What earlier runs of the PR learned; every executor puts it in the prompt. @req FR:reactor/sweep-driver/context.prompt */
  context?: PrContext;
  /** A session a local executor may resume; a cloud executor ignores it. @req FR:reactor/sweep-driver/context.resume */
  resume?: string;
  /** Where this one run goes, over the setting. @req FR:reactor/sweep-driver/cloud.choose */
  runIn?: RunIn;
  /** A lean pass for a brief: it takes the brief model. @req FR:reactor/sweep-driver/brief.model */
  lean?: boolean;
  /** The owner acked the decision to replace a `catalyst` command that is not the Catalyst package: this run replaces it, and the Catalyst check does not block it. @req FR:reactor/decisions/card.retired.own */
  fixCatalyst?: boolean;
  /** A run that derives the test steps of a live test from the linked issue and the diff. @req FR:reactor/sweep-driver/live.steps.derive */
  steps?: boolean;
  /** A run Reactor queued itself, with no request: it restates a held question, or does queued work. @req FR:reactor/decisions/card.restate */
  queued?: 'ask' | 'work';
  /** A run that resolves the conflicts of a rebase of the PR branch: the files that conflict. @req FR:reactor/sweep-driver/prep.resolve */
  resolve?: string[];
  /** The number of the resolve session of the PR: the third runs at the highest effort. @req FR:reactor/sweep-driver/prep.resolve.limit */
  level?: number;
  /** The owner's answer to a question of the AI, for the resolve session that goes on. @req FR:reactor/sweep-driver/decision.rebase.ask */
  answer?: string;
  /** The task of a run that answers a decision by AI; with `fixCatalyst` it replaces the Catalyst check. @req FR:reactor/decisions/card.retired */
  task?: string;
  /** The run answers the decision of its PR: it settles it on success, and reopens it on failure. */
  decision?: boolean;
  /** Whether this run may push the resolved branch. */
  resolvePush?: boolean;
  /** The kind of the original action of a resolve run: it works in that action's folder, so the resolved branch is the one the rerun sees. @req FR:reactor/sweep-driver/prep.resolve.keep */
  folderKind?: Work['kind'];
  /** The id of the follow-up this run starts: a fresh session in the target repo, never on a PR. @req FR:reactor/followups/start.session */
  followup?: string;
  /** The rerun of an action after a resolve run that kept the resolved branch in its folder: the folder is not reset to the PR head. @req FR:reactor/sweep-driver/prep.resolve.keep */
  resolved?: boolean;
}

/** Where a run goes: this Mac or a cloud session. @req FR:reactor/sweep-driver/cloud.choose */
export type RunIn = 'local' | 'cloud';

/**
 * The context of one PR, kept in one PR comment. Platform-neutral: any executor reads it, and the host writes it.
 * @req FR:reactor/sweep-driver/context.comment
 * @req FR:reactor/sweep-driver/context.seam
 */
export interface PrContext {
  decisions: string[];
  /** The review threads still open, one line each. */
  threads: string[];
  /** The final report of the last run, trimmed. */
  lastReport: string;
  followups: string[];
  /** The session id of the last local run. */
  sessionId?: string;
  /** True once the PR is merged or closed. */
  closed?: boolean;
}

/** What an executor can tell the driver while it runs. */
export interface RunContext {
  signal: AbortSignal;
  /** Marks the start of a phase; the one before it ends. @req FR:reactor/sweep-driver/run.phases */
  phase?: (name: 'prepare' | 'prep' | 'install' | 'run') => void;
  /** Reports the Claude session id as soon as the output names it. @req FR:reactor/sweep-driver/run.session.early */
  session?: (id: string) => void;
  /** Reports the backend and the pid, or the link of a cloud session, once the run started. @req FR:reactor/sweep-driver/cloud.track.link */
  spawned(info: { backend: string; pid?: number; url?: string; /** The literal command line, redacted. @req FR:reactor/sweep-driver/registry.record.command */ command?: string; /** @req FR:reactor/sweep-driver/registry.record.with */ ranWith?: string; ranArgs?: string[]; /** The model and the effort the run used, when set. @req FR:reactor/sweep-driver/settings.card.model */ model?: string; effort?: string; /** The output file, the start time of the process, and the folder, for a later host to adopt the run. @req FR:reactor/sweep-driver/run.survive */ outFile?: string; procStart?: number; cwd?: string }): void;
  /** The id of the run in the registry. @req FR:reactor/sweep-driver/cloud.prompt */
  runId?: string;
  /** Hands the driver a channel to the running agent, when the backend takes messages while it works. @req FR:reactor/sweep-driver/live.send */
  live?(channel: LiveRun): void;
}

/** A channel to a running agent. @req FR:reactor/sweep-driver/live.send */
export interface LiveRun {
  /** True while the run takes another message. */
  open(): boolean;
  /** Sends one message; false when the run takes no more. */
  send(text: string): boolean;
  interrupt?(): boolean;
  session?(): string | undefined;
}

/** The message of Save and stop: the agent ends with a report the host saves to the PR context. @req FR:reactor/sweep-driver/live.savestop */
export const SAVE_STOP_PROMPT = 'Reactor asks you to stop now. Start no new step. Push only work that is complete and passes its checks. Then end with your final report: What you did, what is left, the open threads, and the next step, so the next run of this PR continues from it.';
export interface Outcome {
  status: 'done' | 'failed' | 'cancelled';
  error?: string;
  retryable?: boolean;
  /** The exit code of the agent process, when it exited. */
  exitCode?: number;
  /** The final report of the agent, which the host turns into the PR context. @req FR:reactor/sweep-driver/context.write */
  report?: string;
  /** The steps the run was refused: the host does not try again, and the doctor looks at the cause. @req FR:reactor/sweep-driver/run.refused */
  refused?: import('./runner').Refusal[];
  /** The output of a command that failed, already cut and redacted, for the details of its notice. @req FR:reactor/sweep-driver/status.details.keep */
  output?: string;
  /** Why the merge step cannot run in the repo, told once. @req FR:reactor/sweep-driver/merge.bundled.none */
  noMerge?: string;
  /** Why the merge step did not merge an Autopilot PR. @req FR:reactor/sweep-driver/merge.waits */
  mergeWaits?: string;
  /** The session id the run used, for a later resume. @req FR:reactor/sweep-driver/context.resume */
  sessionId?: string;
  /** True when the run was let go at shutdown and keeps working: the registry keeps it active. @req FR:reactor/sweep-driver/run.survive */
  detached?: boolean;
  /** True when a retry must not start: a cloud run with no result would start a second session. @req FR:reactor/sweep-driver/cloud.track.timeout */
  noRetry?: boolean;
  /** Set when the run did not start because its place needs setup: the work goes back to pending with no try. @req FR:reactor/sweep-driver/cloud.hold.start */
  setup?: SetupNeed;
  /** True when the owner may run the action on this Mac in place of the cloud: a blocked run, or one with no result. @req FR:reactor/sweep-driver/cloud.local */
  offerLocal?: boolean;
  /** Why the run ended blocked, as the run said. @req FR:reactor/sweep-driver/run.blocker */
  blocker?: import('./blocker').Blocker;
  /** What a run that ended well waits for: another acts next. @req FR:reactor/sweep-driver/run.wait */
  waits?: string[];
  /** A problem the run went on despite, for a `warning` History note. @req FR:reactor/sweep-driver/severity */
  warning?: string;
  /** Set when the folder has no Catalyst of ours, so nothing ran: the run ends with no try and no park, and one error notice names the repo. @req FR:reactor/sweep-driver/status.deps.version */
  noCatalyst?: { kind: 'missing' | 'wrong' | 'old' | 'build'; details?: string; /** The first release that holds the fix the run needs. @req FR:reactor/sweep-driver/status.enobufs */ need?: string };
  /** The files that conflict in the rebase of the branch; the work did not run. @req FR:reactor/sweep-driver/prep.resolve */
  conflicts?: string[];
  /** The run did nothing and says why; it is no failure. @req FR:reactor/sweep-driver/prep.oldpin */
  skipped?: string;
  /** A resolve run that was not pushed: the resolved branch stays in the folder for the rerun. @req FR:reactor/sweep-driver/prep.resolve.keep */
  kept?: boolean;
}
/** What the place of a run lacks before a run can start there. @req FR:reactor/sweep-driver/cloud.hold */
export interface SetupNeed { repo: string; missing: string[] }
/** The end of an AI test: the outcome, the backend that ran it, and the answer. @req FR:reactor/sweep-driver/verify.same */
export interface TestOutcome extends Outcome { backend?: string; text?: string }

/** The prompt of the AI test: one short answer, no tool, no file. @req FR:reactor/sweep-driver/verify.same */
export const VERIFY_PROMPT = 'This is a Reactor self-test. Do not use any tool, and do not read or change any file. Reply with the single word OK.';
/** The work of the AI test. It names no real PR. */
export const DOCTOR_WORK: Work = { id: 'doctor', key: 'reactor/doctor#0', kind: 'assist', repoClass: 'other', at: '' };
export const VERIFY_WORK: Work = { id: 'verify', key: 'reactor/verify#0', kind: 'assist', repoClass: 'other', at: '' };

/** An empty folder for the AI test, removed after it. */
const emptyFolder = async (): Promise<Worktree> => {
  const root = reactorPath('verify');
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'run-'));
  return { dir, cleanup: async () => rmSync(dir, { recursive: true, force: true }) };
};

/**
 * @req FR:reactor/sweep-driver/run.@function
 * @req FR:reactor/sweep-driver/run.@function.swap
 */
export interface SweepExecutor {
  name: string;
  canRun(work: Work): boolean;
  run(work: Work, ctx: RunContext): Promise<Outcome>;
  /** The guarded merge step of a PR, with no AI. @req FR:reactor/sweep-driver/merge.ready */
  merge?(work: Work): Promise<(import('./safety').MergeResult & { missing?: string }) | undefined>;
  /** Runs the AI test through the same backends as a run. Leave out when the executor cannot test. @req FR:reactor/sweep-driver/verify.same */
  verify?(signal: AbortSignal): Promise<TestOutcome>;
  /** Runs the doctor: one session that may only read, in the folder `dir`. @req FR:reactor/sweep-driver/doctor.ai */
  doctor?(prompt: string, dir: string, signal: AbortSignal): Promise<TestOutcome>;
  /** `cloud` when a run uses no session, server, CPU, or memory of this Mac; the governor then does not admit it. Default `local`. @req FR:reactor/sweep-driver/cloud.capacity */
  place?: RunIn;
  /** Why a new run must wait, such as a full cloud limit; undefined when it may start. Only a `cloud` executor asks. @req FR:reactor/sweep-driver/cloud.capacity */
  admit?(): string | undefined;
  /** The wall clock of a run, in ms, over `queue.agent.timeoutMin`. @req FR:reactor/sweep-driver/cloud.track.timeout */
  timeoutMs?(): number;
  /** What the place of the work lacks, or undefined when a run can start there. The driver holds the work and asks the owner. @req FR:reactor/sweep-driver/cloud.hold */
  setup?(work: Work): SetupNeed | undefined;
}

export interface UiExecutorDeps {
  /** Backends in order: sdk, cli. @req FR:reactor/sweep-driver/run.backend */
  runners: Runner[];
  lists: () => { allow: string[]; deny: string[] };
  /** What the doctor allowed for this install: more tools, and the bypass of the prompt for a protected path in the folder of a run. @req FR:reactor/sweep-driver/doctor.known */
  runtime?: () => { allow: string[]; bypass: boolean };
  /** The `--settings` JSON of the guard hook. @req FR:reactor/sweep-driver/switch.never.hook */
  settings?: () => string | undefined;
  worktrees: Worktrees;
  env?: NodeJS.ProcessEnv;
  /** The merge step of a finished sweep; leave out for none. */
  merge?: () => Omit<MergeDeps, 'env'> | undefined;
  log?: (event: string, fields: Record<string, unknown>) => void;
  /** An id for the working folder of a run. */
  folderId?: (w: Work) => string;
  /** The empty folder of the AI test. */
  scratch?: () => Promise<Worktree>;
  /** Runs a command with no agent, such as `npx catalyst pr`. @req FR:reactor/sweep-driver/status.run */
  exec?: (cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal }) => Promise<{ code: number; out: string }>;
  /** The install of the repo before `catalyst` runs in a folder. @req FR:reactor/sweep-driver/status.deps */
  deps?: ReturnType<typeof createDeps>;
  /** The Catalyst that ships with Reactor, for a repo with none of its own. @req FR:reactor/sweep-driver/merge.bundled */
  bundled?: () => { bin: string } | { error: string } | undefined;
  declares?: (dir: string) => boolean;
  /** True when Claude Code keeps the saved file of a session in the project folder of the working folder. @req FR:reactor/sweep-driver/context.resume.check */
  sessionKnown?: (id: string, cwd: string) => boolean;
  /** The folder of the output files of the runs; leave out for runs that end with this process. @req FR:reactor/sweep-driver/run.survive */
  runs?: string;
  /** The saved friendly names of repos, so a warning names the PR as the owner knows it. @req FR:reactor/sweep-driver/block.notice.names */
  names?: () => string | undefined;
  /** The model and the effort of a local run, by its action. @req FR:reactor/sweep-driver/settings.card.model */
  agent?: (w: Work) => { model?: string; effort?: string; appendSystem?: string; instructions?: string };
  /** True when Reactor may push a rebased branch: the repo allows a push to the PR's own branch. @req FR:reactor/sweep-driver/prep.push */
  canPush?: (w: Work) => boolean;
  /** The review playbook Reactor ships. @req FR:reactor/sweep-driver/switch.untrusted.tools.guide */
  reviewGuide?: () => string | undefined;
  /** Whether the owner took over this bot PR. */
  takenOver?: (key: string) => boolean;
  /** The signed-in owner, whom no run mentions. @req FR:reactor/sweep-driver/switch.publish.owner */
  owner?: () => string | undefined;
  /** Rebases a PR branch that pins an older Catalyst before any run. Off for a host with no `gh`. @req FR:reactor/sweep-driver/prep */
  prepBranch?: boolean;
  /** Writes a rebase or an install failure to History. @req FR:reactor/sweep-driver/context.history.complete */
  history?: (e: HistoryEntry) => void;
  /** The start time of a pid in ms. @req FR:reactor/sweep-driver/run.survive */
  procStart?: (pid: number) => number | undefined;
}

const readText = (p: string): string | undefined => { try { return readFileSync(p, 'utf8'); } catch { return undefined; } };

/** The literal words of what ran a run. @req FR:reactor/sweep-driver/registry.record.with */
const RAN_WITH: Record<string, string> = { cli: 'claude -p', sdk: 'Claude Agent SDK', command: 'catalyst' };

/**
 * What Reactor sent, redacted, as the task line of the prompt, such as `/catalyst:pr-review 2435`; and what ran it, as the exact program and arguments when the backend gives them. The two never show the same text.
 * @req FR:reactor/sweep-driver/registry.record.command
 * @req FR:reactor/sweep-driver/registry.private.body
 */
export function launchLine(backend: string, _spec: Pick<LaunchSpec, 'resume' | 'maxTurns'>, task: string, ranWith?: string, ranArgs?: string[]): { command: string; ranWith: string; ranArgs?: string[] } {
  const command = task.split('\n')[0]!.trim();
  return { command: redact(command) ?? command, ranWith: ranWith ?? RAN_WITH[backend] ?? backend, ...(ranArgs ? { ranArgs } : {}) };
}

/**
 * The project folder name Claude Code gives a working folder: its real path with each character that is not a letter or a digit as `-`.
 * `claude --resume` finds a session only in the project folder of the current folder.
 * @req FR:reactor/sweep-driver/context.resume.check
 */
export const projectName = (dir: string): string => dir.replace(/[^A-Za-z0-9]/g, '-');

/** The session file of an id in the project folder of a working folder. @req FR:reactor/sweep-driver/context.resume.check */
export function savedSession(env: NodeJS.ProcessEnv = process.env): (id: string, cwd: string) => boolean {
  const root = join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
  return (id, cwd) => {
    if (!/^[\w-]{8,}$/.test(id) || !cwd) return false;
    let real = cwd;
    try { real = realpathSync(cwd); } catch { /* not there yet: its own path */ }
    return existsSync(join(root, projectName(real), `${id}.jsonl`));
  };
}

/**
 * The worktree name of a run: one path for each PR and action kind, so a later run works where Claude Code saved its session; a status update gets its own.
 * @req FR:reactor/sweep-driver/run.worktree.stable
 */
export const stableFolder = (w: Work): string => (w.followup ? `followup-${w.followup.replace(/[^\w-]/g, '_')}` : w.kind === 'update-status' ? `${w.id.replace(/[^\w-]/g, '_').slice(-60)}-${Date.now().toString(36)}` : w.key.replace(/[^\w-]/g, "_"));

/** The action whose model and effort a run takes: a resolve run takes the sweep's, not the one of its own assist kind. @req FR:reactor/sweep-driver/settings.card.model */
export const agentKindOf = (w: Pick<Work, 'kind' | 'resolve'>): string => (w.resolve ? 'sweep' : w.kind);

/** The tools a resolve run adds to the allowed ones: the rebase itself. It never pushes; Reactor does. @req FR:reactor/sweep-driver/prep.resolve.verify */
export const RESOLVE_TOOLS: readonly string[] = ['Bash(git rebase:*)', 'Bash(git rm:*)', 'Bash(git restore:*)', 'Bash(git mv:*)'];
/**
 * A run that changes or answers a PR works in its own folder of the PR branch: it may run any command and change any file there, `.claude` and `.xe` too. The deny list and the guard hook stay.
 * @req FR:reactor/sweep-driver/switch.worktree
 */
/** A report that asks the owner to allow a step or says a tool is blocked. @req FR:reactor/sweep-driver/run.refused.complaint */
export const PERMISSION_COMPLAINT = /(?:\b(?:allow|grant|permit|enable)\b[^.\n]{0,40}\b(?:gh|git|npx|bash|command|tool|permission)|(?:is|are|was|were)\s+(?:blocked|denied)\b[^.\n]{0,30}\bhere\b|(?:blocked|denied|refused)\s+by\s+(?:the\s+)?permission|\bpermission\s+(?:was\s+)?denied)/i;
export const WORKTREE_TOOLS: readonly string[] = ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
/** All a run on a PR of another gets: read it, and report on it. The guard narrows `gh api` writes. @req FR:reactor/sweep-driver/switch.untrusted.tools */
export const UNTRUSTED_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'Skill', 'Task', 'TodoWrite', ...['gh pr view', 'gh pr diff', 'gh pr checks', 'gh pr list', 'gh pr comment', 'gh pr review', 'gh issue view', 'gh api', 'git status', 'git log', 'git diff', 'git show', 'git blame', 'git grep', 'git ls-files', 'git ls-tree', 'git cat-file', 'git rev-parse', 'git rev-list', 'git merge-base', 'git shortlog', 'git describe', 'ls', 'cat', 'head', 'tail', 'wc', 'catalyst pr report'].map((c) => `Bash(${c}:*)`)];

/** A `catalyst` whose `gh` output overflows its buffer. */
const ENOBUFS = /ENOBUFS|ERR_CHILD_PROCESS_STDIO_MAXBUFFER/;
/** A large PR that an older Catalyst cannot read: the buffer overflows, or its 15 second limit ends the call. @req FR:reactor/sweep-driver/status.enobufs */
const COPY_TOO_OLD = new RegExp(`${ENOBUFS.source}|GitHub CLI command timed out`);
const NOT_YOURS = 'Reactor does not install the dependencies of a PR you did not write.';
const NO_OWN = "Reactor's own Catalyst is not available. Update or reinstall Reactor.";

/**
 * @req FR:reactor/sweep-driver/run.backend
 * @req FR:reactor/sweep-driver/run.backend.fallback
 * @req FR:reactor/sweep-driver/run.backend.runfail
 * @req FR:reactor/sweep-driver/run.worktree
 * @req FR:reactor/sweep-driver/arc.seam
 * @req FR:reactor/sweep-driver/switch.never.tools
 * @req FR:reactor/sweep-driver/live.send
 */
export function createUiExecutor({ names, runners, lists, runtime, settings = () => undefined, worktrees, env = process.env, merge, bundled = () => undefined, declares = declaresCatalyst, log = () => undefined, folderId = stableFolder, takenOver = () => false, scratch = emptyFolder, exec, deps = createDeps(), sessionKnown = savedSession(env), runs, procStart = () => undefined, agent = () => ({}), reviewGuide = () => undefined, canPush = () => false, prepBranch = false, history, owner }: UiExecutorDeps): SweepExecutor {
  // An install that failed is a History entry; each step with no AI reports. @req FR:reactor/sweep-driver/context.history.complete
  const ensure: typeof deps.ensure = async (...a) => {
    const r = await deps.ensure(...a);
    if (!r.ok && !a[4]?.aborted) history?.({ key: a[1], kind: 'check', action: 'install', what: 'Install', outcome: 'failed', cause: r.error });
    return r;
  };
  /** The `catalyst` of Reactor, for any folder whose copy cannot run `pr`. @req FR:reactor/sweep-driver/status.deps.own */
  const shippedCmd = (bin: string) => (args: string[]): [string, string[]] => ['node', [bin, ...args]];
  // The signed-in user and the default branch of a repo are read once in 10 minutes, not at each run: one GitHub call fewer each. An empty answer is not kept. @req FR:reactor/sweep-driver/github.calls
  const memo = new Map<string, { at: number; v: string }>();
  const once = async (key: string, read: () => Promise<string>): Promise<string> => {
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.v;
    const v = await read();
    if (v) memo.set(key, { at: Date.now(), v });
    return v;
  };
  /** The default branch of the repo of a PR, as the last read said; the guard hook refuses a push to it. @req FR:reactor/sweep-driver/switch.never.hook.hardening */
  const defaultBranch = (w: Work): string | undefined => { const v = memo.get(`default ${w.key.slice(0, w.key.indexOf('#')).toLowerCase()}`)?.v; return v && /^[\w./-]+$/.test(v) ? v : undefined; };
  /** Whether the owner wrote the PR in the repo itself, as the last read of the PR said. */
  const ownedMemo = new Map<string, { at: number; v: boolean }>();
  /** What the PR says about its branch: the head and the base, whether Reactor may push to it, and the default branch. */
  const prInfo = async (w: Work, dir: string, signal: AbortSignal) => {
    const [repo = '', n = ''] = w.key.split('#');
    const run = (c: string, a: string[], o: { cwd: string }) => exec!(c, a, { ...o, env: runEnv(env), signal });
    const info = await run('gh', ['pr', 'view', n, '-R', repo, '--json', 'headRefName,baseRefName,isCrossRepository,author'], { cwd: dir });
    if (info.code !== 0) return undefined;
    const j = JSON.parse(info.out) as { headRefName?: string; baseRefName?: string; isCrossRepository?: boolean; author?: { login?: string; is_bot?: boolean } };
    // A push goes only to a same-repo PR that the signed-in user wrote. @req FR:reactor/sweep-driver/prep.push
    const me = await once('me', async () => (await run('gh', ['api', 'user', '--jq', '.login'], { cwd: dir })).out.trim());
    // A failed login read is not kept, so the next run reads it again.
    const known = /^[\w-]+(?:\[bot\])?$/.test(me);
    if (!known) memo.delete('me');
    // A PR the owner took over is theirs as well. @req FR:reactor/sweep-driver/prep.push.takeover
    const mine = (!!me && j.author?.login?.toLowerCase() === me.toLowerCase()) || takenOver(w.key);
    if (!known && !mine && !j.isCrossRepository) return undefined;
    if (!j.headRefName || !j.baseRefName) return undefined;
    const def = await once(`default ${repo.toLowerCase()}`, async () => (await run('gh', ['repo', 'view', '-R', repo, '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'], { cwd: dir })).out.trim());
    ownedMemo.set(w.key.toLowerCase(), { at: Date.now(), v: !j.isCrossRepository && mine });
    // A step on the code of another runs no git hook. @req FR:reactor/sweep-driver/run.worktree.hooks
    const inPr: typeof run = !j.isCrossRepository && mine ? run : (c, a, o) => exec!(c, a, { ...o, env: noHooks(runEnv(env, { untrusted: true })), signal });
    return { run: inPr, head: j.headRefName, base: j.baseRefName, canPush: !j.isCrossRepository && mine && canPush(w), owned: !j.isCrossRepository && mine, sameRepo: !j.isCrossRepository, def };
  };
  /** True when the PR is in the repo itself and the signed-in owner wrote it; any doubt is false. @req FR:reactor/sweep-driver/status.deps.token.owner */
  const isOwned = async (w: Work, dir: string, signal: AbortSignal): Promise<boolean> => { const hit = ownedMemo.get(w.key.toLowerCase()); if (hit && Date.now() - hit.at < 2 * 60_000) return hit.v; try { return !!(await prInfo(w, dir, signal))?.owned; } catch { return false; } };
  /** Who wrote the PR, read at most twice; `unknown` when both reads fail. @req FR:reactor/sweep-driver/switch.untrusted.unknown */
  const ownership = async (w: Work, dir: string, signal: AbortSignal): Promise<'owned' | 'other' | 'unknown'> => {
    const hit = ownedMemo.get(w.key.toLowerCase());
    if (hit && Date.now() - hit.at < 2 * 60_000) return hit.v ? 'owned' : 'other';
    for (let n = 0; n < 2; n++) {
      try { const p = await prInfo(w, dir, signal); if (p) return p.owned ? 'owned' : 'other'; } catch { /* the second read, then unknown */ }
    }
    return 'unknown';
  };
  const unchecked = (w: Work) => ({ status: 'failed' as const, error: `Reactor could not check who wrote ${w.key}. Try again.`, retryable: true });
  /** The `CLAUDE.md` of the default branch, for a same-repo PR whose own settings a run does not load. @req FR:reactor/sweep-driver/switch.untrusted.instructions */
  const baseInstructions = async (w: Work, dir: string, signal: AbortSignal): Promise<string | undefined> => {
    try {
      if (!(await prInfo(w, dir, signal))?.sameRepo) return undefined;
      const r = await exec!('git', ['-C', dir, 'show', 'refs/remotes/origin/HEAD:CLAUDE.md'], { cwd: dir, env: noHooks(runEnv(env, { untrusted: true })), signal });
      const text = r.code === 0 ? r.out.trim().slice(0, MAX_INSTRUCTIONS) : '';
      return text ? `These are the CLAUDE.md instructions of the default branch of ${repoOfKey(w.key)}. Follow them.\n\n${text}` : undefined;
    } catch { return undefined; }
  };
  /**
   * Before any AI, a PR branch that pins an older Catalyst than the default branch is rebased onto it.
   * @req FR:reactor/sweep-driver/prep
   */
  const prep = async (w: Work, dir: string, signal: AbortSignal, readOnly = false): Promise<{ error?: string; conflicts?: string[]; oldPin?: string } | undefined> => {
    if (!prepBranch || !exec || !dir || !w.key.includes('#') || w.fixCatalyst || w.resolve) return undefined;
    try {
      const p = await prInfo(w, dir, signal);
      if (!p) return undefined;
      const r = await prepareBranch({ dir, base: p.base, head: p.head, ...(/^[\w./-]+$/.test(p.def) ? { defaultBranch: p.def } : {}), canPush: p.canPush, readOnly, label: prLabel(w.key, names?.()), exec: p.run, branchPackage: readText(join(dir, 'package.json')) });
      log('driver.prep', { key: w.key, rebased: r.rebased, ...(r.pushed !== undefined ? { pushed: r.pushed } : {}), ...(r.conflicts ? { conflicts: r.conflicts } : {}), ...(r.note ? { note: r.note } : {}) });
      if (r.rebased || r.error) history?.({ key: w.key, kind: 'check', action: 'rebase', what: 'Rebase onto the default branch', outcome: r.error ? 'failed' : 'done', ...(r.error ? { cause: r.error } : {}) });
      if (r.oldPin) history?.({ key: w.key, kind: 'check', action: 'rebase', what: `Rebase skipped: The PR is stacked on ${p.base} and pins Catalyst ${r.oldPin}`, outcome: 'done' });
      return r.error ? { error: r.error, ...(r.conflicts?.length ? { conflicts: r.conflicts } : {}) } : r.oldPin ? { oldPin: r.oldPin } : undefined;
    } catch { return undefined; }
  };
  /** The check of a resolve run in its folder. @req FR:reactor/sweep-driver/prep.resolve.verify */
  const verifyResolve = async (w: Work, dir: string, signal: AbortSignal): Promise<Verified> => {
    const label = prLabel(w.key, names?.());
    try {
      const p = await prInfo(w, dir, signal);
      if (!p) return { ok: false, error: `Reactor could not read the branch of ${label} to check the resolve run.` };
      return await verifyResolved({ dir, base: p.base, head: p.head, canPush: p.canPush, label, exec: p.run });
    } catch (e) { return { ok: false, error: `Reactor could not check the resolve run of ${label}: ${e instanceof Error ? e.message : String(e)}` }; }
  };
  /**
   * Starts the work through the first backend that launches, and waits for its end. A real run and the AI test both take this one path.
   * @req FR:reactor/sweep-driver/verify.same
   */
  const go = async (w: Work, prompt: string, ctx: RunContext, folder: () => Promise<Worktree>, maxTurns?: number, only?: { allow: string[]; deny: string[] }): Promise<TestOutcome & { warning?: string; refusals?: import('./runner').Refusal[] }> => {
    let wt: Worktree | undefined;
    let handle: RunHandle | undefined;
    // The driver talks to whichever handle runs now: a resume that failed starts a second one. @req FR:reactor/sweep-driver/live.send
    let ended = false;
    const channel: LiveRun = {
      open: () => !ended && !!handle?.send && (handle.open?.() ?? true),
      send: (t) => !ended && !!handle?.send && handle.send(t),
      interrupt: () => !ended && !!handle?.interrupt?.(),
      session: () => handle?.session?.(),
    };
    let shared = false;
    const share = (h: RunHandle) => { if (h.send && !shared) { shared = true; ctx.live?.(channel); } };
    let resume = w.resume && !maxTurns ? w.resume : undefined;
    let checked = false;
    let prepped = false;
    let warning: string | undefined;
    let refusals: import('./runner').Refusal[] | undefined;
    const said = (backend: string, s: Pick<LaunchSpec, 'resume' | 'maxTurns'>, h?: RunHandle) => launchLine(backend, s, prompt, h?.ranWith, h?.ranArgs);
    try {
      const base = only ?? lists();
      const own = w !== VERIFY_WORK && w !== DOCTOR_WORK;
      // Every run of a PR may use any command in its own folder; the deny list and the guard hook, the one shell policy, refuse the hard cases. @req FR:reactor/sweep-driver/run.allow.default
      const tools = !own || only ? [] : [...WORKTREE_TOOLS, ...(w.resolve ? RESOLVE_TOOLS : [])];
      const wide = [...new Set([...base.allow, ...tools, ...(!own || only ? [] : runtime?.().allow ?? [])])].filter((a) => !base.deny.includes(a));
      const deny = base.deny;
      let last = 'Reactor could not start the run. Check Claude Code in Settings, then try again.';
      for (const r of runners) {
        if (ctx.signal.aborted) return { status: 'cancelled' };
        if (!r.canLaunch(w)) continue;
        let spec: LaunchSpec;
        try {
          ctx.phase?.('prepare');
          // A checkout that fails ends the run with its cause. @req FR:reactor/sweep-driver/run.worktree.checkout
          if (!r.ownFolder) { try { wt ??= await folder(); } catch (e) { const error = e instanceof Error ? e.message : String(e); log('driver.checkout-failed', { key: w.key, error }); return { status: 'failed', error, retryable: true }; } }
          ctx.phase?.('prep');
          // The rebase comes before the sweep, so comment line numbers are current. @req FR:reactor/sweep-driver/prep.order
          if (wt?.dir && !r.ownFolder && !prepped) { prepped = true; const stop = await prep(w, wt.dir, ctx.signal); if (stop?.error) return { status: 'failed', error: stop.error, retryable: false, noRetry: true, ...(stop.conflicts ? { conflicts: stop.conflicts } : {}) }; if (stop?.oldPin) prompt = `${prompt}\n${oldPinLine(stop.oldPin)}`; }
          // A session that is not in the project folder of this working folder cannot resume: a new one starts at once, and that is normal. @req FR:reactor/sweep-driver/context.resume.check
          if (resume && !checked) {
            checked = true;
            if (!sessionKnown(resume, wt?.dir ?? '')) { log('driver.resume-missing', { key: w.key, message: 'Saved session not found, starting a new one' }); resume = undefined; }
          }
          // The prompt is skipped only in a run on a PR the owner wrote in the repo itself; any other PR keeps the allow list, so its own text cannot widen what a run does. @req FR:reactor/sweep-driver/run.bypass.owner
          const who = !exec || !w.key.includes('#') || !wt?.dir ? 'owned' : await ownership(w, wt.dir, ctx.signal);
          if (own && who === 'unknown') return unchecked(w);
          const ownPr = who === 'owned';
          // @req FR:reactor/sweep-driver/switch.untrusted @req FR:reactor/sweep-driver/switch.untrusted.install
          const untrusted = own && !ownPr;
          // Only a PR of the owner gets the wide list. @req FR:reactor/sweep-driver/switch.untrusted.tools
          const allow = untrusted ? UNTRUSTED_TOOLS.filter((t) => !deny.includes(t)) : wide;
          // A folder with no Catalyst of ours starts no session. @req FR:reactor/sweep-driver/status.deps.version
          if (wt?.dir && exec && w.repoClass === 'catalyst' && !w.fixCatalyst && !untrusted) {
            ctx.phase?.('install');
            const ready = await ensure(wt.dir, repoOfKey(w.key), (c, a, o) => exec(c, a, { ...o, signal: ctx.signal }), runEnv(env), ctx.signal, undefined, () => isOwned(w, wt!.dir, ctx.signal));
            if (ctx.signal.aborted) return { status: 'cancelled' };
            // A repo with no installed Catalyst runs its session all the same: Reactor has its own. @req FR:reactor/sweep-driver/status.deps.own
            const shipped = bundled();
            // @req FR:reactor/decisions/card.retired.own
            const covered = !ready.ok && !!ready.catalyst && !!shipped && 'bin' in shipped;
            if (!ready.ok && ready.catalyst === 'missing' && !covered) return { status: 'failed', error: `${ready.error} ${shipped && 'error' in shipped ? shipped.error : NO_OWN}`, retryable: false };
            if (!ready.ok && !covered && ready.catalyst) return { status: 'failed', error: ready.error, retryable: false, noCatalyst: { kind: ready.catalyst, ...(ready.details ? { details: ready.details } : {}) } };
            if (!ready.ok && !covered) return { status: 'failed', error: ready.error, retryable: false, ...(ready.output ? { output: redact(ready.output) } : {}) };
            if (ready.ok && ready.note) log('deps.version-note', { key: w.key, note: ready.note });
          }
          const hook = settings();
          const pick = r.name === 'cli' ? agent(w) : {};
          const rules = untrusted && wt?.dir ? await baseInstructions(w, wt.dir, ctx.signal) : undefined;
          const guide = untrusted ? reviewGuide() : undefined;
          // @req FR:reactor/sweep-driver/switch.untrusted.tools.guide
          const told = [pick.instructions, rules, guide ? `To review, read ${guide} and follow it. Skip each step that runs a script, and do not use the review skill: It runs a script.` : undefined].filter(Boolean).join('\n\n');
          spec = { ...pick, ...(told ? { instructions: told } : {}), prompt, cwd: wt?.dir ?? '', ...(ctx.session ? { onSession: ctx.session } : {}), ...(runs && ctx.runId && r.name === 'cli' ? { outFile: join(runs, `${ctx.runId}.jsonl`) } : {}), allow, deny, env: { ...(untrusted ? noHooks(runEnv(env, { untrusted })) : runEnv(env)), ...(defaultBranch(w) ? { REACTOR_DEFAULT_BRANCH: defaultBranch(w)! } : {}), ...(owner?.() ? { REACTOR_OWNER: owner()! } : {}), ...(ownPr && w.key.includes('#') ? { REACTOR_OWN_PR: '1' } : {}), ...(untrusted ? { REACTOR_UNTRUSTED_PR: '1' } : {}) }, ...(untrusted ? { untrusted: true } : {}), work: w, ...(hook ? { settings: hook } : {}), ...(own && !only && !r.ownFolder && wt?.dir && ownPr ? { bypass: true } : {}), ...(maxTurns ? { maxTurns } : {}), ...(resume ? { resume } : {}) };
          ctx.phase?.('run');
          handle = await r.launch(spec);
        } catch (e) {
          // Only a launch that failed moves to the next backend. @req FR:reactor/sweep-driver/run.backend.fallback
          last = e instanceof Error ? e.message : String(e);
          log('driver.launch-failed', { key: w.key, backend: r.name, error: last });
          continue;
        }
        const kept = (h: RunHandle) => (spec.outFile && h.pid !== undefined && h.release ? { outFile: spec.outFile, cwd: spec.cwd, ...(procStart(h.pid) !== undefined ? { procStart: procStart(h.pid)! } : {}) } : {});
        if (spec.model || spec.effort) log('driver.agent', { key: w.key, ...(ctx.runId ? { run: ctx.runId } : {}), ...(spec.model ? { model: spec.model } : {}), ...(spec.effort ? { effort: spec.effort } : {}) });
        ctx.spawned({ backend: r.name, ...(handle.pid !== undefined ? { pid: handle.pid } : {}), ...(spec.cwd ? { cwd: spec.cwd } : {}), ...kept(handle), ...(spec.model ? { model: spec.model } : {}), ...(spec.effort ? { effort: spec.effort } : {}), ...said(r.name, spec, handle) });
        share(handle);
        const h = handle;
        // A quit lets a run go that can outlive this process; every other stop ends it. @req FR:reactor/sweep-driver/run.survive
        const stop = () => (ctx.signal.reason === 'shutdown' && h.release ? h.release() : h.cancel());
        if (ctx.signal.aborted) stop(); else ctx.signal.addEventListener('abort', stop, { once: true });
        let res: RunResult = await h.done;
        ctx.signal.removeEventListener('abort', stop);
        // A lost session starts again as a new session, with the context in the prompt. @req FR:reactor/sweep-driver/context.resume.fallback
        if (res.resumeFailed && spec.resume && !ctx.signal.aborted) {
          // The file was there at launch, so this is a warning, not a failure. @req FR:reactor/sweep-driver/context.resume.lost
          log('driver.resume-failed', { key: w.key, backend: r.name, message: 'Saved session not found, starting a new one' });
          warning = `The saved session of ${prLabel(w.key, names?.())} was not found. A new session started.`;
          const { resume: _lost, ...fresh } = spec;
          const h2 = await r.launch(fresh);
          handle = h2;
          ctx.spawned({ backend: r.name, ...(h2.pid !== undefined ? { pid: h2.pid } : {}), ...said(r.name, fresh, h2) });
          share(h2);
          const stop2 = () => h2.cancel();
          if (ctx.signal.aborted) stop2(); else ctx.signal.addEventListener('abort', stop2, { once: true });
          res = await h2.done;
          ctx.signal.removeEventListener('abort', stop2);
        }
        refusals = res.refused;
        const warned = warning ? { warning } : {};
        if (res.detached) return { status: 'cancelled', backend: r.name, detached: true };
        if (res.cancelled || ctx.signal.aborted) return { status: 'cancelled', backend: r.name, ...warned };
        const exit = res.exitCode !== undefined ? { exitCode: res.exitCode } : {};
        if (!res.ok) return { status: 'failed', backend: r.name, ...exit, ...warned, ...(res.error ? { error: res.error } : {}), ...(res.retryable !== undefined ? { retryable: res.retryable } : {}), ...(res.refused?.length ? { refused: res.refused } : {}) };
        return { status: 'done', backend: r.name, ...exit, ...warned, ...(refusals?.length ? { refusals } : {}), ...(res.text ? { text: res.text } : {}), ...(res.report ? { report: res.report } : {}), ...(res.sessionId ? { sessionId: res.sessionId } : {}) };
      }
      return { status: 'failed', error: last, retryable: false };
    } finally {
      ended = true;
      await wt?.cleanup().catch(() => undefined);
    }
  };
  /** By repo, until when no merge is tried. */
  const noMerge = new Map<string, number>();
  return {
    name: 'ui',
    canRun: () => true,
    merge: (w) => attemptMerge(w, w.read),
    async run(w, ctx) {
      const began = Date.now();
      if (w.kind === 'update-status') return status(w, ctx);
      if (w.resolve) w = { ...w, resolvePush: canPush(w) };
      let folder = '';
      const { status: st0, error: err0, retryable: retry0, exitCode, report, sessionId, warning, noCatalyst, output, detached, noRetry: noRetry0, conflicts: conf0, refused: refused0, refusals } = await go(w, buildPrompt(w), ctx, async () => { const t = await worktrees.prepare(w, folderId(w)); folder = t.dir; return t; });
      let st = st0, error = err0, retryable = retry0, noRetry = noRetry0, conflicts = conf0, kept = false;
      // A resolve run is done only when a fresh rebase of the branch is clean and the result is pushed, or kept in the folder when no push is allowed. @req FR:reactor/sweep-driver/prep.resolve.verify
      if (w.resolve && st === 'done' && exec && folder) {
        const verdict = await verifyResolve(w, folder, ctx.signal);
        if (!verdict.ok) { st = 'failed'; error = verdict.error; retryable = false; noRetry = true; } else kept = !verdict.pushed;
      }
      // A report that asks the owner to allow a step is a fault of Reactor: no question, no retry, and the doctor looks at it. @req FR:reactor/sweep-driver/run.refused.complaint
      let refusedC = refused0;
      // @req FR:reactor/sweep-driver/run.blocker
      const typed = st === 'done' && w.kind !== 'update-status' ? parseBlocker(report, BLOCKER_MARKER) : undefined;
      // @req FR:reactor/sweep-driver/run.wait
      const waits = typed?.type === 'waiting' ? typed.steps : undefined;
      const blocker = waits ? undefined : typed;
      if (blocker) { st = 'failed'; retryable = false; noRetry = true; error = `The run could not finish${blocker.steps.length ? `: ${blocker.steps[0]!.replace(/\.$/, '')}.` : '.'}`; }
      // The words of a report alone fail nothing: a step must have been refused. @req FR:reactor/sweep-driver/run.refused.complaint
      if (st === 'done' && report && refusals?.length && PERMISSION_COMPLAINT.test(report)) { st = 'failed'; retryable = false; noRetry = true; error = 'A step needs permission Reactor does not give. Open the log.'; refusedC = refusals; }
      const merged = st === 'done' && !waits ? await finish(w, began) : undefined;
      const noMergeWhy = merged?.missing;
      return { status: st, ...(noMergeWhy ? { noMerge: noMergeWhy } : {}), ...(merged?.waits ? { mergeWaits: merged.waits } : {}), ...(error ? { error } : {}), ...(retryable !== undefined ? { retryable } : {}), ...(exitCode !== undefined ? { exitCode } : {}), ...(report ? { report } : {}), ...(sessionId ? { sessionId } : {}), ...(warning ? { warning } : {}), ...(noCatalyst ? { noCatalyst } : {}), ...(refusedC ? { refused: refusedC } : {}), ...(blocker ? { blocker } : {}), ...(waits ? { waits } : {}), ...(conflicts ? { conflicts } : {}), ...(noRetry ? { noRetry } : {}), ...(output ? { output } : {}), ...(detached ? { detached: true } : {}), ...(kept ? { kept: true } : {}) };
    },
    /** @req FR:reactor/sweep-driver/verify.same */
    verify: (signal) => go(VERIFY_WORK, VERIFY_PROMPT, { signal, spawned: () => undefined }, scratch, 1),
    // The doctor reads the logs and the config, and changes nothing: no shell, no edit, no web. @req FR:reactor/sweep-driver/doctor.ai
    doctor: (prompt, dir, signal) => go(DOCTOR_WORK, prompt, { signal, spawned: () => undefined }, async () => ({ dir, cleanup: async () => undefined }) as Worktree, undefined, { allow: ['Read', 'Grep', 'Glob'], deny: ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task'] }),
  };

  /**
   * Updates a stale status: `catalyst pr {n}` in a worktree of the PR, after the install of the repo, with no agent and no merge step of its own.
   * @req FR:reactor/sweep-driver/status.run
   * @req FR:reactor/sweep-driver/status.merge
   * @req FR:reactor/sweep-driver/status.deps
   * @req FR:reactor/sweep-driver/cause
   */
  async function status(w: Work, ctx: RunContext): Promise<Outcome> {
    if (!exec) return { status: 'failed', error: 'This version of Reactor cannot run commands.', retryable: false };
    const n = w.key.slice(w.key.indexOf('#') + 1);
    ctx.phase?.('prepare');
    let wt: Worktree;
    try { wt = await worktrees.prepare(w, folderId(w)); } catch (e) { const error = e instanceof Error ? e.message : String(e); log('driver.checkout-failed', { key: w.key, error }); return { status: 'failed', error, retryable: false }; }
    try {
      ctx.spawned({ backend: 'command', ranWith: RAN_WITH.command! });
      ctx.phase?.('prep');
      // A status update only reads the state: it never rebases, so a conflict is no failure of it. @req FR:reactor/sweep-driver/status.run
      // A branch that pins a Catalyst with no `pr` command gets no status update; this is no failure. @req FR:reactor/sweep-driver/prep.oldpin
      const who = await ownership(w, wt.dir, ctx.signal);
      if (who === 'unknown') return unchecked(w);
      const trusted = who === 'owned';
      const stop = trusted ? await prep(w, wt.dir, ctx.signal, true) : undefined;
      // A repo whose copy cannot run `pr` gets the one of Reactor, with the config of the repo: no repo change. @req FR:reactor/sweep-driver/status.deps.own
      const shipped = bundled();
      const own = shipped && 'bin' in shipped ? shipped.bin : undefined;
      if (stop?.oldPin && !own) return { status: 'done', skipped: `The branch pins Catalyst ${stop.oldPin}, which has no pr command (0.4 or later has it).` };
      // A repo that declares none needs no install.
      // An untrusted PR gets no install, and its own copy never runs. @req FR:reactor/sweep-driver/switch.untrusted.install
      if (!trusted) {
        if (!own) return { status: 'failed', error: `${NOT_YOURS} ${shipped && 'error' in shipped ? shipped.error : NO_OWN}`, retryable: false };
        // The PR head holds its own playbooks and config, so the command runs in the default branch. @req FR:reactor/sweep-driver/switch.untrusted.base
        const base = await baseTree(w);
        if ('error' in base) return { status: 'failed', error: base.error, retryable: true };
        await wt.cleanup().catch(() => undefined);
        wt = base;
      }
      let run: ((args: string[]) => [string, string[]]) | undefined = own && (!trusted || stop?.oldPin || (!declares(wt.dir) && !ownCatalyst(wt.dir))) ? shippedCmd(own) : undefined;
      if (!run) {
        ctx.phase?.('install');
        const ready = await ensure(wt.dir, w.key.slice(0, w.key.indexOf('#')), (c, a, o) => exec(c, a, { ...o, signal: ctx.signal }), runEnv(env), ctx.signal, 'pr', () => isOwned(w, wt.dir, ctx.signal));
        if (ctx.signal.aborted) return { status: 'cancelled' };
        if (ready.ok) {
          if (ready.note) log('deps.version-note', { key: w.key, note: ready.note });
          // The copy of the repo, with no download. @req FR:reactor/sweep-driver/status.deps
          run = ready.cmd;
        } else if (own) run = shippedCmd(own);
        else {
          const output = redact(ready.output);
          log('status.failed', { key: w.key, step: 'install', output });
          return { status: 'failed', error: ready.catalyst ? `${ready.error} ${shipped && 'error' in shipped ? shipped.error : NO_OWN}` : ready.error, retryable: false, ...(output ? { output } : {}) };
        }
      }
      let [cmd, args] = run(['pr', n]);
      // @req FR:reactor/sweep-driver/registry.record.command
      ctx.spawned({ backend: 'command', command: `catalyst pr ${n}`, ranWith: redact([cmd, ...args].join(' '))!, ranArgs: [cmd, ...args].map((a) => redact(a) ?? a) });
      ctx.phase?.('run');
      let r = await exec(cmd, args, { cwd: wt.dir, env: runEnv(env), signal: ctx.signal });
      // A copy that overflows on a large PR cannot run `pr` either. @req FR:reactor/sweep-driver/status.enobufs
      if (!ctx.signal.aborted && own && args[0] !== own && COPY_TOO_OLD.test(r.out)) {
        [cmd, args] = shippedCmd(own)(['pr', n]);
        ctx.spawned({ backend: 'command', command: `catalyst pr ${n}`, ranWith: redact([cmd, ...args].join(' '))!, ranArgs: [cmd, ...args].map((a) => redact(a) ?? a) });
        r = await exec(cmd, args, { cwd: wt.dir, env: runEnv(env), signal: ctx.signal });
      }
      if (ctx.signal.aborted) return { status: 'cancelled' };
      const tail = r.out.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300);
      if (r.code === 0) return { status: 'done', exitCode: 0, ...(tail ? { report: tail } : {}) };
      // The whole output goes to the log; the notice says the first line that names the error. @req FR:reactor/sweep-driver/status.history.plain
      const output = redact(r.out);
      log('status.failed', { key: w.key, code: r.code, crashed: crashed(r.out), argv: redact([cmd, ...args].join(' ')), output });
      // A large PR overflows the gh output buffer of Catalyst 0.4.1 and older (ENOBUFS); 0.4.2 reads up to 64 MB. @req FR:reactor/sweep-driver/status.enobufs
      if (ENOBUFS.test(r.out)) return { status: 'failed', exitCode: r.code, error: `Catalyst ${NEED_BUFFER} or later is needed to read ${w.key}. ${shipped && 'error' in shipped ? shipped.error : NO_OWN}`, retryable: false, ...(output ? { output } : {}) };
      // The cause only when the output shows it; the raw lines stay in the details. @req FR:reactor/sweep-driver/cause
      return { status: 'failed', exitCode: r.code, error: causeOf(r.out, w.key.slice(0, w.key.indexOf('#'))) ?? `catalyst pr ${n} did not finish.`, retryable: false, ...(output ? { output } : {}) };
    } finally { await wt.cleanup().catch(() => undefined); }
  }

  async function baseTree(w: Work): Promise<Worktree | { error: string }> {
    if (!worktrees.base) return { error: `${NOT_YOURS} ${NO_OWN}` };
    try { return await worktrees.base(w, folderId(w)); } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  }

  /** A sweep of an Autopilot PR may end in the one guarded merge step. @req FR:reactor/sweep-driver/merge */
  async function finish(w: Work, since: number): Promise<{ missing?: string; waits?: string } | undefined> {
    if (w.kind !== 'sweep') return;
    const r = await attemptMerge(w, since);
    return r && { ...(r.missing ? { missing: r.missing } : {}), ...(!r.merged && !r.off && !r.missing && r.reason ? { waits: r.reason } : {}) };
  }

  /** The one guarded merge step of a PR. @req FR:reactor/sweep-driver/merge.ready */
  async function attemptMerge(w: Work, since?: number): Promise<(MergeResult & { missing?: string }) | undefined> {
    const repo = w.key.slice(0, w.key.indexOf('#'));
    // A repo with no Catalyst of its own gets no merge try for a while. @req FR:reactor/sweep-driver/merge.bundled.none
    if ((noMerge.get(repo.toLowerCase()) ?? 0) > Date.now()) return;
    let missing: string | undefined;
    const m = merge?.();
    if (!m) return;
    // The step runs `catalyst` in a worktree of the PR after the install of the repo. @req FR:reactor/sweep-driver/status.deps
    const inRepo = exec ? async () => {
      let wt: Worktree;
      try { wt = await worktrees.prepare(w, folderId(w)); } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
      const direct = (cmd: string, args: string[], e: NodeJS.ProcessEnv) => exec(cmd, args, { cwd: wt.dir, env: e, signal: new AbortController().signal });
      // A repo with no Catalyst of its own gets the one of Reactor, in this worktree, with no install. @req FR:reactor/sweep-driver/merge.bundled @req FR:reactor/sweep-driver/merge.bundled.clean
      const shipped = bundled();
      // A copy that overflows on a large PR is run again as the one of Reactor. @req FR:reactor/sweep-driver/status.enobufs
      const run: typeof direct = async (cmd, args, e) => {
        const r = await direct(cmd, args, e);
        const at = args.indexOf('pr');
        return shipped && 'bin' in shipped && at >= 0 && args[0] !== shipped.bin && COPY_TOO_OLD.test(r.out) ? direct('node', [shipped.bin, ...args.slice(at)], e) : r;
      };
      const withShipped = async () => {
        if (!shipped) return undefined;
        if ('error' in shipped) { await wt.cleanup().catch(() => undefined); return { error: shipped.error }; }
        return { run, cmd: shippedCmd(shipped.bin), cleanup: () => wt.cleanup() };
      };
      // @req FR:reactor/sweep-driver/switch.untrusted.install
      // @req FR:reactor/sweep-driver/switch.untrusted.base
      const who = await ownership(w, wt.dir, new AbortController().signal);
      if (who === 'unknown') { await wt.cleanup().catch(() => undefined); return { error: unchecked(w).error }; }
      if (who === 'other') {
        const base = shipped && 'bin' in shipped ? await baseTree(w) : { error: shipped && 'error' in shipped ? shipped.error : `${NOT_YOURS} ${NO_OWN}` };
        await wt.cleanup().catch(() => undefined);
        if ('error' in base) return { error: base.error };
        wt = base;
        return (await withShipped())!;
      }
      if (shipped && !declares(wt.dir) && !ownCatalyst(wt.dir)) return (await withShipped())!;
      const ready = await ensure(wt.dir, w.key.slice(0, w.key.indexOf('#')), (c, a, o) => exec(c, a, { ...o, signal: new AbortController().signal }), runEnv(env), undefined, 'pr', () => isOwned(w, wt.dir, new AbortController().signal));
      if (!ready.ok) { const other = await withShipped(); if (other) return other; }
      if (!ready.ok) { await wt.cleanup().catch(() => undefined); if (/is not installed in/.test(ready.error)) missing = ready.error; return { error: ready.error }; }
      return { run, cmd: ready.cmd, cleanup: () => wt.cleanup() };
    } : undefined;
    let result: MergeResult;
    try { result = await mergeStep({ key: w.key, request: w.id, ...(since ? { since } : {}) }, { ...m, env, ...(inRepo ? { inRepo } : {}) }); } catch (e) { log('merge.failed', { key: w.key, request: w.id, error: e instanceof Error ? e.message : String(e) }); result = { merged: false, reason: 'The merge step did not finish.' }; }
    if (!missing) return result;
    noMerge.set(repo.toLowerCase(), Date.now() + NO_MERGE_MS);
    return { ...result, missing };
  }
}
