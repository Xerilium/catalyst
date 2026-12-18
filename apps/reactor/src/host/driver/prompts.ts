/**
 * The choices of a setup prompt as setting changes: run one PR, the repo, its collection, or all repos on this Mac.
 */
import { RUN_IN_COLLECTIONS, RUN_IN_PRS, RUN_IN_REPOS, runInPairs, setRunIn } from './executor-cloud';
import type { Prompt, PromptChoiceId } from './types';

export const PROMPT_CHOICES: PromptChoiceId[] = ['setup', 'local-pr', 'local-repo', 'local-collection', 'local-all'];

/** Removes each `cloud` entry of a map setting whose name passes `match`. */
const dropCloud = (s: string | undefined, match: (name: string) => boolean): string => {
  let out = s ?? '';
  for (const [name, place] of Object.entries(runInPairs(s))) if (place === 'cloud' && match(name)) out = setRunIn(out, name, undefined);
  return out;
};

/**
 * The settings a place choice saves, so the held work runs on this Mac. A wider choice also drops the `cloud` entries under it,
 * because a more specific setting wins (`FR:cloud.choose`). Answers undefined for `setup`, which saves nothing.
 * @req FR:reactor/sweep-driver/cloud.hold.choices
 */
export function choicePatch(values: Record<string, string>, p: Pick<Prompt, 'repo' | 'collection' | 'keys'>, choice: PromptChoiceId, key?: string): Record<string, string> | undefined {
  const repo = p.repo.toLowerCase();
  const ofRepo = (name: string) => name === repo || name.startsWith(`${repo}#`);
  if (choice === 'setup') return undefined;
  if (choice === 'local-pr') {
    const keys = key && p.keys.some((k) => k.toLowerCase() === key.toLowerCase()) ? [key] : p.keys;
    return { [RUN_IN_PRS]: keys.reduce((s, k) => setRunIn(s, k, 'local'), values[RUN_IN_PRS] ?? '') };
  }
  if (choice === 'local-repo') return { [RUN_IN_REPOS]: setRunIn(values[RUN_IN_REPOS], p.repo, 'local'), [RUN_IN_PRS]: dropCloud(values[RUN_IN_PRS], ofRepo) };
  if (choice === 'local-collection' && p.collection) {
    return { [RUN_IN_COLLECTIONS]: setRunIn(values[RUN_IN_COLLECTIONS], p.collection, 'local'), [RUN_IN_REPOS]: dropCloud(values[RUN_IN_REPOS], (n) => n === repo), [RUN_IN_PRS]: dropCloud(values[RUN_IN_PRS], ofRepo) };
  }
  if (choice === 'local-all') {
    const all = () => true;
    return { 'queue.agent.runIn': 'local', [RUN_IN_REPOS]: dropCloud(values[RUN_IN_REPOS], all), [RUN_IN_COLLECTIONS]: dropCloud(values[RUN_IN_COLLECTIONS], all), [RUN_IN_PRS]: dropCloud(values[RUN_IN_PRS], all) };
  }
  return undefined;
}
