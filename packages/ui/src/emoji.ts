/**
 * The default icon of a repo, and the emoji of a PR type.
 */

import { TYPE_EMOJI as QUEUE_TYPE_EMOJI, type RowType } from '@xerilium/catalyst-queue/schema';
import { FLUENT_PREFIX } from './icons';

const REPO_ICONS = ['Cube', 'Box', 'Code', 'Database', 'Server', 'Cloud', 'Rocket', 'Beaker', 'PuzzlePiece', 'Flash', 'Layer', 'Apps', 'Bug', 'Flow', 'Globe', 'BranchFork'];

/**
 * A fixed Fluent icon for each repo: the same repo always gets the same one.
 * @req FR:reactor/board-page/open.rows.fields
 */
export function repoIcon(repo: string): string {
  let h = 0;
  for (const c of repo) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `${FLUENT_PREFIX}${REPO_ICONS[h % REPO_ICONS.length]!}`;
}

/**
 * The emoji of each PR type: one table, owned by the queue.
 * @req FR:reactor/board-page/open.rows.type
 */
export const TYPE_EMOJI: Record<RowType, string> = QUEUE_TYPE_EMOJI;
