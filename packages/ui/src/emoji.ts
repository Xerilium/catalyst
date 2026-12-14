/**
 * The emoji of a repo and of a PR type.
 */

import { TYPE_EMOJI as QUEUE_TYPE_EMOJI, type RowType } from '@xerilium/catalyst-queue/schema';

/** No digits: a keycap would read as a count in a chip. */
const REPO_EMOJI = ['⚛️', '💎', '🌈', '📚', '🧬', '🏁', '🔌', '🌊', '🏥', '📈', '🎯', '💰', '📝', '🚀', '🧪', '🔭', '🛰️', '🧭', '🔧', '🌿'];

/**
 * A fixed emoji for each repo: the same repo always gets the same one.
 * @req FR:reactor/board-page/open.rows.fields
 */
export function repoEmoji(repo: string): string {
  let h = 0;
  for (const c of repo) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return REPO_EMOJI[h % REPO_EMOJI.length]!;
}

/**
 * The emoji of each PR type: one table, owned by the queue.
 * @req FR:reactor/board-page/open.rows.type
 */
export const TYPE_EMOJI: Record<RowType, string> = QUEUE_TYPE_EMOJI;
