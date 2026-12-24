/**
 * Workspace cleanup: read-only inventory of clones/worktrees, phase-b removal report,
 * and opt-in apply that removes safe worktrees.
 *
 * Inventory and report issue only read-only git/gh commands. Mutation happens only in
 * applyRemovals, which is never called unless apply is requested.
 *
 * @req FR:cli-clean/inventory.read-only
 */

import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { CatalystError } from '../errors';

export type PrState = 'OPEN' | 'MERGED' | 'CLOSED' | '';

export interface InventoryRow {
  repo: string;
  primary: boolean;
  type: 'clone' | 'worktree';
  branch: string;
  folder: string;
  pr: string;
  prState: PrState;
  uncommitted: number;
  /** null = unknown (git failed) */
  unpushed: number | null;
  lastCommit: string;
}

export interface Exec {
  git(cwd: string, args: string[]): string;
  gh(cwd: string, args: string[]): string;
}

export interface Fs {
  readdir(dir: string): string[];
  isGitRoot(dir: string): boolean;
}

/** Commits on HEAD not on any remote ref; works for detached heads and deleted upstreams. */
const UNPUSHED_ARGS = ['rev-list', '--count', 'HEAD', '--not', '--remotes'];

export type Classification = 'candidate' | 'flagged' | 'keep';

export const CSV_HEADER =
  'repo,primary,type,branch,folder,pr,pr_state,uncommitted,unpushed,last_commit,remove_candidate';

/** @req FR:cli-clean/inventory.discover */
export function parseWorktreePorcelain(
  text: string
): { path: string; branch: string; primary: boolean }[] {
  const out: { path: string; branch: string; primary: boolean }[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trim());
    const wt = lines.find((l) => l.startsWith('worktree '));
    if (!wt) {continue;}
    const br = lines.find((l) => l.startsWith('branch '));
    out.push({
      path: wt.slice('worktree '.length),
      branch: br ? br.slice('branch '.length).replace(/^refs\/heads\//, '') : 'HEAD',
      primary: out.length === 0,
    });
  }
  return out;
}

/**
 * @req FR:cli-clean/report.safe-candidate
 * @req FR:cli-clean/report.never
 * @req FR:cli-clean/report.flagged
 */
export function classifyRow(r: InventoryRow): Classification {
  if (r.primary) {return 'keep';}
  if (r.uncommitted > 0 || r.unpushed === null || r.unpushed > 0) {return 'flagged';}
  if (r.prState === 'MERGED' || r.prState === 'CLOSED') {return 'candidate';}
  return 'keep';
}

const q = (v: string | number | null): string => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** @req FR:cli-clean/inventory.output */
export function toCsv(rows: InventoryRow[]): string {
  const lines = rows.map((r) =>
    [
      q(r.repo), q(r.primary ? 'yes' : 'no'), q(r.type), q(r.branch), q(r.folder),
      q(r.pr), q(r.prState), q(r.uncommitted), q(r.unpushed), q(r.lastCommit),
      q(classifyRow(r) === 'candidate' ? 'yes' : ''),
    ].join(',')
  );
  return [CSV_HEADER, ...lines].join('\n') + '\n';
}

/**
 * @req FR:cli-clean/report.output
 * @req FR:cli-clean/report.size
 */
export function buildReport(rows: InventoryRow[], sizes: Record<string, number> = {}, apply = false): string {
  const cands = rows.filter((r) => classifyRow(r) === 'candidate');
  const flagged = rows.filter((r) => classifyRow(r) === 'flagged');
  const bytes = cands.reduce((s, r) => s + (sizes[r.folder] ?? 0), 0);
  const lines = cands.map(
    (r) => `${r.folder}\t${r.repo}\t${r.prState}\t${((sizes[r.folder] ?? 0) / 1024 ** 3).toFixed(1)} GB`
  );
  return [
    'folder\trepo\tpr\tsize',
    ...lines,
    `candidates: ${cands.length}`,
    `flagged: ${flagged.length}`,
    `total: ${(bytes / 1024 ** 3).toFixed(1)} GB`,
    apply ? 'apply: removing candidates' : 'dry-run: nothing removed',
  ].join('\n');
}

export interface ApplyResult {
  folder: string;
  branch: string;
  status: 'removed' | 'skipped' | 'failed';
  reason: string;
}

export interface ApplyOptions {
  exec?: Exec;
  /** Current working directory; worktrees containing it are skipped */
  cwd?: string;
}

/**
 * Remove candidate worktrees with non-force git commands. Re-checks state per row.
 * @req FR:cli-clean/apply.scope
 * @req FR:cli-clean/apply.recheck
 * @req FR:cli-clean/apply.non-force
 * @req FR:cli-clean/apply.in-use
 * @req FR:cli-clean/apply.branch
 * @req FR:cli-clean/apply.prune
 * @req FR:cli-clean/apply.continue
 * @req FR:cli-clean/apply.primary
 */
export function applyRemovals(rows: InventoryRow[], opts: ApplyOptions = {}): ApplyResult[] {
  const exec = opts.exec ?? realExec;
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const results: ApplyResult[] = [];
  const pruneRepos = new Set<string>();
  for (const r of rows) {
    if (classifyRow(r) !== 'candidate') {continue;}
    const base = { folder: r.folder, branch: r.branch };
    const primary = rows.find((p) => p.primary && p.repo === r.repo);
    if (!primary) {
      results.push({ ...base, status: 'skipped', reason: 'primary clone not found' });
      continue;
    }
    const rel = path.relative(r.folder, cwd);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      results.push({ ...base, status: 'skipped', reason: 'contains current directory' });
      continue;
    }
    try {
      const dirty = exec.git(r.folder, ['status', '--porcelain']);
      let ahead = '0';
      try { ahead = exec.git(r.folder, UNPUSHED_ARGS); } catch { ahead = 'x'; }
      if (dirty || ahead === 'x' || parseInt(ahead, 10) > 0) {
        results.push({ ...base, status: 'skipped', reason: 'no longer clean' });
        continue;
      }
      exec.git(primary.folder, ['worktree', 'remove', r.folder]);
    } catch (e) {
      results.push({ ...base, status: 'failed', reason: e instanceof Error ? e.message : String(e) });
      continue;
    }
    pruneRepos.add(primary.folder);
    results.push({ ...base, status: 'removed', reason: 'worktree removed; branch kept' });
  }
  for (const dir of pruneRepos) {
    try { exec.git(dir, ['worktree', 'prune']); } catch { /* best effort */ }
  }
  return results;
}

export interface ConfirmOptions {
  yes: boolean;
  interactive: boolean;
  count: number;
  ask: (question: string) => Promise<boolean>;
}

/**
 * @req FR:cli-clean/apply.confirm
 * @req FR:cli-clean/apply.confirm.non-interactive
 */
export async function confirmApply(o: ConfirmOptions): Promise<boolean> {
  if (o.yes) {return true;}
  if (!o.interactive) {
    throw new CatalystError(
      'clean: confirmation required but input is not interactive; pass --yes',
      'CleanConfirmRequired', 'Re-run with --yes to remove without a prompt.'
    );
  }
  return o.ask(`Remove ${o.count} worktree(s)?`);
}

export const realExec: Exec = {
  git: (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(),
  gh: (cwd, args) => execFileSync('gh', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(),
};

export const realFs: Fs = {
  readdir: (d) => fs.readdirSync(d),
  isGitRoot: (d) => fs.existsSync(path.join(d, '.git', 'HEAD')),
};

function repoSlug(url: string): string {
  const m = url.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?$/);
  return m ? m[1] : url;
}

export interface CollectOptions {
  root: string;
  repos?: string;
  exec?: Exec;
  fs?: Fs;
}

/**
 * Scan root for primary clones and list their worktrees. Read-only.
 * @req FR:cli-clean/inventory.discover
 * @req FR:cli-clean/inventory.git-state
 * @req FR:cli-clean/inventory.pr-state
 * @req FR:cli-clean/inventory.degraded
 */
export function collectInventory(opts: CollectOptions): { rows: InventoryRow[]; warnings: string[] } {
  const exec = opts.exec ?? realExec;
  const f = opts.fs ?? realFs;
  const rows: InventoryRow[] = [];
  const warnings: string[] = [];
  let ghOk = true;
  const safe = (fn: () => string, dflt = ''): string => {
    try { return fn(); } catch { return dflt; }
  };

  let names: string[];
  try {
    names = f.readdir(opts.root).sort();
  } catch {
    throw new CatalystError(
      `clean: cannot read root folder ${opts.root}`, 'CleanRootUnreadable', 'Pass an existing folder with --root.'
    );
  }
  const seen = new Set<string>();
  for (const name of names) {
    const dir = path.join(opts.root, name);
    if (!f.isGitRoot(dir)) {continue;}
    const slug = repoSlug(safe(() => exec.git(dir, ['remote', 'get-url', 'origin']), name));
    if (opts.repos && !slug.toLowerCase().includes(opts.repos.toLowerCase())) {continue;}

    const wts = parseWorktreePorcelain(safe(() => exec.git(dir, ['worktree', 'list', '--porcelain'])));
    let prs: { number: number; state: PrState; headRefName: string; headRefOid: string }[] | null = null;
    if (ghOk) {
      try {
        prs = JSON.parse(
          exec.gh(dir, ['pr', 'list', '--state', 'all', '--json', 'number,state,headRefName,headRefOid', '--limit', '1000']) || '[]'
        );
      } catch {
        ghOk = false;
        warnings.push('gh unavailable or unauthenticated; PR state left blank');
      }
    }
    for (const wt of wts) {
      if (seen.has(wt.path)) {continue;}
      seen.add(wt.path);
      const status = safe(() => exec.git(wt.path, ['status', '--porcelain']));
      const uncommitted = status ? status.split('\n').filter(Boolean).length : 0;
      const ahead = safe(() => exec.git(wt.path, UNPUSHED_ARGS), 'x');
      let pr = '';
      let prState: PrState = '';
      if (prs) {
        const oid = safe(() => exec.git(wt.path, ['rev-parse', 'HEAD']));
        const hit = prs.find((p) => (wt.branch !== 'HEAD' && p.headRefName === wt.branch) || (oid && p.headRefOid === oid));
        if (hit) { pr = String(hit.number); prState = hit.state; }
      }
      rows.push({
        repo: slug,
        primary: wt.primary,
        type: wt.primary ? 'clone' : 'worktree',
        branch: wt.branch,
        folder: wt.path,
        pr,
        prState,
        uncommitted,
        unpushed: ahead === 'x' ? null : parseInt(ahead, 10),
        lastCommit: safe(() => exec.git(wt.path, ['log', '-1', '--format=%cs'])),
      });
    }
  }
  return { rows, warnings };
}

/** Folder size in bytes via `du -sk` (read-only). */
export function folderSize(dir: string): number {
  try {
    const out = execFileSync('du', ['-sk', dir], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
    return parseInt(out.split('\t')[0], 10) * 1024;
  } catch {
    return 0;
  }
}
