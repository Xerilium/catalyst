/**
 * The Focus card of a suggested task: it is no PR, so it has no number, no agent, and no PR facts.
 * @req FR:reactor/focus/card.task
 */
import type { ReactNode } from 'react';
import { useDecisions } from '../decisionPanel';
import { Disclosure } from '../disclosure';
import type { FollowupRow } from '../FollowupsGroup';
import { Button, Link } from '../genesis';
import type { InterviewItem } from '../interview';
import { linkOpen, type Open } from '../links';
import { repoName } from '../board';
import { S } from '../strings';
import { plain } from './plain';

export function TaskCard({ row, item, open, onDone, extra }: { row: FollowupRow; item?: InterviewItem; open: Open; onDone: (answer: string) => void; extra: ReactNode }) {
  const api = useDecisions();
  const f = row.followup;
  const q = item?.set.questions[0];
  const answer = (label: string) => { if (item && q) void api?.submit(item.set, [{ question: q.id, options: [label] }], false, item.prKey).then((err) => { if (!err) onDone(label); }); };
  return (
    <>
      <div className="rx-fo-refline">
        <Link className="rx-fo-ref" data-testid="focus-ref" href={row.url} {...linkOpen(row.url, open)}>{repoName(row.repo)}</Link>
        <span className="rx-fo-ms">{S.taskLabel}</span>
      </div>
      <h2 className="rx-fo-title" data-testid="focus-title" tabIndex={-1}>{plain(f.title)}</h2>
      {f.brief && <p className="rx-fo-brief rx-fo-summary" data-testid="focus-summary">{plain(f.brief)}</p>}
      {f.brief && <Disclosure label={S.details} className="rx-fo-det"><p className="rx-fu-brief">{f.brief}</p></Disclosure>}
      <div className="rx-fo-acts" role="group" aria-label={S.focusActions}>
        <Button appearance="primary" size="large" data-primary data-testid="focus-primary" onClick={() => answer(q?.options[0]?.label ?? '')}>{S.fuStart}</Button>
        <Button appearance="secondary" size="small" onClick={() => answer(S.fuDismiss)}>{S.fuDismiss}</Button>
        {extra}
      </div>
    </>
  );
}
