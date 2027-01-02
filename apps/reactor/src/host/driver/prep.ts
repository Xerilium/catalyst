/**
 * PR prep before any AI: a PR branch that pins an older @xerilium/catalyst than the default branch is rebased onto the default branch,
 * so the sweep reads current line numbers and the install gets the current Catalyst. A conflict is aborted and escalated with its file list.
 * The rebase comes BEFORE the sweep or the status check, and the install comes after it.
 * @req FR:reactor/sweep-driver/prep
 */
/** At most three files by name, then how many more, so no text ends mid-name. @req FR:reactor/sweep-driver/prep.resolve.text */
export const filesText = (files: string[]): string => (files.length > 3 ? `${files.slice(0, 3).join(', ')}, +${files.length - 3} more` : files.join(', '));

export type PrepExec = (cmd: string, args: string[], o: { cwd: string }) => Promise<{ code: number; out: string }>;

export interface PrepResult { /** The pin of the branch when it is older than the default branch and was not rebased: `catalyst pr` needs 0.4 or later. @req FR:reactor/sweep-driver/prep.oldpin */ oldPin?: string; rebased: boolean; pushed?: boolean; /** A plain reason the run must not go on, with the conflict files. */ error?: string; conflicts?: string[]; note?: string }

/** The first `x.y.z` of a version or a range, as numbers. */
export const versionOf = (spec: string | undefined): [number, number, number] | undefined => {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(spec ?? '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
};
/** True when `a` is an older version than `b`. */
export const older = (a: [number, number, number], b: [number, number, number]): boolean => a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];

/** The @xerilium/catalyst range a package.json asks for. */
export function catalystPin(packageJson: string | undefined): string | undefined {
  try {
    const p = JSON.parse(packageJson ?? '{}') as Record<string, Record<string, string> | undefined>;
    return p.devDependencies?.['@xerilium/catalyst'] ?? p.dependencies?.['@xerilium/catalyst'];
  } catch { return undefined; }
}

export interface PrepInput {
  dir: string;
  /** The base branch of the PR. */
  base: string;
  /** The default branch of the repo; the pin of the branch is compared with its pin, whatever the base of the PR is. @req FR:reactor/sweep-driver/prep.oldpin */
  defaultBranch?: string;
  /** The head branch of the PR on GitHub. */
  head: string;
  /** True when the PR branch is in the repo itself, the owner's own, and the repo allows a push to it. */
  canPush: boolean;
  /** The friendly name of the PR, for the messages. */
  label: string;
  /** A run that only reads the state: it never rebases. @req FR:reactor/sweep-driver/status.run */
  readOnly?: boolean;
  exec: PrepExec;
  /** The package.json of the PR branch, from the worktree. */
  branchPackage: string | undefined;
}

// @req FR:reactor/sweep-driver/prep.conflict
export async function prepareBranch(i: PrepInput): Promise<PrepResult> {
  const git = (...a: string[]) => i.exec('git', ['-C', i.dir, ...a], { cwd: i.dir });
  const mine = versionOf(catalystPin(i.branchPackage));
  if (!mine) return { rebased: false };
  const def = i.defaultBranch ?? i.base;
  const fetched = await git('fetch', '--quiet', 'origin', def === i.base ? i.base : `${def}`);
  if (fetched.code !== 0) return { rebased: false };
  const theirs = versionOf(catalystPin((await git('show', `origin/${def}:package.json`)).out));
  if (!theirs || !older(mine, theirs)) return { rebased: false };
  // A PR stacked on another branch is not rebased onto the default branch: that would pull in the whole stack. @req FR:reactor/sweep-driver/prep.oldpin
  if (def !== i.base) return { rebased: false, oldPin: mine.join('.') };
  if (i.readOnly) return { rebased: false };
  const r = await git('rebase', `origin/${i.base}`);
  if (r.code !== 0) {
    const files = (await git('diff', '--name-only', '--diff-filter=U')).out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    await git('rebase', '--abort');
    return { rebased: false, conflicts: files, error: `Reactor could not rebase ${i.label} onto ${i.base}: ${files.length ? `conflicts in ${filesText(files)}` : 'the rebase failed'}. An AI session resolves them.` };
  }
  // The push of the PR's own branch only, with a lease, and only when the repo allows it. @req FR:reactor/sweep-driver/prep.push
  if (!i.canPush) return { rebased: true, pushed: false, note: `Rebased ${i.label} onto ${i.base} in the working folder only, because the repo does not allow a push to its branch.` };
  const p = await git('push', '--force-with-lease', 'origin', `HEAD:${i.head}`);
  return p.code === 0 ? { rebased: true, pushed: true } : { rebased: true, pushed: false, note: `Rebased ${i.label} onto ${i.base} in the working folder, but the push of the branch failed.` };
}

export interface VerifyInput { dir: string; base: string; head: string; canPush: boolean; label: string; exec: PrepExec }
export type Verified = { ok: true; pushed: boolean } | { ok: false; error: string; conflicts?: string[] };

/**
 * The check of a resolve run: the folder has no unsaved change, a fresh rebase of the branch onto the base is clean, and, when the repo allows it, the result is pushed with a lease.
 * Without a push the folder keeps the resolved branch for the rerun.
 * @req FR:reactor/sweep-driver/prep.resolve.verify
 */
export async function verifyResolved(i: VerifyInput): Promise<Verified> {
  const git = (...a: string[]) => i.exec('git', ['-C', i.dir, ...a], { cwd: i.dir });
  if ((await git('status', '--porcelain')).out.trim()) return { ok: false, error: `The working folder of ${i.label} still has uncommitted changes after the resolve run.` };
  if ((await git('fetch', '--quiet', 'origin', i.base)).code !== 0) return { ok: false, error: `Reactor could not read ${i.base} to check the rebase of ${i.label}.` };
  const r = await git('rebase', `origin/${i.base}`);
  if (r.code !== 0) {
    const files = (await git('diff', '--name-only', '--diff-filter=U')).out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    await git('rebase', '--abort');
    return { ok: false, error: `Rebase of ${i.label} onto ${i.base} still conflicts${files.length ? ` in ${filesText(files)}` : ''} after the resolve run.`, conflicts: files };
  }
  if (!i.canPush) return { ok: true, pushed: false };
  const p = await git('push', '--force-with-lease', 'origin', `HEAD:${i.head}`);
  return p.code === 0 ? { ok: true, pushed: true } : { ok: false, error: `The push of the resolved branch of ${i.label} failed.` };
}
