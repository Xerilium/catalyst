/**
 * The agent commands of a repo that is not a Catalyst repo: the owner's own Sweep, Review, and Update, and the generic guidance Reactor runs when one is empty.
 */

/** The key that holds the commands of every repo, as JSON text: `{ "owner/repo": { "sweep": "", "review": "", "update": "" } }`. @req FR:reactor/actions/dispatch.command.repo */
export const REPO_COMMANDS_KEY = 'queue.repo-commands';

export type CommandStep = 'sweep' | 'review' | 'update';
export type RepoCommands = Partial<Record<CommandStep, string>>;
export const COMMAND_STEPS: CommandStep[] = ['sweep', 'review', 'update'];

/**
 * The generic guidance, bundled as data. Nothing reads it from a path at run time.
 * Source: the sweep worker for a non-Catalyst repo of the owner's own PR sweep (`.claude/commands/sweep-ftk.md`, steps 2 and 3 and the line `Per PR by author`), kept word for word.
 * @req FR:reactor/actions/dispatch.command.fallback
 */
export const FALLBACK = {
  source: 'sweep-ftk.md of the owner PR sweep workers: "Per PR by author", Run step 2 (Review), Run step 3 (Update)',
  review: '/pr-review autonomous, escalate anything that changes UX/API or product quality',
  update: "/pr-update autonomous, validate feedback, don't guess; research-analyze-act unbiased in best interest of FinOps toolkit users; escalate anything that changes UX/API or risks negative impact to product quality for human review",
  /** What Reactor changed so the guidance fits any repo and names the PR. */
  adapted: ['"own PR" is read as a PR the signed-in owner authored', '"FinOps toolkit users" becomes "{repo} users"', '{pr} is added after the command name'],
};

/** The default command of a step, with `{pr}` and `{repo}` left in, for a placeholder. */
export function fallbackCommand(step: 'review' | 'update'): string {
  const text = FALLBACK[step].replace('FinOps toolkit users', '{repo} users');
  const space = text.indexOf(' ');
  return `${text.slice(0, space)} {pr}${text.slice(space)}`;
}

/** The commands of every repo. A repo name is lower case; bad text or a bad entry is left out. */
export function parseRepoCommands(text: string | undefined): Record<string, RepoCommands> {
  let x: unknown;
  try { x = JSON.parse(text || '{}'); } catch { return {}; }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {};
  const out: Record<string, RepoCommands> = {};
  for (const [repo, v] of Object.entries(x as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const c: RepoCommands = {};
    for (const s of COMMAND_STEPS) { const t = (v as Record<string, unknown>)[s]; if (typeof t === 'string' && t.trim()) c[s] = t.trim(); }
    if (Object.keys(c).length) out[repo.toLowerCase()] = c;
  }
  return out;
}

/** The JSON text of the commands, without an empty field or an empty repo. */
export function stringifyRepoCommands(map: Record<string, RepoCommands>): string {
  const out: Record<string, RepoCommands> = {};
  for (const [repo, c] of Object.entries(map)) {
    const keep: RepoCommands = {};
    for (const s of COMMAND_STEPS) if (c[s]?.trim()) keep[s] = c[s]!.trim();
    if (Object.keys(keep).length) out[repo] = keep;
  }
  return Object.keys(out).length ? JSON.stringify(out) : '';
}

/**
 * The command of a step for a repo that is not a Catalyst repo: the owner's own, else the bundled guidance.
 * An empty Sweep runs Update on an authored PR and Review on any other.
 * @req FR:reactor/actions/dispatch.command.sweep
 * @req FR:reactor/actions/dispatch.command.fallback
 */
export function otherCommand(step: CommandStep, authored: boolean, own: RepoCommands | undefined): string {
  if (step === 'sweep') return own?.sweep || otherCommand(authored ? 'update' : 'review', authored, own);
  return own?.[step] || fallbackCommand(step);
}
