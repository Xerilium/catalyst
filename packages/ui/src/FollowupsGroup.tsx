/**
 * The board group `Follow-ups`: one row for each follow-up that waits for the owner, with the source PR, the repo, and the title.
 * @req FR:reactor/followups/list.group
 */
import { useContext } from 'react';
import type { GroupId } from '@xerilium/catalyst-queue/schema';
import { Link } from './genesis';
import { FollowupLine, FollowupsContext, prUrl } from './followups';
import { linkOpen, type Open } from './links';
import { GroupSection } from './rows';
import { S, t } from './strings';

/** The id of the group in the saved open state. */
export const FOLLOWUPS_GROUP = 'followups' as GroupId;

export function FollowupsGroup({ isOpen, onToggle, open }: { isOpen: boolean; onToggle: () => void; open: Open }) {
  const api = useContext(FollowupsContext);
  const waiting = api?.items.filter((f) => f.state === 'waiting') ?? [];
  if (!api || !waiting.length) return null;
  return (
    <GroupSection id={FOLLOWUPS_GROUP} title={S.fuTitle} desc={S.fuGroupInfo} count={waiting.length} isOpen={isOpen} onToggle={onToggle}>
      {waiting.map((f) => {
        const src = f.sources[0];
        const link = src ? prUrl(src.pr) : undefined;
        return (
          <li key={f.id} className="rx-row rx-fur" data-key={src?.pr}>
            <ul className="rx-fus"><FollowupLine f={f} api={api} open={open} from={src && link ? <Link href={link} {...linkOpen(link, open)}>{t('fuFrom', { pr: src.pr })}</Link> : undefined} /></ul>
          </li>
        );
      })}
    </GroupSection>
  );
}
