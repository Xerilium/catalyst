/**
 * The suggestions that GitHub facts alone give, as rows of `Suggested tasks` in Needs decision. Each points at GitHub and can be dismissed.
 * They have no question set and no walk in Focus, so no agent and no chat reads them.
 * @req FR:reactor/followups/facts.show
 */
import { useCallback, useEffect, useState } from 'react';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import type { Suggestion } from '@xerilium/catalyst-queue/suggestions';
import { utcDateText } from './format';
import { Button, Link } from './genesis';
import type { QueueHost } from './host';
import { linkOpen, type Open } from './links';
import { S, t } from './strings';
import './followups.css';

/** How often the list is read again while the page is open. */
const POLL_MS = 60_000;

/** A board row that stands for one suggestion. */
export type SuggestionRow = QueueRow & { suggestion: Suggestion };

export const isSuggestionRow = (r: QueueRow): r is SuggestionRow => 'suggestion' in r && !!(r as SuggestionRow).suggestion;

const day = (d: string | undefined): string => (d ? `${utcDateText(d)}, ${d.slice(0, 4)}` : '');

export function suggestionText(s: Suggestion): string {
  const name = s.milestone ?? '';
  if (s.type === 'overdue') return t('sugOverdue', { name, date: day(s.dueOn) });
  if (s.type === 'order') return t('sugOrder', { name, date: day(s.dueOn), other: s.other ?? '', otherDate: day(s.otherDueOn) });
  return t('sugUndated', { name });
}

export function suggestionRows(items: readonly Suggestion[], rows: QueueRow[]): SuggestionRow[] {
  const collection = new Map(rows.map((r) => [r.repo.toLowerCase(), r.collection] as const));
  return items.map((s) => ({ repo: s.repo, number: 0, group: 'decision', title: suggestionText(s), url: s.url, collection: collection.get(s.repo.toLowerCase()) ?? '', detail: { subject: suggestionText(s) }, suggestion: s }) as unknown as SuggestionRow);
}

/** The suggestions of the host, read on a change of the queue and on a slow poll. */
export function useSuggestions(host: QueueHost): { items: Suggestion[]; dismiss(id: string): void } {
  const [items, setItems] = useState<Suggestion[]>([]);
  const refresh = useCallback(() => { void host.suggestions?.().then(setItems, () => undefined); }, [host]);
  useEffect(() => {
    if (!host.suggestions) return undefined;
    refresh();
    const off = host.subscribe(refresh);
    const id = setInterval(refresh, POLL_MS);
    return () => { off(); clearInterval(id); };
  }, [host, refresh]);
  // The row leaves at once; a failed save brings it back with the next read. @req FR:reactor/followups/facts.dismiss
  const dismiss = useCallback((id: string) => {
    setItems((all) => all.filter((s) => s.id !== id));
    void host.dismissSuggestion?.(id).then(refresh, refresh);
  }, [host, refresh]);
  return { items, dismiss };
}

/** One suggestion. @req FR:reactor/followups/facts.show */
export function SuggestionRowItem({ row, open, onDismiss }: { row: SuggestionRow; open: Open; onDismiss: (id: string) => void }) {
  const s = row.suggestion;
  return (
    <li className="rx-row rx-fur" data-testid="suggestion">
      <div className="rx-fu">
        <div className="rx-fu-head">
          <span className="rx-fu-title">{row.title}</span>
          <span className="rx-fu-meta">{s.repo}</span>
        </div>
        <div className="rx-fu-acts">
          <Link href={s.url} {...linkOpen(s.url, open)}>{S.sugOpenMilestone}</Link>
          <Button size="small" appearance="subtle" onClick={() => onDismiss(s.id)}>{S.fuDismiss}</Button>
        </div>
      </div>
    </li>
  );
}
