/**
 * What a run may and may not do: the tool lists, the prompt, the clean environment, and the one guarded merge step.
 */
import { DEFAULT_POLICY, isAgentText } from '@xerilium/catalyst-queue/policy';
import { stepsTask } from './steps';
import { REACTOR_TRAILER } from '../trailer';
import type { Work } from './executor';
import { causeOf, redact } from './errors';

/** What a `gh api` call may not name: a merge, a ready mark, or a label change. */
const API_DENY = ['/merge', 'mergePullRequest', 'enablePullRequestAutoMerge', 'markPullRequestReadyForReview', 'ready_for_review', 'addLabelsToLabelable', 'removeLabelsFromLabelable'];

/**
 * The steps a run never takes. The owner's own deny list adds to these.
 * The guard hook is the exact check. These are patterns of the tool list, a hint to the agent:
 * a `--force *` pattern needs a space after the flag, so it does not match `--force-with-lease`, which a rebase needs.
 * @req FR:reactor/sweep-driver/switch.never.tools
 */
export const DEFAULT_DENY: string[] = [
  'Bash(gh pr merge:*)',
  // Any push to main or master, in each form and with any flag, the lease forms too.
  'Bash(git push origin main:*)', 'Bash(git push origin master:*)', 'Bash(git push origin HEAD:main:*)', 'Bash(git push origin HEAD:master:*)',
  'Bash(git push * main)', 'Bash(git push * master)', 'Bash(git push * HEAD:main)', 'Bash(git push * HEAD:master)', 'Bash(git push * main *)', 'Bash(git push * master *)',
  // A plain force push. `git push --force-with-lease` to the branch of the PR is allowed.
  'Bash(git push --force)', 'Bash(git push --force *)', 'Bash(git push -f)', 'Bash(git push -f *)', 'Bash(git push * --force)', 'Bash(git push * --force *)', 'Bash(git push * -f)', 'Bash(git push * -f *)',
  // The agent never marks a PR Ready; Reactor does, when the owner asks.
  'Bash(gh pr ready:*)',
  // Steps only the owner takes. A pipe to a shell has no pattern; the hook refuses it. @req FR:reactor/sweep-driver/switch.never.owner-only
  'Bash(gh repo delete:*)', 'Bash(gh repo edit --visibility*)', 'Bash(gh repo edit * --visibility*)', 'Bash(gh secret:*)', 'Bash(gh release create:*)', 'Bash(gh release delete:*)', 'Bash(gh release edit:*)', 'Bash(gh release upload:*)', 'Bash(gh gist:*)',
  'Bash(npm publish:*)', 'Bash(pnpm publish:*)', 'Bash(yarn publish:*)', 'Bash(bun publish:*)',
  // A PR or issue edit may change text, but a label change goes through Reactor.
  'Bash(gh pr edit --add-label*)', 'Bash(gh pr edit * --add-label*)', 'Bash(gh pr edit --remove-label*)', 'Bash(gh pr edit * --remove-label*)',
  'Bash(gh issue edit --add-label*)', 'Bash(gh issue edit * --add-label*)', 'Bash(gh issue edit --remove-label*)', 'Bash(gh issue edit * --remove-label*)',
  'Bash(gh label create:*)', 'Bash(gh label edit:*)', 'Bash(gh label delete:*)', 'Bash(gh label clone:*)',
  // `gh api` is allowed. These text patterns are a guard against mistakes, not a guarantee. @req FR:reactor/sweep-driver/switch.never.tools
  ...API_DENY.map((t) => `Bash(gh api *${t}*)`),
  // The merge playbook merges with no Autopilot check; the only merge is `npx catalyst pr`. @req FR:reactor/sweep-driver/merge
  'Bash(npx catalyst run merge-pull-request:*)', 'Bash(catalyst run merge-pull-request:*)', 'Bash(npx @xerilium/catalyst run merge-pull-request:*)',
];

/**
 * Every git command and the common read tools. The deny list holds the git and gh steps that are not safe.
 * @req FR:reactor/sweep-driver/merge.allow
 */
export const DEFAULT_ALLOW: string[] = [
  'Read', 'Glob', 'Grep', 'Edit', 'Write',
  'Bash(git:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(find:*)', 'Bash(head:*)', 'Bash(tail:*)', 'Bash(wc:*)', 'Bash(diff:*)',
  'Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh pr checks:*)', 'Bash(gh pr checkout:*)', 'Bash(gh pr comment:*)', 'Bash(gh pr list:*)', 'Bash(gh pr edit:*)', 'Bash(gh pr close:*)', 'Bash(gh issue edit:*)', 'Bash(gh label list:*)', 'Bash(gh api:*)', 'Bash(gh repo clone:*)',
  'Bash(npx catalyst pr:*)',
  'Bash(npx catalyst:*)', 'Bash(npm test:*)', 'Bash(npm run:*)', 'Bash(pnpm:*)',
];

/** A comma list, trimmed, or undefined when the value is missing. */
export const parseList = (v: string | undefined): string[] | undefined => (v === undefined ? undefined : v.split(',').map((s) => s.trim()).filter(Boolean));

/**
 * The lists of a run. An owner deny list adds to the default one, and an allow entry never frees a denied step.
 * @req FR:reactor/sweep-driver/merge.allow
 * @req FR:reactor/sweep-driver/switch.never.tools
 */
export function readLists(values: Record<string, string>): { allow: string[]; deny: string[] } {
  const deny = [...new Set([...(parseList(values['queue.agent.deny']) ?? []), ...DEFAULT_DENY])];
  const allow = (parseList(values['queue.agent.allow']) ?? DEFAULT_ALLOW).filter((a) => !deny.includes(a));
  return { allow, deny };
}

const STRIP = new Set(['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GITHUB_PAT', 'NODE_AUTH_TOKEN', 'NPM_TOKEN']);
/** A name that holds a secret of a cloud or a service. */
const SECRET = /^(?:AWS|AZURE|ARM|GOOGLE|GCLOUD|GCP|CLOUDSDK|VAULT|CLOUDFLARE|DIGITALOCEAN|HEROKU|VERCEL|NETLIFY|FLY)_|KUBECONFIG|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CONNECTION_?STRING|DATABASE_URL|_DSN$|_PAT$/;
/** The names each cloud needs when it serves the model to Claude Code. */
const MODEL_CLOUDS: [string, RegExp][] = [['CLAUDE_CODE_USE_BEDROCK', /^AWS_/], ['CLAUDE_CODE_USE_VERTEX', /^(?:GOOGLE|GCLOUD|CLOUDSDK)_/], ['CLAUDE_CODE_USE_FOUNDRY', /^AZURE_/]];
/** True when a run on a PR of another must not get the variable; the sign-in of the agent stays. */
const cloudSecret = (name: string, env: NodeJS.ProcessEnv): boolean => SECRET.test(name) && !/^(?:ANTHROPIC|CLAUDE)_/.test(name) && !MODEL_CLOUDS.some(([on, own]) => !!env[on] && own.test(name));

// @req FR:reactor/sweep-driver/run.trailer
export const WORKERS_NOTE = 'Other agents share this machine. Run tests with at most 2 workers, for example `jest --maxWorkers=2`. Never start test runs in parallel.';

/**
 * The environment of a run: no token of GitHub or of the registry, and on a PR of another no cloud or service secret.
 * @req NFR:reactor/sweep-driver/safe
 * @req NFR:reactor/sweep-driver/safe.cloud
 */
export function runEnv(env: NodeJS.ProcessEnv, o: { untrusted?: boolean } = {}): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!STRIP.has(k.toUpperCase()) && !(o.untrusted && cloudSecret(k.toUpperCase(), env)) && v !== undefined) out[k] = v;
  // Every run Reactor starts names Reactor as its driver, so the context comment of pr-update carries `[Reactor]`. @req FR:reactor/sweep-driver/context.comment.driver
  // @req FR:reactor/sweep-driver/run.workers
  for (const k of ['VITEST_MAX_WORKERS', 'VITEST_MAX_FORKS', 'VITEST_MAX_THREADS']) out[k] ??= '2';
  out.CATALYST_DRIVER = 'reactor';
  out.CATALYST_DRIVER_TRAILER = REACTOR_TRAILER;
  // A PR of another may carry a bare repo with its own config, so git uses one only when named. @req FR:reactor/sweep-driver/switch.untrusted
  if (o.untrusted) {
    const n = Number(out.GIT_CONFIG_COUNT) || 0;
    Object.assign(out, { GIT_CONFIG_COUNT: String(n + 1), [`GIT_CONFIG_KEY_${n}`]: "safe.bareRepository", [`GIT_CONFIG_VALUE_${n}`]: "explicit" });
  }
  return out;
}

/**
 * The prompt of a run: the command and the owner's comment, nothing else. Catalyst owns the rules of a run.
 * A review run adds the one line that names the verdict word, since only Reactor reads it.
 * @req FR:reactor/sweep-driver/run.prompt.minimal
 * @req FR:reactor/sweep-driver/switch.never.prompt
 * @req FR:reactor/sweep-driver/wip.prompt
 * @req FR:reactor/sweep-driver/run.prompt.noask
 */
import { verdictInstruction } from '../verdicts';
import { loopInstruction } from './loop';
import { QUESTION_FORMAT } from '@xerilium/catalyst-queue/question';
export function buildPrompt(w: Work): string {
  return [
    taskOf(w),
    ...(w.comment ? ['', `The owner left this comment on ${w.key}. Treat it as context for your work:`, w.comment] : []),
    ...(w.kind === 'review' && !w.steps ? ['', verdictInstruction()] : []),
    ...(w.answer && !w.resolve ? ['', `The owner answered your earlier question: "${w.answer}". Apply that answer${w.kind === 'loop' ? ' and go on with the loop' : ''}.`] : []),
    ...(w.kind === 'loop' ? ['', loopInstruction()] : []),
  ].join('\n');
}

/**
 * The task line of the prompt: the command of the repo, or the default ask for the kind.
 * @req FR:reactor/sweep-driver/registry.record.command
 */
/** The task of the run that replaces a `catalyst` command that is not the Catalyst package. @req FR:reactor/decisions/card.retired.own */
export const REPLACE_CATALYST_TASK = '[Reactor] The `catalyst` command in this repo is not the Catalyst package (@xerilium/catalyst). Replace it: Remove whatever provides that command, add @xerilium/catalyst as a dev dependency at the root of the workspace with the tooling the repo already uses, install, and check that `catalyst --version` prints the version of @xerilium/catalyst. Commit the change to this PR branch. Change nothing else.';

/** What the agent is told when the branch pins a Catalyst with no `pr` command. @req FR:reactor/sweep-driver/prep.oldpin */
export const oldPinLine = (pin: string): string => `Do not run the \`catalyst pr\` step: this branch pins Catalyst ${pin}, and \`catalyst pr\` needs 0.4 or later. Do the rest of the work without it.`;
/** The task of the run that updates a PR whose pinned version the registry does not have. @req FR:reactor/decisions/card.retired.work */
export const stalePinTask = (name: string, version: string): string => `[Reactor] This PR pins ${name} ${version}, which the registry does not have, so the install of the dependencies fails. Do not run that install first. Merge the default branch into this branch. For ${name}, take the version that the default branch pins. Update the lock file with no other change, commit, and push to the branch of this PR.`;
/** The task of the run that moves a PR branch to the Catalyst release that has the commands Reactor runs. @req FR:reactor/decisions/card.retired */
export const UPGRADE_CATALYST_TASK = '[Reactor] The Catalyst in this repo is too old for the commands Reactor runs. Upgrade @xerilium/catalyst in this working folder to the latest release (change the dependency, update the lock file, and run the repo\'s own install), run the repo\'s own build and tests, and commit the change on the PR branch.';
/** The task of the run that fixes an install that fails on a PR; it starts with no install. @req FR:reactor/sweep-driver/park.install */
export const brokenInstallTask = (cause: string): string => `[Reactor] The dependencies of this PR do not install: ${cause} Do not count on an install. Find the change of this PR that causes it, such as a pin of a version the registry does not have or a stale lock file, fix it, install and test, then commit and push to the branch of this PR. If the PR does not cause it, change nothing and say so.`;
/** The task of the run that fixes a Catalyst build that fails. @req FR:reactor/decisions/card.retired */
export const buildFixTask = (cause: string): string => `[Reactor] The build of Catalyst in this repo fails: ${cause} Find the cause, fix it in this working folder, and run the build again until it passes.`;
/** The task of the run that posts the real result of a comment that holds only a file name. @req FR:reactor/decisions/card.retired */
export const STRAY_TASK = '[Reactor] A cloud session left a comment on this PR that holds only a file path and no result, such as @/tmp/report.md. Read the PR and redo that work, then post the result as text in a new comment. Do not edit the old comment.';

/**
 * The task of the run that puts a held question in the form of a card.
 * @req FR:reactor/decisions/card.restate
 * @req FR:reactor/decisions/card.fresh
 */
export const restateTask = (text: string): string => [
  '[Reactor] Reactor holds a question for the owner of this PR back, because the owner cannot answer it in one click. Change no file, and do not commit, push, or comment.',
  'Read the PR, its latest comments, and its commits.',
  'If a later comment or commit already answered the question, or you can settle it without the owner, say that in one line and ask nothing. Blame no one.',
  QUESTION_FORMAT,
  'The question as it was:',
  text,
].join('\n');

/**
 * The task of the run that resolves the conflicts of a rebase onto the default branch.
 * @req FR:reactor/sweep-driver/prep.resolve
 */
export function resolveTask(files: string[], _push: boolean, answer?: string): string {
  return [
    `[Reactor] The branch of this PR does not rebase cleanly onto the default branch: ${files.length ? `conflicts in ${files.join(', ')}` : 'the rebase failed'}.`,
    'Run `git fetch origin`, then `git rebase origin/<base>` (the base branch of the PR) in this working folder, and resolve each conflict so that both sides keep their intent. Continue the rebase with `git add` and `git rebase --continue` until it ends clean. Then run the repo\'s own build and tests, and fix what the rebase broke, in new commits.',
    'Do not push, and do not leave a rebase half done or a change uncommitted: Reactor checks that a fresh rebase is clean, pushes the result when the repo allows it, and keeps this folder as it is when it does not.',
    ...(answer ? [`The owner answered your earlier question: "${answer}". Apply that answer.`] : []),
    'If a conflict cannot be resolved with certainty, run `git rebase --abort`. If only a choice of the owner settles it, ask with the `REACTOR-QUESTION:` line and block below, naming the file and each option. Otherwise say which file and why.',
  ].join('\n');
}

export function taskOf(w: Work): string {
  const task = taskBody(w);
  return task;
}

function taskBody(w: Work): string {
  return w.task ? w.task : w.steps ? stepsTask() : w.fixCatalyst ? REPLACE_CATALYST_TASK : w.resolve ? resolveTask(w.resolve, !!w.resolvePush, w.answer) : w.command?.trim()
    ? w.command
    : w.kind === 'loop'
      ? `Run review and update rounds on PR ${w.key} until the review is clean.`
      : w.kind === 'assist' || w.kind === 'comment'
      ? `Move PR ${w.key} forward: Read it, find the next step, and do it.`
      : `Work on PR ${w.key}.`;
}

/** What the guard reads of a PR. */
export interface PrFacts { /** The PR is in the repo itself and the signed-in owner wrote it: only then does Reactor pass the sign-in to the install. @req FR:reactor/sweep-driver/status.deps.token.owner */ owned?: boolean; labels: string[]; /** The signed-in owner has a review that is not published. @req FR:reactor/sweep-driver/merge.bar.interim */ draftReview?: boolean; /** When a person last wrote a comment or a review, in ms. @req FR:reactor/sweep-driver/merge.read */ personAt?: number }

/** The last message of `catalyst pr` that says why it did not merge; nothing after a merge. @req FR:reactor/sweep-driver/merge.waits.catalyst */
export function refusalOf(out: string): string | undefined {
  const plain = out.replace(/\u001b\[[0-9;]*m/g, '');
  if (/Merged PR \d+/.test(plain)) return undefined;
  const said = [...plain.matchAll(/PR \d+ isn't merging\. (.+)$/gm)].at(-1)?.[1];
  // The whole reason, because logic reads its end; a page clips it. @req FR:reactor/sweep-driver/merge.waits.full
  return said ? redact(said.trim()) : undefined;
}

/** What the step did; `off` for a PR that is not on Autopilot. */
export interface MergeResult { merged: boolean; reason?: string; off?: boolean; /** The time of a comment that no sweep read yet. */ unread?: number }
export type Proc = (cmd: string, args: string[], env: NodeJS.ProcessEnv) => Promise<{ code: number; out: string }>;
export interface MergeDeps {
  facts(key: string): Promise<PrFacts>;
  autopilotLabel: string;
  /** When the last sweep of the PR started, in ms. @req FR:reactor/sweep-driver/merge.read */
  readAt?(key: string): number;
  run: Proc;
  log(event: string, fields: Record<string, unknown>): void;
  env: NodeJS.ProcessEnv;
  /** A folder of the PR with the install of the repo done, and a run in it; the step runs `catalyst` there. @req FR:reactor/sweep-driver/status.deps */
  inRepo?: () => Promise<{ run: Proc; cmd: (args: string[]) => [string, string[]]; cleanup(): Promise<void> } | { error: string }>;
}

/**
 * The only step that merges: `npx catalyst pr {n}`, for an Autopilot PR. `catalyst pr` is the bar.
 * @req FR:reactor/sweep-driver/merge
 * @req FR:reactor/sweep-driver/merge.autopilot
 * @req FR:reactor/sweep-driver/merge.bar
 * @req FR:reactor/sweep-driver/merge.read
 * @req FR:reactor/sweep-driver/merge.install
 * @req FR:reactor/sweep-driver/merge.noshim
 * @req FR:reactor/sweep-driver/merge.audit
 * @req FR:reactor/sweep-driver/status.deps
 */
export async function mergeStep(o: { key: string; request?: string; /** The start of the sweep that runs now, which reads every comment before it. */ since?: number }, d: MergeDeps): Promise<MergeResult> {
  const base = { key: o.key, ...(o.request ? { request: o.request } : {}) };
  const refuse = (reason: string) => { d.log('merge.refused', { ...base, reason }); return { merged: false, reason }; };
  const f = await d.facts(o.key);
  // The fresh read decides, never the board. @req FR:reactor/sweep-driver/merge.label.fresh
  if (!f.labels.some((l) => l.toLowerCase() === d.autopilotLabel.toLowerCase())) { d.log('merge.skipped', { ...base, reason: 'no Autopilot label' }); return { merged: false, off: true, reason: `The PR does not have the ${d.autopilotLabel} label.` }; }
  // A release of Catalyst with this gate makes it redundant. @req FR:reactor/sweep-driver/merge.bar.interim
  if (f.draftReview) return refuse('You have a draft review on the PR.');
  // AI reads a hold, so a sweep goes first. @req FR:reactor/sweep-driver/merge.read
  if (f.personAt && f.personAt > Math.max(o.since ?? 0, d.readAt?.(o.key) ?? 0)) return { ...refuse('A comment waits for AI to read it.'), unread: f.personAt };
  const n = o.key.slice(o.key.indexOf('#') + 1);
  d.log('merge.start', base);
  // The step runs in a folder of the repo after its install, so npx never fetches another package. @req FR:reactor/sweep-driver/status.deps
  // The copy of the repo after its install, with no download.
  if (!d.inRepo) { d.log('merge.failed', { ...base, step: 'install' }); return { merged: false, reason: 'Reactor has no local clone of the repo.' }; }
  const place = await d.inRepo();
  if ('error' in place) { d.log('merge.failed', { ...base, step: 'install', error: place.error }); return { merged: false, reason: place.error }; }
  const { run } = place;
  const [cmd, args] = place.cmd(['pr', n]);
  try {
    let r = await run(cmd, args, d.env);
    if (f.owned === true && r.code !== 0 && !d.env.NODE_AUTH_TOKEN && /E401|ENEEDAUTH|Unable to authenticate|need auth|NODE_AUTH_TOKEN/i.test(r.out)) {
      const t = await d.run('gh', ['auth', 'token'], d.env);
      const token = t.code === 0 ? t.out.trim() : '';
      if (token) r = await run(cmd, args, { ...d.env, NODE_AUTH_TOKEN: token });
    }
    // @req FR:reactor/sweep-driver/merge.waits.catalyst
    const said = refusalOf(r.out);
    // @req FR:reactor/sweep-driver/cause
    // @req FR:reactor/sweep-driver/merge.audit.cause
    if (r.code !== 0) { const reason = said ?? causeOf(r.out, o.key.slice(0, o.key.indexOf('#'))) ?? 'The merge step did not finish.'; d.log('merge.failed', { ...base, code: r.code, reason, output: redact(r.out) }); return { merged: false, reason }; }
    if (said) return refuse(said);
  } finally { await place.cleanup().catch(() => undefined); }
  d.log('merge.done', base);
  return { merged: true };
}

/** The bots whose same-repo PR the owner can take over. @req FR:reactor/sweep-driver/switch.untrusted.bots */
export const KNOWN_BOT = /^(?:app\/)?(?:dependabot|renovate|github-actions)(?:\[bot\])?$/i;

/**
 * True when the PR is in the repo itself and the signed-in owner wrote it or took it over; any doubt is false.
 * @req FR:reactor/sweep-driver/switch.untrusted
 */
export async function prOwned(gh: (cmd: string, args: string[]) => Promise<string>, key: string, takenOver: (key: string) => boolean = () => false): Promise<boolean> {
  const [repo = '', n = ''] = key.split('#');
  // Each read is tried twice, so one network fault does not change the answer. @req FR:reactor/sweep-driver/switch.untrusted.unknown
  const read = (args: string[]) => gh('gh', args).catch(() => gh('gh', args));
  try {
    const j = JSON.parse(await read(['pr', 'view', n, '--repo', repo, '--json', 'author,isCrossRepository'])) as { author?: { login?: string; is_bot?: boolean }; isCrossRepository?: boolean };
    if (j.isCrossRepository !== false || !j.author?.login) return false;
    if (j.author.is_bot === true && KNOWN_BOT.test(j.author.login) && takenOver(key)) return true;
    const me = (await read(['api', 'user', '--jq', '.login'])).trim();
    return !!me && j.author.login.toLowerCase() === me.toLowerCase();
  } catch { return false; }
}

/**
 * Reads the PR facts with read-only `gh pr view`.
 * @req FR:reactor/sweep-driver/merge.label.fresh
 * @req FR:reactor/sweep-driver/merge.bar.interim
 * @req FR:reactor/sweep-driver/merge.read.person
 */
export function ghFacts(gh: (cmd: string, args: string[]) => Promise<string>): (key: string) => Promise<PrFacts> {
  return async (key) => {
    const i = key.indexOf('#');
    const raw = JSON.parse(await gh('gh', ['pr', 'view', key.slice(i + 1), '--repo', key.slice(0, i), '--json', 'labels,author,isCrossRepository,reviews'])) as {
      author?: { login?: string }; isCrossRepository?: boolean; labels?: { name: string }[]; reviews?: { state?: string }[];
    };
    const me = raw.author?.login ? (await gh('gh', ['api', 'user', '--jq', '.login']).catch(() => '')).trim() : '';
    const n = key.slice(i + 1);
    const times: number[] = [];
    // GitHub marks a bot; an agent and Reactor mark their own text. @req FR:reactor/sweep-driver/merge.read.person
    for (const path of [`issues/${n}/comments`, `pulls/${n}/reviews`, `pulls/${n}/comments`]) {
      const out = await gh('gh', ['api', '--paginate', `repos/${key.slice(0, i)}/${path}`, '--jq', '.[] | select(.user.type == "User" and .state != "PENDING") | {at: (.submitted_at // .updated_at), body, state}']);
      for (const line of out.split('\n').filter(Boolean)) {
        const c = JSON.parse(line) as { at?: string; body?: string; state?: string };
        // GitHub adds an empty review to each thread reply, also to the reply of an agent. @req FR:reactor/sweep-driver/merge.read.empty
        if (c.state === 'COMMENTED' && !c.body?.trim()) continue;
        if (c.at && !isAgentText(c.body ?? '', DEFAULT_POLICY)) times.push(Date.parse(c.at));
      }
    }
    return {
      ...(times.length ? { personAt: Math.max(...times) } : {}),
      owned: !!me && !raw.isCrossRepository && raw.author?.login?.toLowerCase() === me.toLowerCase(),
      labels: (raw.labels ?? []).map((l) => l.name),
      // GitHub lists a pending review only to the user who wrote it.
      draftReview: (raw.reviews ?? []).some((r) => r.state === 'PENDING'),
    };
  };
}
