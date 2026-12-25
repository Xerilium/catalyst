/**
 * What a run may and may not do: the tool lists, the prompt, the clean environment, and the one guarded merge step.
 */
import { REACTOR_TRAILER } from '../trailer';
import { stepsTask } from './steps';
import type { Work } from './executor';
import { causeOf } from './errors';

/** What a `gh api` call may not name: a merge, a ready mark, or a label change. */
const API_DENY = ['/merge', 'mergePullRequest', 'enablePullRequestAutoMerge', 'markPullRequestReadyForReview', 'ready_for_review', 'addLabelsToLabelable', 'removeLabelsFromLabelable', 'labels'];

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
/** The environment of a run: no token of GitHub or of the registry. @req NFR:reactor/sweep-driver/safe */
export function runEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!STRIP.has(k.toUpperCase()) && v !== undefined) out[k] = v;
  // Every run Reactor starts names Reactor as its driver, so the context comment of pr-update carries `[Reactor]`. @req FR:reactor/sweep-driver/context.comment.driver
  out.CATALYST_DRIVER = 'reactor';
  return out;
}

/**
 * What earlier runs of the PR learned, for the prompt of every run, a resumed one too.
 * @req FR:reactor/sweep-driver/context.prompt
 * @req FR:reactor/sweep-driver/context.resume.fallback
 */
export function contextLines(w: Work): string[] {
  const c = w.context;
  if (!c) return [];
  const list = (name: string, xs: string[]) => (xs.length ? [`${name}:`, ...xs.map((x) => `- ${x}`)] : []);
  const body = [...list('Decisions', c.decisions), ...list('Open threads', c.threads), ...(c.lastReport.trim() ? ['Last report:', c.lastReport.trim()] : []), ...list('Suggested tasks', c.followups)];
  return body.length ? ['', `What earlier runs of ${w.key} learned:`, ...body] : [];
}

/**
 * The prompt of a run. It names the work and forbids the steps only the owner takes.
 * @req FR:reactor/sweep-driver/switch.never.prompt
 * @req FR:reactor/sweep-driver/run.comment
 * @req FR:reactor/sweep-driver/run.trailer
 */
import { verdictInstruction } from '../verdicts';
import { FOLLOWUP_PROMPT } from '@xerilium/catalyst-queue/followups';
export function buildPrompt(w: Work): string {
  const task = taskOf(w);
  return [
    task,
    ...(w.comment ? ['', `The owner left this comment on ${w.key}. Treat it as context for your work:`, w.comment] : []),
    ...contextLines(w),
    '',
    `Work only on ${w.key}, in your own working folder.`,
    'You MUST NOT merge the PR by hand, mark it Ready, or add or remove any label (Autopilot, Ready, and "Needs: Review" included). Do not push to main.',
    // A resolve run leaves the push to Reactor, which checks the rebase first. @req FR:reactor/sweep-driver/prep.resolve.verify
    ...(w.resolve || w.followup ? [] : ['You may push the PR branch with --force-with-lease after a rebase, and never with a plain --force.']),
    // @req FR:reactor/sweep-driver/wip.prompt
    'Reactor manages the WIP label. Do not add or remove it; skip any WIP step.',
    `End each commit message you write with this trailer line: ${REACTOR_TRAILER}. When a Catalyst playbook adds a plain "Co-authored-by: Catalyst AI" line, put this line in its place, so the commit has one.`,
    'Reactor takes every merge step itself. When you finish, stop and say what you did in a few lines.',
    'End your report with the headings Decisions, Open threads, and Suggested tasks, each with a bullet list or "None". Reactor saves them to the PR context.',
    // Separate work goes to Reactor as a line, never to a PR comment. @req FR:reactor/followups/report.line
    ...(w.steps ? [] : [FOLLOWUP_PROMPT]),
    ...(w.kind === 'review' ? [verdictInstruction()] : []),
  ].join('\n');
}

/**
 * The task line of the prompt: the command of the repo, or the default ask for the kind.
 * @req FR:reactor/sweep-driver/registry.record.command
 */
/** The task of the run that replaces a `catalyst` command that is not the Catalyst package. @req FR:reactor/sweep-driver/decision.replace */
export const REPLACE_CATALYST_TASK = 'The `catalyst` command in this repo is not the Catalyst package (@xerilium/catalyst). Replace it: remove whatever provides that command, add @xerilium/catalyst as a dev dependency at the root of the workspace with the tooling the repo already uses, install, and check that `catalyst --version` prints the version of @xerilium/catalyst. Commit the change to this PR branch. Change nothing else.';

/** What the agent is told when the branch pins a Catalyst with no `pr` command. @req FR:reactor/sweep-driver/prep.oldpin */
export const oldPinLine = (pin: string): string => `Do not run the \`catalyst pr\` step: this branch pins Catalyst ${pin}, and \`catalyst pr\` needs 0.4 or later. Do the rest of the work without it.`;
/** The task of the run that moves a PR branch to the Catalyst release that has the commands Reactor runs. @req FR:reactor/sweep-driver/decision.fix */
export const UPGRADE_CATALYST_TASK = 'The Catalyst in this repo is too old for the commands Reactor runs. Upgrade @xerilium/catalyst in this working folder to the latest release (change the dependency, update the lock file, and run the repo\'s own install), run the repo\'s own build and tests, and commit the change on the PR branch.';
/** The task of the run that fixes a Catalyst build that fails. @req FR:reactor/sweep-driver/decision.fix */
export const buildFixTask = (cause: string): string => `The build of Catalyst in this repo fails: ${cause} Find the cause, fix it in this working folder, and run the build again until it passes.`;
/** The task of the run that posts the real result of a comment that holds only a file name. @req FR:reactor/sweep-driver/decision.fix */
export const STRAY_TASK = 'A cloud session left a comment on this PR that holds only a file path and no result, such as @/tmp/report.md. Read the PR and redo that work, then post the result as text in a new comment. Do not edit the old comment.';

/**
 * The task of the run that resolves the conflicts of a rebase onto the default branch.
 * @req FR:reactor/sweep-driver/prep.resolve
 */
export function resolveTask(files: string[], _push: boolean, answer?: string): string {
  return [
    `The branch of this PR does not rebase cleanly onto the default branch: ${files.length ? `conflicts in ${files.join(', ')}` : 'the rebase failed'}.`,
    'Run `git fetch origin`, then `git rebase origin/<base>` (the base branch of the PR) in this working folder, and resolve each conflict so that both sides keep their intent. Continue the rebase with `git add` and `git rebase --continue` until it ends clean. Then run the repo\'s own build and tests, and fix what the rebase broke, in new commits.',
    'Do not push, and do not leave a rebase half done or a change uncommitted: Reactor checks that a fresh rebase is clean, pushes the result when the repo allows it, and keeps this folder as it is when it does not.',
    ...(answer ? [`The owner answered your earlier question: "${answer}". Apply that answer.`] : []),
    'If a conflict cannot be resolved with certainty, run `git rebase --abort`. If only a choice of the owner settles it, ask with the `REACTOR-QUESTION:` line and block below, naming the file and each option. Otherwise say which file and why.',
  ].join('\n');
}

/**
 * How a run asks the owner: one line and one block at the end of its report, never a wait in the session.
 * Reactor's own run prompt carries it; no Catalyst resource changes.
 * @req FR:reactor/decisions/prompt.all
 * @req FR:reactor/decisions/prompt.rules
 */
export const QUESTION_RULES = [
  'Ask the owner only when no safe default exists, and never wait for an answer in this session. Save your work, then end your report with one line `REACTOR-QUESTION: <one-line summary>` and one fenced block that starts with ```json reactor-question.',
  'The block holds {"version":1,"questions":[...]} with one to four questions at most, and one question set for the whole run. Each question has: id (unique), header (at most 24 characters), question (at most 300), context (Markdown, at most 6000), options (two to six), and optional multiSelect, allowOther, and links (https only).',
  'Each option has: label (a short phrase of at most 8 words, with no A) or 1. prefix), description (one sentence that does not repeat the label), recommended (true for the one you recommend), and consequence (one sentence on what happens if the owner picks it). Give every option a consequence.',
  'Never ask in plain prose: a question without the block reaches the owner as raw text, and Reactor cannot read it. Never put a fragment of the question outside the block. Put your reason for the recommended option in its description, not in the question.',
  'The owner answers with one PR comment. Treat that answer as a new instruction when your run resumes.',
].join('\n');

/** The rule on a denied step: no request for a permission. @req FR:reactor/sweep-driver/run.prompt.noask */
export const PERMISSION_RULES = 'Never ask the owner to grant a permission or to allow a command. When a step is denied, use an allowed way instead; if none exists, end your report once with the exact command that was denied, and nothing else about it.';

export function taskOf(w: Work): string {
  const task = taskBody(w);
  return w.steps ? `${task}\n${PERMISSION_RULES}` : `${task}\n${PERMISSION_RULES}\n${QUESTION_RULES}`;
}

function taskBody(w: Work): string {
  return w.task ? w.task : w.steps ? stepsTask() : w.fixCatalyst ? REPLACE_CATALYST_TASK : w.resolve ? resolveTask(w.resolve, !!w.resolvePush, w.answer) : w.command?.trim()
    ? w.command
    : w.kind === 'assist' || w.kind === 'comment'
      ? `Move PR ${w.key} forward: read it, find the next step, and do it.`
      : `Work on PR ${w.key}.`;
}

/** What the guard reads of a PR. */
export interface PrFacts { /** The PR is in the repo itself and the signed-in owner wrote it: only then does Reactor pass the sign-in to the install. @req FR:reactor/sweep-driver/status.deps.token.owner */ owned?: boolean; labels: string[]; draft: boolean; gates: 'green' | 'pending' | 'failing' | 'none'; comments: { author: string; body: string }[] }

const HOLD_LABEL = /^(hold|on hold|do not merge|don'?t merge)$/i;
const HOLD_TEXT = /\b(hold|wait|don'?t merge|do not merge|not yet|stop)\b/i;
const GO_TEXT = /\b(go ahead|proceed|resume|unhold|ok to merge|good to go|release)\b/i;

/**
 * A reason to wait, or undefined. A hold is a hold label, or the last comment of a holder that asks to wait.
 * @req FR:reactor/sweep-driver/merge.hold
 */
export function holdOf(f: PrFacts, holders: string[]): string | undefined {
  const label = f.labels.find((l) => HOLD_LABEL.test(l.trim()));
  if (label) return `The PR has the label ${label}.`;
  for (const h of holders) {
    const last = [...f.comments].reverse().find((c) => c.author.toLowerCase() === h.toLowerCase());
    if (last && HOLD_TEXT.test(last.body) && !GO_TEXT.test(last.body)) return `${last.author} asked to wait.`;
  }
  return undefined;
}

export type Proc = (cmd: string, args: string[], env: NodeJS.ProcessEnv) => Promise<{ code: number; out: string }>;
export interface MergeDeps {
  facts(key: string): Promise<PrFacts>;
  /** The logins whose comment can hold a merge: the owner and the chief of staff. */
  holders(): string[] | Promise<string[]>;
  autopilotLabel: string;
  /** False when the last board read shows the PR with no Autopilot label: no read of the PR and no attempt follow. @req FR:reactor/sweep-driver/merge.label.board */
  mayMerge?: (key: string) => boolean;
  run: Proc;
  log(event: string, fields: Record<string, unknown>): void;
  env: NodeJS.ProcessEnv;
  /** A folder of the PR with the install of the repo done, and a run in it; the step runs `catalyst` there. @req FR:reactor/sweep-driver/status.deps */
  inRepo?: () => Promise<{ run: Proc; cmd: (args: string[]) => [string, string[]]; cleanup(): Promise<void> } | { error: string }>;
}

/**
 * The only step that merges: `npx catalyst pr {n}`, for an Autopilot PR whose gates are green and that is not a draft, with the hold check right before it.
 * @req FR:reactor/sweep-driver/merge
 * @req FR:reactor/sweep-driver/merge.autopilot
 * @req FR:reactor/sweep-driver/merge.gates
 * @req FR:reactor/sweep-driver/merge.hold
 * @req FR:reactor/sweep-driver/merge.install
 * @req FR:reactor/sweep-driver/merge.noshim
 * @req FR:reactor/sweep-driver/merge.audit
 * @req FR:reactor/sweep-driver/status.deps
 */
export async function mergeStep(o: { key: string; request?: string }, d: MergeDeps): Promise<{ merged: boolean; reason?: string }> {
  const base = { key: o.key, ...(o.request ? { request: o.request } : {}) };
  const refuse = (reason: string) => { d.log('merge.refused', { ...base, reason }); return { merged: false, reason }; };
  // A PR that the board shows with no Autopilot label never reaches the read or the step. @req FR:reactor/sweep-driver/merge.label.board
  if (d.mayMerge && !d.mayMerge(o.key)) { d.log('merge.skipped', { ...base, reason: 'no Autopilot label on the board' }); return { merged: false, reason: 'The PR does not have the Autopilot label.' }; }
  const f = await d.facts(o.key);
  if (!f.labels.some((l) => l.toLowerCase() === d.autopilotLabel.toLowerCase())) return refuse(`The PR does not have the ${d.autopilotLabel} label.`);
  if (f.draft) return refuse('The PR is a draft.');
  if (f.gates !== 'green') return refuse(f.gates === 'none' ? 'The PR has no checks.' : `The checks are ${f.gates}.`);
  const hold = holdOf(f, await d.holders());
  if (hold) return refuse(`Hold: ${hold}`);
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
    // @req FR:reactor/sweep-driver/cause
    if (r.code !== 0) { d.log('merge.failed', { ...base, code: r.code }); return { merged: false, reason: causeOf(r.out, o.key.slice(0, o.key.indexOf('#'))) ?? 'The merge step did not finish.' }; }
  } finally { await place.cleanup().catch(() => undefined); }
  d.log('merge.done', base);
  return { merged: true };
}

/**
 * Reads the PR facts with read-only `gh pr view`.
 * @req FR:reactor/sweep-driver/merge.gates
 */
export function ghFacts(gh: (cmd: string, args: string[]) => Promise<string>): (key: string) => Promise<PrFacts> {
  return async (key) => {
    const i = key.indexOf('#');
    const raw = JSON.parse(await gh('gh', ['pr', 'view', key.slice(i + 1), '--repo', key.slice(0, i), '--json', 'isDraft,labels,statusCheckRollup,comments,author,isCrossRepository'])) as {
      author?: { login?: string }; isCrossRepository?: boolean; isDraft?: boolean; labels?: { name: string }[]; statusCheckRollup?: { conclusion?: string; state?: string; status?: string }[]; comments?: { author?: { login?: string }; body?: string }[];
    };
    const checks = raw.statusCheckRollup ?? [];
    const verdict = (c: { conclusion?: string; state?: string; status?: string }) => {
      const v = (c.conclusion || c.state || '').toUpperCase();
      if (['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(v)) return 'green';
      if (['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(v)) return 'failing';
      return 'pending';
    };
    const vs = checks.map(verdict);
    const gates = !vs.length ? 'none' : vs.includes('failing') ? 'failing' : vs.includes('pending') ? 'pending' : 'green';
    const me = raw.author?.login ? (await gh('gh', ['api', 'user', '--jq', '.login']).catch(() => '')).trim() : '';
    return { owned: !!me && !raw.isCrossRepository && raw.author?.login?.toLowerCase() === me.toLowerCase(), labels: (raw.labels ?? []).map((l) => l.name), draft: !!raw.isDraft, gates, comments: (raw.comments ?? []).map((c) => ({ author: c.author?.login ?? '', body: c.body ?? '' })) };
  };
}
