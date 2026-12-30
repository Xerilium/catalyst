/**
 * GitHub pull request local CI action: runs the repository's CI steps on a
 * PR's head and posts the local CI pass comment when they all pass
 * @module playbooks/actions/git/pr-local-ci-action
 */

// @req FR:playbook-actions-git/github-pr-local-ci.@action
// @req FR:playbook-actions-git/github-pr-local-ci.no-shell
// @req FR:playbook-actions-git/github-pr-local-ci.output

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { GitHubActionBase } from './base';
import { LOCAL_CI_CHECK, OWN_WORKFLOW, OWN_WORKFLOW_PATH, readPullRequest, workflowRunsOnPR } from './pr-get-action';
import { LOCAL_CI_PREFIX } from './merge-policy';
import type { GitHubPRLocalCIConfig, PRLocalCIResult, PRSnapshot } from './types';
import { CatalystError } from '@core/errors';
import { MAX_OUTPUT_BYTES } from '@core/limits';

/** Time limit for one step (30 minutes) */
const STEP_TIMEOUT = 30 * 60 * 1000;
/** Most characters of a failed step's output to return */
const TAIL_CHARS = 2000;

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

/** A step ready to run */
interface Step {
  label: string;
  run: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/** String values of an `env` map; a value with an unresolved expression is dropped and reported */
function envOf(value: unknown, where: string, skipped: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(value))) {
    if (String(v).includes('${{')) {
      skipped.push(`${where}: env ${k} (needs a GitHub expression)`);
    } else {
      out[k] = String(v);
    }
  }
  return out;
}

/**
 * The steps to run for the workflows in `dir` that run on the PR, in file then job order,
 * and a note for each job and step left out
 */
// @req FR:playbook-actions-git/github-pr-local-ci.run
// @req FR:playbook-actions-git/github-pr-local-ci.skipped
// @req FR:playbook-actions-git/github-pr-local-ci.skipped.expression
// @req FR:playbook-actions-git/github-pr-local-ci.skipped.job
// @req FR:playbook-actions-git/github-pr-local-ci.skipped.job.empty
// @req FR:playbook-actions-git/github-pr-local-ci.run.own-workflow
// @req FR:playbook-actions-git/github-pr-local-ci.run.step
export function planSteps(
  dir: string,
  snap: Pick<PRSnapshot, 'headRef' | 'baseRef' | 'changedFiles'>,
): { steps: Step[]; skipped: string[]; skippedJobs: string[] } {
  const steps: Step[] = [];
  const skipped: string[] = [];
  const skippedJobs: string[] = [];
  const folder = path.join(dir, '.github', 'workflows');
  let files: string[] = [];
  try {
    files = fs.readdirSync(folder).filter((f) => /\.ya?ml$/i.test(f)).sort();
  } catch {
    return { steps, skipped, skippedJobs };
  }
  for (const file of files) {
    let flow: Obj;
    try {
      flow = obj(yaml.load(fs.readFileSync(path.join(folder, file), 'utf8')));
    } catch {
      skipped.push(`${file}: not valid YAML`);
      skippedJobs.push(file);
      continue;
    }
    if (`.github/workflows/${file}` === OWN_WORKFLOW_PATH || flow.name === OWN_WORKFLOW) {
      skipped.push(`${file}: runs catalyst pr`);
      continue;
    }
    // js-yaml reads a bare `on` as the string key "on"
    if (!workflowRunsOnPR(flow.on ?? (flow as Obj).true, { headRef: snap.headRef, baseRef: snap.baseRef, files: snap.changedFiles })) {
      continue;
    }
    const flowEnv = envOf(flow.env, file, skipped);
    const flowDefaults = obj(obj(flow.defaults).run);
    for (const [id, raw] of Object.entries(obj(flow.jobs))) {
      const job = obj(raw);
      const where = `${file} job ${id}`;
      const why = job.uses
        ? 'calls another workflow'
        : job.container
          ? 'runs in a container'
          : /windows/i.test(JSON.stringify(job['runs-on'] ?? ''))
            ? 'runs on Windows'
            : job.services
          ? 'uses services'
          : obj(job.strategy).matrix
            ? 'uses a matrix'
            : job.if !== undefined
              ? 'has a condition'
              : '';
      if (why) {
        skipped.push(`${where}: ${why}`);
        skippedJobs.push(where);
        continue;
      }
      const jobEnv = envOf(job.env, where, skipped);
      const jobDefaults = obj(obj(job.defaults).run);
      const list = Array.isArray(job.steps) ? job.steps : [];
      const before = steps.length;
      list.forEach((s, i) => {
        const step = obj(s);
        const label = `${where} step ${String(step.name ?? step.id ?? i + 1)}`;
        if (typeof step.run !== 'string') {
          skipped.push(`${label}: not a run step`);
          return;
        }
        if (step.run.includes('${{')) {
          skipped.push(`${label}: needs a GitHub expression`);
          return;
        }
        if (step.if !== undefined) {
          skipped.push(`${label}: has a condition`);
          return;
        }
        const shell = String(step.shell ?? jobDefaults.shell ?? flowDefaults.shell ?? 'bash');
        if (!/^(bash|sh)\b/.test(shell)) {
          skipped.push(`${label}: uses shell ${shell}`);
          return;
        }
        const sub = String(step['working-directory'] ?? jobDefaults['working-directory'] ?? flowDefaults['working-directory'] ?? '.');
        const cwd = path.resolve(dir, sub);
        if (sub.includes('${{') || (cwd !== path.resolve(dir) && !cwd.startsWith(path.resolve(dir) + path.sep))) {
          skipped.push(`${label}: working directory ${sub} is not inside the repository`);
          return;
        }
        const stepEnv = envOf(step.env, label, skipped);
        // The repository's CI never sees where Catalyst keeps its run files
        // @req FR:playbook-engine/state.runs-dir.private
        const { CATALYST_RUNS_DIR: _private, ...inherited } = process.env;
        steps.push({ label, run: step.run, cwd, env: { ...inherited, CI: 'true', ...flowEnv, ...jobEnv, ...stepEnv } });
      });
      // A job that runs no step locally proves nothing, like a skipped one
      if (steps.length === before) {
        skipped.push(`${where}: runs no step locally`);
        skippedJobs.push(where);
      }
    }
  }
  return { steps, skipped, skippedJobs };
}

/** The end of a failed step's output, from the error `execFileSync` threw */
function tailOf(error: unknown): string {
  const e = error as { stdout?: unknown; stderr?: unknown; message?: string };
  const text = `${String(e?.stdout ?? '')}${String(e?.stderr ?? '')}`.trim() || String(e?.message ?? error);
  return text.slice(-TAIL_CHARS);
}

/** Whether the PR is one whose missing local CI comment this action adds */
// @req FR:playbook-actions-git/github-pr-local-ci.needed
// @req FR:playbook-actions-git/github-pr-local-ci.author-only
// @req FR:playbook-actions-git/github-pr-local-ci.same-repo
export function localCiBlock(snap: PRSnapshot): string | undefined {
  if (snap.checkSource === 'remote' || !snap.checks.some((c) => c.name === LOCAL_CI_CHECK && c.state !== 'pass')) {
    return 'The PR does not need a local CI pass comment.';
  }
  if (!snap.authoredByViewer) {
    return 'Only the PR author runs its CI locally.';
  }
  if (!snap.sameRepository) {
    return "The PR's head is in a fork; its code never runs locally.";
  }
  return undefined;
}

/**
 * Action to run a PR's CI steps locally and add the local CI pass comment
 */
export class GitHubPRLocalCIAction extends GitHubActionBase<GitHubPRLocalCIConfig, PRLocalCIResult> {
  static readonly actionType = 'github-pr-local-ci';

  static readonly primaryProperty = 'pr';

  // @req FR:playbook-actions-git/github-pr-local-ci.input
  // @req FR:playbook-actions-git/common.validation
  protected validateConfig(config: GitHubPRLocalCIConfig): void {
    if (!config?.pr || typeof config.pr !== 'number' || config.pr <= 0) {
      throw new CatalystError(
        'PR number is required and must be a positive integer',
        'GitHubPRLocalCIConfigInvalid',
        'Provide a valid pull request number',
      );
    }
    if (config.dryRun !== undefined && typeof config.dryRun !== 'boolean') {
      throw new CatalystError('Dry-Run must be true or false', 'GitHubPRLocalCIConfigInvalid', 'Pass a boolean, or omit it');
    }
  }

  private git(args: string[], cwd?: string): string {
    return String(execFileSync('git', args, { encoding: 'utf-8', cwd, maxBuffer: MAX_OUTPUT_BYTES, stdio: ['pipe', 'pipe', 'pipe'] }) ?? '').trim();
  }

  // @req FR:playbook-actions-git/github-pr-local-ci.run
  // @req FR:playbook-actions-git/github-pr-local-ci.run.worktree
  // @req FR:playbook-actions-git/github-pr-local-ci.dry-run
  // @req FR:playbook-actions-git/github-pr-local-ci.pass-comment
  // @req FR:playbook-actions-git/github-pr-local-ci.pass-comment.head-moved
  // @req FR:playbook-actions-git/github-pr-local-ci.no-comment-on-fail
  // @req FR:playbook-actions-git/github-pr-local-ci.skipped.none
  // @req FR:playbook-actions-git/github-pr-local-ci.skipped.job.report
  protected async executeGitHubOperation(config: GitHubPRLocalCIConfig): Promise<PRLocalCIResult> {
    const repository = config.repository || (await this.getCurrentRepository());
    const gh = (args: string[]) => this.executeGh(args);
    const snap = readPullRequest(gh, repository, config.pr);
    const block = localCiBlock(snap);
    if (block) {
      return { ran: false, reason: block, skipped: [] };
    }
    if (config.dryRun) {
      return { ran: false, reason: `Dry run: would run local CI on PR ${config.pr} at ${snap.headSha}.`, skipped: [] };
    }

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-local-ci-'));
    const dir = path.join(root, 'wt');
    let added = false;
    try {
      this.git(['fetch', 'origin', `refs/pull/${config.pr}/head`]);
      if (this.git(['rev-parse', 'FETCH_HEAD']).toLowerCase() !== snap.headSha.toLowerCase()) {
        return { ran: false, reason: 'The PR head moved while it was fetched. Run it again.', skipped: [] };
      }
      this.git(['worktree', 'add', '--detach', dir, snap.headSha]);
      added = true;

      const { steps, skipped, skippedJobs } = planSteps(dir, snap);
      // A skipped job could hold the tests, so a pass without it proves too little
      if (skippedJobs.length) {
        return { ran: false, reason: `These jobs can't run locally: ${skippedJobs.join(', ')}. Run CI and post the comment yourself.`, skipped };
      }
      // No workflow job applies, so CI would run nothing either; say so instead of holding the PR
      // @req FR:playbook-actions-git/github-pr-local-ci.skipped.none.no-workflow
      if (!steps.length) {
        const posted = this.postPass(gh, repository, config.pr, snap.headSha, ['No CI workflow runs on this PR.'], skipped);
        return { ran: false, reason: 'No CI workflow runs on this PR.', commentUrl: posted, skipped };
      }
      for (const step of steps) {
        try {
          execFileSync('bash', ['-e', '-c', step.run], {
            cwd: step.cwd,
            env: step.env,
            encoding: 'utf-8',
            timeout: STEP_TIMEOUT,
            maxBuffer: MAX_OUTPUT_BYTES,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
        } catch (error: unknown) {
          return { ran: true, passed: false, failedStep: step.label, outputTail: tailOf(error), skipped };
        }
      }

      const commentUrl = this.postPass(gh, repository, config.pr, snap.headSha, [`Ran ${steps.length} CI step${steps.length === 1 ? '' : 's'} locally.`], skipped);
      if (!commentUrl) {
        return { ran: true, passed: true, reason: 'The PR head changed during the run, so no comment was posted.', commentUrl: '', skipped };
      }
      return { ran: true, passed: true, commentUrl, skipped };
    } finally {
      if (added) {
        try {
          this.git(['worktree', 'remove', '--force', dir]);
        } catch {
          // The directory is removed below
        }
      }
      fs.rmSync(root, { recursive: true, force: true });
      try {
        this.git(['worktree', 'prune']);
      } catch {
        // Best effort
      }
    }
  }

  /** Post the pass comment for `sha`; empty when the head moved, since a push makes the pass stale */
  private postPass(gh: (args: string[]) => string, repository: string, pr: number, sha: string, lines: string[], skipped: string[]): string {
    const now = JSON.parse(gh(['pr', 'view', String(pr), '-R', repository, '--json', 'headRefOid'])) as { headRefOid: string };
    if (now.headRefOid.toLowerCase() !== sha.toLowerCase()) {
      return '';
    }
    const body = [`${LOCAL_CI_PREFIX} for ${sha}`, '', ...lines, ...(skipped.length ? ['', 'Not run:', ...skipped.map((s) => `- ${s}`)] : [])].join('\n');
    return gh(['pr', 'comment', String(pr), '-R', repository, '--body', body]);
  }

  protected getSuccessMessage(data: PRLocalCIResult): string {
    if (!data.ran) {
      return `Local CI did not run: ${data.reason}`;
    }
    return data.passed ? 'Local CI passed' : `Local CI failed at ${data.failedStep}`;
  }
}
