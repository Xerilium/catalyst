/**
 * The follow-ups that wait for the owner, as rows of the board group Needs decision, under the sub-group Follow-ups: the source PR, the repo, and the title.
 * @req FR:reactor/followups/list.group
 */
import { useContext } from 'react';
import type { Followup } from '@xerilium/catalyst-queue/followups';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Link } from './genesis';
import { FollowupLine, FollowupsContext, prUrl } from './followups';
import { linkOpen, type Open } from './links';
import { S, t } from './strings';

/** A board row that stands for one follow-up, so the counts and the filters treat it as any row of Needs decision. */
export type FollowupRow = QueueRow & { followup: Followup };

export const isFollowupRow = (r: QueueRow): r is FollowupRow => 'followup' in r && !!(r as FollowupRow).followup;

/** The rows of the follow-ups that wait, in the repo and the collection of their source PR. */
export function followupRows(items: Followup[] | undefined, rows: QueueRow[]): FollowupRow[] {
  const collection = new Map(rows.map((r) => [r.repo, r.collection] as const));
  return (items ?? []).filter((f) => f.state === 'waiting').map((f) => {
    const repo = f.sources[0]?.pr.split('#')[0] ?? f.repo;
    return { repo, number: 0, group: 'decision', title: f.title, url: '', collection: collection.get(repo) ?? collection.get(f.repo) ?? '', followup: f } as unknown as FollowupRow;
  });
}

/** The sub-group heading and the rows of the follow-ups, inside the list of Needs decision. */
export function FollowupItems({ rows, open }: { rows: FollowupRow[]; open: Open }) {
  const api = useContext(FollowupsContext);
  if (!api || !rows.length) return null;
  return (
    <>
      <li className="rx-fuh" role="presentation"><span>{S.fuTitle}</span><span className="rx-gc">{rows.length}</span></li>
      {rows.map(({ followup: f }) => {
        const src = f.sources[0];
        const link = src ? prUrl(src.pr) : undefined;
        return (
          <li key={f.id} className="rx-row rx-fur" data-key={src?.pr}>
            <ul className="rx-fus"><FollowupLine f={f} api={api} open={open} from={src && link ? <Link href={link} {...linkOpen(link, open)}>{t('fuFrom', { pr: src.pr })}</Link> : undefined} /></ul>
          </li>
        );
      })}
    </>
  );
}
