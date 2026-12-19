/**
 * PR prep before any AI: a PR branch that pins an older @xerilium/catalyst than the default branch is rebased onto the default branch,
 * so the sweep reads current line numbers and the install gets the current Catalyst. A conflict is aborted and escalated with its file list.
 * The rebase comes BEFORE the sweep or the status check, and the install comes after it.
 * @req FR:reactor/sweep-driver/prep
 */
export type PrepExec = (cmd: string, args: string[], o: { cwd: string }) => Promise<{ code: number; out: string }>;

export interface PrepResult { rebased: boolean; pushed?: boolean; /** A plain reason the run must not go on, with the conflict files. */ error?: string; conflicts?: string[]; note?: string }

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
  /** The default branch of the repo. */
  base: string;
  /** The head branch of the PR on GitHub. */
  head: string;
  /** True when the PR branch is in the repo itself, the owner's own, and the repo allows a push to it. */
  canPush: boolean;
  /** The friendly name of the PR, for the messages. */
  label: string;
  exec: PrepExec;
  /** The package.json of the PR branch, from the worktree. */
  branchPackage: string | undefined;
}

export async function prepareBranch(i: PrepInput): Promise<PrepResult> {
  const git = (...a: string[]) => i.exec('git', ['-C', i.dir, ...a], { cwd: i.dir });
  const mine = versionOf(catalystPin(i.branchPackage));
  if (!mine) return { rebased: false };
  const fetched = await git('fetch', '--quiet', 'origin', i.base);
  if (fetched.code !== 0) return { rebased: false };
  const theirs = versionOf(catalystPin((await git('show', `origin/${i.base}:package.json`)).out));
  if (!theirs || !older(mine, theirs)) return { rebased: false };
  const r = await git('rebase', `origin/${i.base}`);
  if (r.code !== 0) {
    const files = (await git('diff', '--name-only', '--diff-filter=U')).out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    await git('rebase', '--abort');
    return { rebased: false, conflicts: files, error: `Reactor could not rebase ${i.label} onto ${i.base}: ${files.length ? `conflicts in ${files.join(', ')}` : 'the rebase failed'}. Resolve them, then Reactor runs again.` };
  }
  // The push of the PR's own branch only, with a lease, and only when the repo allows it. @req FR:reactor/sweep-driver/prep.push
  if (!i.canPush) return { rebased: true, pushed: false, note: `Rebased ${i.label} onto ${i.base} in the working folder only, because the repo does not allow a push to its branch.` };
  const p = await git('push', '--force-with-lease', 'origin', `HEAD:${i.head}`);
  return p.code === 0 ? { rebased: true, pushed: true } : { rebased: true, pushed: false, note: `Rebased ${i.label} onto ${i.base} in the working folder, but the push of the branch failed.` };
}
