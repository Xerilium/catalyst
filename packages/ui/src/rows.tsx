/**
 * The board rows: one line per PR, its extras, its action, its comment, and its details.
 */
import type { MouseEvent, ReactNode } from 'react';
import { ACTION_KINDS, type ActionKind, type GroupId, type QueueRow, type RowDetail } from '@xerilium/catalyst-queue/schema';
import { Button, ChevronDown16Regular, ChevronRight16Regular, Link, Select, Textarea } from './genesis';
import type { OpenOptions } from './pane';
import { TYPE_EMOJI, repoEmoji } from './emoji';
import { S, actionWord, groupTitle, sinceText, t } from './strings';

/** Loads a url in the pane, or in the default browser with `external`. */
export type Open = (url: string, options?: OpenOptions) => void;

/**
 * A link opens in the pane on a plain click and in the default browser on Cmd-click, Ctrl-click, or middle-click. It never swallows the click.
 * @req FR:reactor/app/pane.external
 * @req FR:reactor/app/pane.load
 */
export const linkOpen = (url: string, open: Open) => ({
  onClick: (e: MouseEvent) => { e.preventDefault(); if (e.metaKey || e.ctrlKey) open(url, { external: true }); else open(url); },
  onAuxClick: (e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); open(url, { external: true }); } },
});

const TYPE_WORD = { feat: 'typeFeat', fix: 'typeFix', song: 'typeSong', album: 'typeAlbum', AI: 'typeAI' } as const;

/** The choices of the action select; Autopilot is left out for a focus repo. @req FR:reactor/board-page/act.select.focus */
export const actionChoices = (focus: boolean): ActionKind[] => ACTION_KINDS.filter((k) => !(focus && k === 'autopilot'));

/** True when the row has any text for its details. @req FR:reactor/board-page/details.toggle.none */
export function hasDetails(d: RowDetail | undefined, group?: GroupId, error?: string): boolean {
  return !!error || (!!d && !!(d.pending || d.context || d.problem || d.proposal || d.blocker || d.why || d.verdict || d.steps?.length || d.items?.length || d.author || (group === 'sweep' && d.wipAt)));
}

const age = (now: number, iso?: string) => (iso ? sinceText(now - Date.parse(iso)) : '');

/**
 * The extras of the row's group.
 * @req FR:reactor/board-page/open.rows.extras
 */
function Extras({ row, group, now, open, error }: { row: QueueRow; group: GroupId; now: number; open: Open; error?: string }) {
  const d = row.detail;
  if (!d) return null;
  const xe = group === 'autopilot-approved' || group === 'autopilot';
  const link = (href: string, label: string, text: string) => <Link href={href} title={label} aria-label={label} {...linkOpen(href, open)}>{text}</Link>;
  return (
    <>
      {d.pending && <span className="rx-tag" title={actionWord(d.pending.kind as ActionKind)}>{actionWord(d.pending.kind as ActionKind).split(' ')[0]} {age(now, d.pending.at)}</span>}
      {group === 'decision' && d.ask && <span className="rx-tag rx-ask">{d.ask}</span>}
      {(group === 'review' || group === 'pending') && d.eta && <span className="rx-tag">{t('eta', { eta: d.eta })}</span>}
      {group === 'live' && (d.server ? link(d.server, S.server, '💻') : <span title={S.noServer}>—</span>)}
      {xe ? <span title={S.xeTip}>{d.xeLines === undefined ? '.xe ?' : t('xe', { n: d.xeLines })}</span> : (d.lines !== undefined && <span title={S.linesTip}>{t('ln', { n: d.lines })}</span>)}
      {(group === 'sweep' || group === 'autopilot-review') && d.updatedAt && <span title={S.sinceUpdate}>{age(now, d.updatedAt)}</span>}
      {error && <span className="rx-tag rx-ask" title={error}>{S.dFailed}</span>}
      {d.milestone && <span className="rx-tag rx-ms" title={`${row.repo} · ${d.milestone.name}`}>{d.milestone.name}</span>}
      {d.ignored && <span className="rx-tag" title={S.ignoredTip}>{S.ignored}</span>}
    </>
  );
}

const Line = ({ label, children }: { label: string; children: ReactNode }) => <p><b>{label}</b> {children}</p>;

/**
 * The text behind a row: what its group carries.
 * @req FR:reactor/board-page/details.content
 */
function Details({ row, group, now, error }: { row: QueueRow; group: GroupId; now: number; error?: string }) {
  const d = row.detail ?? { subject: row.title };
  return (
    <div className="rx-dt">
      {error && <Line label={S.dFailed}>{error}</Line>}
      {d.pending && <Line label={S.dAction}>{t('dActionText', { kind: actionWord(d.pending.kind as ActionKind), age: age(now, d.pending.at) })}</Line>}
      {d.context && <Line label={S.dContext}>{d.context}</Line>}
      {d.problem && <Line label={S.dProblem}>{d.problem}</Line>}
      {d.proposal && <Line label={S.dProposal}>{d.proposal}</Line>}
      {d.blocker && <Line label={S.dBlocker}>{d.blocker}</Line>}
      {d.verdict && <Line label={S.dVerdict}>{d.verdict}</Line>}
      {d.why && <Line label={group === 'fit' ? S.dReason : S.dWhy}>{d.why}</Line>}
      {!!d.steps?.length && <><p><b>{S.dSteps}</b></p><ol>{d.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></>}
      {!!d.items?.length && <ul>{d.items.map((s, i) => <li key={i}>{s}</li>)}</ul>}
      {d.author && <Line label={S.dAuthor}>{d.author}</Line>}
      {group === 'sweep' && d.wipAt && <Line label={S.dWip}>{t('dWipText', { age: age(now, d.wipAt) })}</Line>}
    </div>
  );
}

/**
 * The comment of a row: a box while the owner types, else the saved text with Edit and Clear.
 * @req FR:reactor/board-page/act.comment

 * @req FR:reactor/board-page/act.comment.edit
 * @req FR:reactor/board-page/act.comment.box
 */
function CommentArea({ draft, saved, onDraft, onSave, onClear }: { draft?: string; saved?: string; onDraft: (text: string | undefined) => void; onSave: (text: string) => void; onClear: () => void }) {
  if (draft !== undefined) {
    return (
      <div className="rx-cm">
        <Textarea aria-label={S.commentLabel} value={draft} placeholder={S.commentHint} onChange={(_, d) => onDraft(d.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSave(draft); } }} />
        <div className="rx-cb">
          <Button size="small" appearance="primary" onClick={() => onSave(draft)}>{S.save}</Button>
          <Button size="small" onClick={() => onDraft(undefined)}>{S.cancel}</Button>
          {saved !== undefined && <Button size="small" appearance="subtle" onClick={onClear}>{S.clear}</Button>}
        </div>
      </div>
    );
  }
  if (!saved) return null;
  return (
    <div className="rx-cm"><span className="rx-cm-text">💬 {saved}</span>
      <Button size="small" appearance="subtle" onClick={() => onDraft(saved)}>{S.edit}</Button>
      <Button size="small" appearance="subtle" onClick={onClear}>{S.clear}</Button>
    </div>
  );
}

export interface RowProps {
  row: QueueRow; group: GroupId; now: number; open: Open;
  /** The pane shows this row's PR. */
  active?: boolean;
  /** Details shown. */
  expanded: boolean; onToggle: () => void;
  /** Why the saved action did not run. @req FR:reactor/board-page/act.run.report */
  error?: string;
  /** The select, absent when the host cannot save actions. */
  select?: { kind?: ActionKind; focus: boolean; onPick: (v: ActionKind | 'comment' | '') => void };
  comment?: { draft?: string; saved?: string; onDraft: (text: string | undefined) => void; onSave: (text: string) => void; onClear: () => void };
}

/**
 * One row: agent, repo, number, type, feature, subject, extras, action, chevron. A click anywhere else toggles details.
 * @req FR:reactor/board-page/open.rows.fields
 * @req FR:reactor/board-page/open.rows.link
 * @req FR:reactor/board-page/open.rows.agent
 * @req FR:reactor/board-page/open.rows.emoji
 * @req FR:reactor/board-page/open.rows.cap
 * @req FR:reactor/board-page/details.toggle
 * @req FR:reactor/board-page/details.toggle.controls
 * @req FR:reactor/board-page/details.toggle.inside
 * @req FR:reactor/board-page/act.select.clear
 * @req FR:reactor/board-page/act.open
 * @req FR:reactor/app/pane.active
 */
export function BoardRow({ row, group, now, open, active, expanded, onToggle, select, comment, error }: RowProps) {
  const d = row.detail;
  const more = hasDetails(d, group, error);
  const feature = d?.feature ?? '';
  const subject = d?.subject ?? row.title;
  const onRow = (e: MouseEvent) => {
    if (!more || (e.target as Element).closest('a, button, select, input, textarea, [data-cell=action], .rx-dt, .rx-cm')) return;
    if (window.getSelection()?.toString()) return;
    onToggle();
  };
  const sel = select && (
    <Select size="small" aria-label={S.actionLabel} value={select.kind ?? (comment?.draft !== undefined || comment?.saved ? 'comment' : '')} onChange={(_, v) => select.onPick(v.value as ActionKind | 'comment' | '')}>
      <option value="">{select.kind ? t('act_clear', { kind: actionWord(select.kind).split(' ')[0]! }) : actionWord('none')}</option>
      {actionChoices(select.focus).map((k) => <option key={k} value={k}>{actionWord(k)}</option>)}
      <option value="comment">{actionWord('comment')}</option>
    </Select>
  );
  return (
    <li className="rx-row" data-more={more || undefined} data-open={(more && expanded) || undefined} data-active={active || undefined} onClick={onRow}>
      <div className="rx-rl">
        <span data-cell="agent">{d?.agent && <Link href={d.agent} aria-label={S.agent} title={S.agent} {...linkOpen(d.agent, open)}>🤖</Link>}</span>
        <span data-cell="repo" title={row.repo}>{d?.emoji ?? repoEmoji(row.repo)}</span>
        <span data-cell="number"><Link href={row.url} {...linkOpen(row.url, open)}>{row.number}</Link></span>
        <span data-cell="type" title={d?.type ? t(TYPE_WORD[d.type]) : undefined}>{d?.type ? TYPE_EMOJI[d.type] : ''}</span>
        <span data-cell="feature" className="rx-ell rx-feat" title={feature}>{feature}</span>
        <span data-cell="subject" className="rx-ell" title={subject}>{subject}</span>
        <span data-cell="extras" className="rx-ex"><Extras row={row} group={group} now={now} open={open} error={error} /></span>
        <span data-cell="action">{sel}</span>
        <span data-cell="chevron">{more && <Button size="small" appearance="transparent" aria-label={S.toggle} aria-expanded={expanded} icon={expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular />} onClick={onToggle} />}</span>
      </div>
      {comment && <CommentArea {...comment} />}
      {more && expanded && <Details row={row} group={group} now={now} error={error} />}
    </li>
  );
}

/**
 * One group: its title and count in a toggle, then its rows when open.
 * @req FR:reactor/board-page/open.groups
 * @req FR:reactor/board-page/open.rows
 */
export function GroupSection({ id, count, isOpen, onToggle, children }: { id: GroupId; count: number; isOpen: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className="rx-grp-sec" aria-label={groupTitle(id)} data-group-id={id}>
      <Button appearance="transparent" className="rx-gh" data-group={id} aria-expanded={isOpen} icon={isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />} onClick={onToggle}>
        {groupTitle(id)}<span className="rx-gc">{count}</span>
      </Button>
      {isOpen && <ul className="rx-rows">{children}</ul>}
    </section>
  );
}
