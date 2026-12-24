/**
 * Puts `detail.tori` on the rows of the PRs that Tori works on, for the cause line of a row.
 * @req FR:reactor/tori/rows.cause
 */
import type { QueueList } from '@xerilium/catalyst-queue/schema';

export interface RowTori { state: 'fixing' | 'watching'; since: string; what: string }
let source: () => Record<string, RowTori> = () => ({});
/** Sets where the rows read the work of Tori. */
export const setToriSource = (fn: () => Record<string, RowTori>): void => { source = fn; };

export function withTori(list: QueueList): QueueList {
  const m = source();
  if (!Object.keys(m).length) return list;
  return { ...list, rows: list.rows.map((r) => { const t = m[`${r.repo}#${r.number}`]; return t ? { ...r, detail: { ...(r.detail ?? {}), tori: t } } : r; }) } as QueueList;
}
