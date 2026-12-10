/**
 * `catalyst pr act`: run one saved owner action on one PR through the quality gates.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { CLIOptions } from '../types';
import { CatalystError } from '../../core/errors';

export const PR_ACTIONS = ['done', 'review', 'approve', 'autopilot', 'sweep'] as const;
export type PrAct = (typeof PR_ACTIONS)[number];

export interface PrActDeps {
  /** Runs a program with no shell and returns its output. */
  exec(file: string, args: string[]): Promise<string>;
  env: NodeJS.ProcessEnv;
  /** Flat `queue.*` keys of the policy file. */
  policy: Record<string, string>;
  home: string;
  print(line: string): void;
  /** Program and script that start this CLI again. */
  self: string[];
}

const DEFAULT_LABEL = 'Status: 🤖 Autopilot';
const fail = (message: string): CatalystError => new CatalystError(message, 'PrActionFailed', 'Fix the cause, then run the action again.');

type Records = Record<string, { headSha?: string; verdict?: string } | undefined>;

const sameHead = (a?: string, b?: string): boolean => !!a && !!b && (a.toLowerCase().startsWith(b.toLowerCase()) || b.toLowerCase().startsWith(a.toLowerCase()));

function policyFile(cwd: string): Record<string, string> {
  try { return JSON.parse(fs.readFileSync(path.join(cwd, '.xe', 'config', 'reactor.json'), 'utf8')) as Record<string, string>; } catch { return {}; }
}

function defaultDeps(opts: CLIOptions): PrActDeps {
  return {
    exec: (file, args) => new Promise((ok, no) => execFile(file, args, { maxBuffer: 16 * 1024 * 1024 }, (e, out, err) => (e ? no(new Error(String(err).trim() || e.message)) : ok(String(out))))),
    env: process.env,
    policy: policyFile(process.cwd()),
    home: os.homedir(),
    print: (l) => { if (!opts.quiet) {console.log(l);} },
    self: [process.execPath, process.argv[1] ?? 'catalyst'],
  };
}

const reportsFile = (d: PrActDeps): string => d.env.CATALYST_PR_REPORTS || d.policy['queue.reports-file'] || path.join(d.home, '.catalyst', 'pr-reports.json');

function readRecords(file: string): Records {
  try {
    const x = JSON.parse(fs.readFileSync(file, 'utf8')) as { records?: Records };
    return x.records && typeof x.records === 'object' ? x.records : {};
  } catch { return {}; }
}

/** Writes beside the file, then renames, so a crash leaves the old file or the new one. */
function writeRecords(file: string, records: Records): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ records }), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * Run one action on one PR. Throws a CatalystError when any gate or step fails; never merges.
 * @req FR:cli-pr-actions/run.@cli
 * @req FR:cli-pr-actions/run.input
 * @req FR:cli-pr-actions/run.gate
 * @req FR:cli-pr-actions/run.output
 * @req FR:cli-pr-actions/run.exit
 * @req FR:cli-pr-actions/run.gate.head
 * @req FR:cli-pr-actions/run.gate.report
 * @req FR:cli-pr-actions/run.gate.checks
 * @req FR:cli-pr-actions/run.gate.verdict
 * @req FR:cli-pr-actions/run.gate.focus
 * @req FR:cli-pr-actions/run.approve
 * @req FR:cli-pr-actions/run.autopilot
 * @req FR:cli-pr-actions/run.sweep
 * @req FR:cli-pr-actions/run.review
 * @req FR:cli-pr-actions/run.done
 * @req FR:cli-pr-actions/run.merge
 */
export async function prActCommand(numberArg: string, actionArg: string, options: CLIOptions = {}, deps: PrActDeps = defaultDeps(options)): Promise<void> {
  if (!/^\d+$/.test(numberArg)) {throw new CatalystError(`Invalid PR number: "${numberArg}"`, 'InvalidInput', 'Usage: catalyst pr act <number> <action>');}
  if (!(PR_ACTIONS as readonly string[]).includes(actionArg)) {throw new CatalystError(`Invalid action: "${actionArg}"`, 'InvalidInput', `Action must be one of: ${PR_ACTIONS.join(', ')}`);}
  const n = numberArg;
  const action = actionArg as PrAct;

  let view: { headRefOid?: string; url?: string };
  try { view = JSON.parse(await deps.exec('gh', ['pr', 'view', n, '--json', 'headRefOid,url'])) as typeof view; } catch (e) { throw fail(`Cannot read PR ${n}: ${(e as Error).message}`); }
  const repo = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(view.url ?? '')?.[1];
  if (!repo) {throw fail(`Cannot tell the repo of PR ${n}.`);}
  const key = `${repo}#${n}`;
  const file = reportsFile(deps);
  const records = readRecords(file);
  const rec = records[key];
  const stale = !!rec && !sameHead(rec.headSha, view.headRefOid);

  const run = async (file0: string, args: string[]) => { try { await deps.exec(file0, args); } catch (e) { throw fail(`${key} ${action}: ${(e as Error).message}`); } };
  const sweep = () => run(deps.self[0]!, [...deps.self.slice(1), 'run', 'sweep-pull-requests', '--input', `pr-numbers=${n}`]);

  if (action === 'approve' || action === 'autopilot' || action === 'sweep') {
    if (stale) {throw fail(`${key}: the report is stale. It covers ${rec?.headSha}, but the head is ${view.headRefOid}.`);}
  }
  if (action === 'approve') {
    if (!rec) {throw fail(`${key}: no report to approve. Run the review first.`);}
    if (rec.verdict !== 'approve') {throw fail(`${key}: the report verdict is ${rec.verdict ?? 'missing'}, not approve.`);}
    const checks = JSON.parse((await deps.exec('gh', ['pr', 'checks', n, '--required', '--json', 'name,bucket']).catch(() => '[]')) || '[]') as { name: string; bucket: string }[];
    const bad = checks.find((c) => c.bucket === 'fail');
    if (bad) {throw fail(`${key}: required check ${bad.name} fails.`);}
    await run('gh', ['pr', 'review', n, '--approve']);
  } else if (action === 'autopilot') {
    const focus = (deps.policy['queue.focus'] ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (focus.includes(repo.toLowerCase())) {throw fail(`${key}: ${repo} is a focus repo, so Autopilot is off.`);}
    await run('gh', ['pr', 'edit', n, '--add-label', deps.policy['queue.label.autopilot'] || DEFAULT_LABEL]);
    await sweep();
  } else if (action === 'sweep') {
    await sweep();
  } else if (action === 'review') {
    await run(deps.self[0]!, [...deps.self.slice(1), 'run', 'review-pull-request', '--input', `pr-number=${n}`]);
  } else if (stale) {
    // `done`: the head moved, so the old report no longer holds.
    const { [key]: _drop, ...rest } = records;
    writeRecords(file, rest);
  }

  deps.print(options.json ? JSON.stringify({ pr: key, action, ok: true }) : `${key} ${action}: ok`);
}
