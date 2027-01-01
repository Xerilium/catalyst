/**
 * The agent commands of a repo that is not a Catalyst repo: the owner's own Sweep, Review, Update, and Loop, and the generic guidance Reactor runs when one is empty.
 */

/** The key that holds the commands of every repo, as JSON text: `{ "owner/repo": { "sweep": "", "review": "", "update": "" } }`. @req FR:reactor/actions/dispatch.command.repo */
export const REPO_COMMANDS_KEY = 'queue.repo-commands';

export type CommandStep = 'sweep' | 'review' | 'update' | 'loop';
export type RepoCommands = Partial<Record<CommandStep, string>>;
export const COMMAND_STEPS: CommandStep[] = ['sweep', 'review', 'update', 'loop'];
/** The most rounds the guidance of a Loop allows. */
export const LOOP_ROUNDS = 5;

/**
 * The generic guidance, bundled as data. Nothing reads it from a path at run time.
 * Source: the review and update steps of a PR sweep worker for a non-Catalyst repo.
 * @req FR:reactor/actions/dispatch.command.fallback
 */
/** How a run without Catalyst marks its comments and closes threads, so it acts like one with it. */
const TAG = 'start each GitHub comment with ⚛️ [Catalyst][your AI tool]';
const THREADS = 'push a fix before you resolve its thread, resolve each thread your reply settles, and leave open only a question or a hold';

export const FALLBACK = {
  source: 'The review and update steps of a PR sweep worker',
  review: `/pr-review autonomous, escalate anything that changes UX/API or product quality; ${TAG}`,
  update: "/pr-update autonomous, validate feedback, don't guess; research-analyze-act unbiased in best interest of {repo} users; escalate anything that changes UX/API or risks negative impact to product quality for human review; " + TAG + '; ' + THREADS,
  /** What Reactor changed so the guidance fits any repo and names the PR. */
  adapted: ['"own PR" is read as a PR the signed-in owner authored', '{pr} is added after the command name', 'the comment tag and the thread rule are added at the end'],
};

/** The PR commands a repo has, as the name to run for each step: its own setting, else an installed one such as `/pr-review`. Absent means the agent does the step. */
export interface PrCommands { review?: string; update?: string }

/**
 * The guidance of a Loop for a repo with no loop command and no Catalyst: rounds of review and update.
 * Each step is one snippet: a step with a command runs it, and a step with none is done by the agent, so the text never names a command the repo lacks.
 * It adds no merge and no label. Reactor asks for the final line and the questions in its own prompt too.
 * @req FR:reactor/actions/dispatch.command.loop
 */
const STEP = {
  review: (cmd?: string) => (cmd ? `Review it with ${cmd}` : 'Review the diff yourself for correctness, tests, and UX or API impact'),
  update: (cmd?: string) => (cmd ? `Fix the real findings, and answer the review threads, with ${cmd}` : 'Fix the real findings yourself: Edit, commit, and push to the PR branch, then answer the review threads'),
};
export function fallbackLoop(own?: RepoCommands, has?: PrCommands): string {
  const review = own?.review || has?.review;
  const update = own?.update || has?.update;
  return `Run rounds on PR {pr} of {repo} until clean, at most ${LOOP_ROUNDS} rounds. Each round: 1) ${STEP.review(review)}. 2) ${STEP.update(update)}. 3) Wait for the checks and fix each failure. Stop when a round finds nothing new, the checks pass, and no thread is open. In each round, ${THREADS}; ${TAG}. Never merge and never add or remove a label. Escalate anything that changes UX or API or product quality with a REACTOR-QUESTION line. End with one final line: REACTOR-LOOP: clean | dirty | escalated.`;
}

/** The default command of a step, with `{pr}` and `{repo}` left in, for a placeholder. */
export function fallbackCommand(step: 'review' | 'update' | 'loop'): string {
  if (step === 'loop') return fallbackLoop();
  const text = FALLBACK[step];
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
export function otherCommand(step: CommandStep, authored: boolean, own: RepoCommands | undefined, has?: PrCommands): string {
  if (step === 'sweep') return own?.sweep || otherCommand(authored ? 'update' : 'review', authored, own, has);
  if (step === 'loop') return own?.loop || fallbackLoop(own, has);
  return own?.[step] || fallbackCommand(step);
}
