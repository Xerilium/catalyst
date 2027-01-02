/** The matches of a search that the view does not show, and the offer for a hidden number. */
import { useState, type ReactNode } from 'react';
import { Button, Open16Regular } from './genesis';
import { GroupSection } from './rows';
import { S, t } from './strings';
import { prName } from './board';
import type { GroupId } from '@xerilium/catalyst-queue/schema';

type Open = (url: string, options?: { external?: boolean }) => void;

/**
 * A group like any other: its header, then the ordinary rows of the matches.
 * @req FR:reactor/board-page/filter.search.outside
 * @req FR:reactor/board-page/look.consistent
 */
export function OutsideMatches({ count, hidden, open, children }: { count: number; hidden: { repo: string; number: number; url: string }[]; open: Open; children: ReactNode }) {
  const [shut, setShut] = useState(false);
  if (!count && !hidden.length) return null;
  return (
    <div className="rx-outside" data-testid="other-matches">
      {count > 0 && (
        <GroupSection id={'outside' as GroupId} title={S.otherMatches} count={count} noInfo needs={false} isOpen={!shut} onToggle={() => setShut((x) => !x)}>{children}</GroupSection>
      )}
      {hidden.map((h) => <Button key={h.url} size="small" icon={<Open16Regular />} onClick={() => open(h.url, { external: true })}>{t('openHidden', { pr: prName(h.repo, h.number) })}</Button>)}
    </div>
  );
}
