/**
 * The board rows: one line per PR, its extras, its action, its comment, and its details.
 */
import { Fragment, createContext, memo, useMemo, useRef, type KeyboardEvent, useContext, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { Labels } from './Label';
import { ACTION_KINDS, FLAG_KINDS, LABEL_ACTION_KINDS, isNeedsMe, type ActionKind, type LabelActionKind, type FlagKind, type GroupId, type ParentId, type QueueRow, type RowDetail, type Milestone, type BlockWay } from '@xerilium/catalyst-queue/schema';
import { BranchFork16Regular, BranchRequest16Regular, ArrowRepeatAll16Regular, Play16Regular, ErrorCircle16Filled, MenuItemRadio, Rocket16Filled, Rocket16Regular, Star16Filled, Beaker16Regular, Bot16Regular, Broom16Regular, Checkmark16Regular, Comment16Regular, CommentEdit16Regular, DataUsage16Regular, Dismiss16Regular, Eye16Regular, Flag16Regular, Flash16Regular, Hourglass16Regular, Open16Regular, Person16Regular, Settings16Regular, Prohibited16Regular, Star16Regular, ThumbLike16Regular, ThumbDislike16Regular, Pin16Regular, Pin16Filled, CheckmarkCircle16Regular, Wand16Regular, ArrowClockwise16Regular, ErrorCircle16Regular, Button, ChevronRight16Regular, ClockAlarm16Regular, ArrowSyncDismiss16Regular, InfoBalloon, InfoLabel, Link, Spinner, MoreHorizontal16Regular, MoreHorizontal24Regular, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Textarea, Chat16Regular, PersonAdd16Regular, PersonArrowRight16Regular, ArrowUndo16Regular } from './genesis';
import type { OpenOptions } from './pane';
import { extraOf } from './focus/extra';
import { compactCount, fieldLines, numText } from './format';
import { Inline, Markdown } from './markdown';
import { DecisionPanel } from './decisionPanel';
import { useInterview } from './interview';
import { menuPlace } from './menuPlace';
import { emojiOf, repoName } from './board';
import { Emo, RepoIcon, TypeIcon } from './icons';
import { CommandMenu } from './menuLayout';
import { MilestoneMenu, type MilestonePick } from './prEdits';
import { S, actionHint, actionName, actionText, etaText, flatTitle, groupDesc, groupTitle, sinceText, stalledText, t, typeName } from './strings';
import { useGuide } from './guide';
import { appliedOf } from './actionSets';

/** Loads a url in the pane, or in the default browser with `external`. */
export type Open = (url: string, options?: OpenOptions) => void;

/** The board column, so a menu stays inside it and never reaches under the pane. @req FR:reactor/board-page/read.layer.menu */
export const BoardColumn = createContext<HTMLElement | null>(null);
/** One PR Auto-sweep parked after repeated errors. Mirrors the host. @req FR:reactor/sweep-driver/park */
export interface ParkedPr { key: string; at: string; retryAt: string; error?: string }
/** The parked PRs by their lower-case `owner/repo#n`. */
export const ParkedContext = createContext<ReadonlyMap<string, ParkedPr>>(new Map());
/** The parked PRs of the host by key. */
export const parkedMap = (list: readonly ParkedPr[] | undefined): ReadonlyMap<string, ParkedPr> => new Map((list ?? []).map((p) => [p.key.toLowerCase(), p]));
const parkedOf = (m: ReadonlyMap<string, ParkedPr>, row: QueueRow) => m.get(`${row.repo}#${row.number}`.toLowerCase());
/** The words of the parked chip: why in plain words, then the error. @req FR:reactor/board-page/open.rows.parked */
export const parkedText = (p: ParkedPr) => [S.parkedChip, p.error].filter(Boolean).join(' ');

/**
 * A link opens in the pane on a plain click and in the default browser on Cmd-click, Ctrl-click, or middle-click. It never swallows the click.
 * @req FR:reactor/app/pane.external
 * @req FR:reactor/app/pane.load
 * @req FR:reactor/board-page/read.click
 * @req FR:reactor/board-page/read.click.external
 */
export { linkOpen } from './links';
import { linkOpen } from './links';
import { FollowupsContext, FollowupsField, StartFollowup } from './followups';

/** A link that always leaves the pane: a session or a running server. @req FR:reactor/board-page/open.rows.agent.open */
const outside = (url: string, open: Open) => ({ onClick: (e: MouseEvent) => { e.preventDefault(); open(url, { external: true }); }, onAuxClick: (e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); open(url, { external: true }); } } });

/**
 * The choices of the action select, every kind in order.
 * @req FR:reactor/board-page/act.select.kinds
 * @req FR:reactor/board-page/act.select.labels
 */
export const actionChoices = (): ActionKind[] => [...ACTION_KINDS];
/**
 * The actions a row offers: a label action only when its repo or the PR has the label, so no action fails for a missing label.
 * @req FR:reactor/board-page/act.select.labels
 */
export const rowChoices = (labels: readonly LabelActionKind[] = []): ActionKind[] => actionChoices().filter((k) => !(LABEL_ACTION_KINDS as readonly string[]).includes(k) || labels.includes(k as LabelActionKind));

/** The DOM id of a row's details, for `aria-controls`. */
const detailId = (row: Pick<QueueRow, 'repo' | 'number'>) => `rx-dt-${row.repo.replace(/[^a-zA-Z0-9]+/g, '-')}-${row.number}`;

/** What the row knows of its saved action and comment. */
export interface SavedFor { action?: { kind: ActionKind; at: string }; comment?: { text: string; at: string }; error?: string }

/** The lines of the Status field: only where the PR stands. @req FR:reactor/board-page/details.where */
function statusLines(d: RowDetail | undefined, group: GroupId, now: number): string[] {
  const lines: string[] = [...(d?.items ?? [])];
  if ((d?.autopilot || isWipGroup(group)) && d?.wipAt) lines.push(t('dWipText', { age: age(now, d.wipAt) }));
  return lines;
}

/**
 * True when the row has any text for its details.
 * @req FR:reactor/board-page/details.toggle.none
 */
export function hasDetails(d: RowDetail | undefined, group: GroupId, saved?: SavedFor, stale?: boolean): boolean {
  return !!stale || !!saved?.error || !!saved?.action || !!saved?.comment || !!d && !!(d.pending || d.question || d.context || d.problem || d.proposal || d.blocker || d.why || (group === 'decision' && d.ask) || d.steps?.length) || !!d?.author || !!d?.draft || !!d?.blockers || d?.files !== undefined || statusLines(d, group, 0).length > 0;
}

/** A WIP label over 24 hours old is stale. @req FR:reactor/board-page/open.groups.wip.age */
/** The groups of PRs that carry the WIP label. @req FR:reactor/board-page/open.groups.wip.age */
export const isWipGroup = (g: GroupId): boolean => g === 'my-wip' || g === 'waiting-wip';
export const isWipStale = (iso: string | undefined, now: number) => !!iso && now - Date.parse(iso) > 86_400_000;
const age = (now: number, iso?: string) => (iso ? sinceText(now - Date.parse(iso)) : '');

/**
 * The dev-server state of a live test row: starting, running with its address, or none.
 * @req FR:reactor/board-page/open.rows.extras.server.state
 */
export const serverOf = (d?: RowDetail): { state: 'none' | 'starting' | 'running'; url?: string } => (d?.serverState === 'starting' ? { state: 'starting' } : d?.server ? { state: 'running', url: d.server } : { state: 'none' });

const Tag = ({ title, className = '', children }: { title?: string; className?: string; children: ReactNode }) => <span className={`rx-tag ${className}`.trim()} title={title}>{children}</span>;

/** The milestone and lines columns, pinned right. */
function Pinned({ row, group }: { row: QueueRow; group: GroupId }) {
  const d = row.detail;
  const xe = group === 'autopilot-approved' || group === 'autopilot' || group === 'autopilot-attention' || group === 'autopilot-draft';
  const n = xe ? d?.xeLines : d?.lines;
  return (
    <>
      <span data-cell="milestone">{d?.milestone && <Tag className="rx-ms" title={`${repoName(row.repo)} · ${d.milestone.name}`}>{d.milestone.name}</Tag>}</span>
      <span data-cell="lines">{xe ? <span title={S.xeTip}>{n === undefined ? '.xe ?' : t('xe', { n: compactCount(n) })}</span> : (n !== undefined && <span title={`${S.linesTip}: ${numText(n)}`}>{t('ln', { n: compactCount(n) })}</span>)}</span>
    </>
  );
}

/**
 * The extras of the row's group, in the order of the spec.
 * @req FR:reactor/board-page/open.rows.extras
 * @req FR:reactor/board-page/open.rows.extras.ask
 * @req FR:reactor/board-page/open.rows.extras.action
 * @req FR:reactor/board-page/open.rows.extras.comment
 * @req FR:reactor/board-page/open.rows.extras.server
 * @req FR:reactor/board-page/open.rows.extras.milestone
 * @req FR:reactor/board-page/open.rows.pinned
 * @req FR:reactor/board-page/open.rows.lines.format
 * @req FR:reactor/board-page/open.rows.extras.draft
 * @req FR:reactor/board-page/open.rows.extras.eta
 * @req FR:reactor/board-page/open.rows.stalled
 * @req FR:reactor/board-page/open.rows.parked
 */
/** The words of why a queued PR is next: the host's reason, or what the row shows alone. @req FR:reactor/board-page/open.rows.queued.reason */
function queuedReason(d: NonNullable<QueueRow['detail']>, now: number): string | undefined {
  const q = d.queued;
  if (!q) return undefined;
  const r = q.nextReason ?? (q.origin === 'asked' ? 'request' : d.flags?.includes('blocker') ? 'blocker' : d.flags?.includes('priority') ? 'priority' : undefined);
  if (r === 'request') return q.rank === 1 ? S.qRunningNext : S.qNextAsked;
  if (r === 'blocker') return S.qNextBlocker;
  if (r === 'priority') return S.qNextPriority;
  if (r === 'pinned') return S.qNextPinned;
  if (r === 'waited') return q.since ? t('qWaited', { age: age(now, q.since) }) : S.qWaitedLong;
  return undefined;
}
function Extras({ row, group, now, open, saved, held }: { row: QueueRow; group: GroupId; now: number; open: Open; saved: SavedFor; held?: boolean }) {
  const d = row.detail;
  const interview = useInterview();
  const parked = parkedOf(useContext(ParkedContext), row);
  // A PR Auto-sweep parked: a flat chip, like the stalled chip. @req FR:reactor/board-page/open.rows.parked
  const park = parked && <span className="rx-stall rx-park" role="img" aria-label={parkedText(parked)} title={parkedText(parked)} tabIndex={0}><ArrowSyncDismiss16Regular /></span>;
  // @req FR:reactor/focus/undo.hold.keep.row
  const sending = held && <span className="rx-qtag" role="status">{S.heldRow}</span>;
  if (!d) return <>{sending}{park}</>;
  const action = saved.action ?? (d.pending && d.pending.kind !== 'comment' ? { kind: d.pending.kind as ActionKind, at: d.pending.at } : undefined);
  const comment = saved.comment ?? (d.pending?.kind === 'comment' ? { text: '', at: d.pending.at } : undefined);
  return (
    <>
      {sending}
      {(group === 'live' || group === 'live-active') && (() => { const sv = serverOf(d); return sv.state === 'running' ? (group === 'live' ? <Link href={sv.url} title={S.server} {...linkOpen(sv.url!, open, { server: row.url })}>{S.openServer}</Link> : null) : sv.state === 'starting' ? <span className="rx-lvst"><Spinner size="extra-tiny" />{S.liveStarting}</span> : <span title={S.noServer}>{S.liveNone}</span>; })()}
      {(d.autopilot || isWipGroup(group)) && d.updatedAt && <span title={S.sinceUpdate}>{age(now, d.updatedAt)}</span>}
      {(isWipGroup(group) || d.queued?.sub === 'wip') && d.wipAt && <span className="rx-wip" data-stale={isWipStale(d.wipAt, now) || undefined} title={isWipStale(d.wipAt, now) ? S.wipStaleTip : S.sinceUpdate}>{t('wipAge', { age: age(now, d.wipAt) })}</span>}
      {/* @req FR:reactor/board-page/open.groups.pending.wip */}
      {isWipGroup(group) && d.wipNote && <span className="rx-qwhy" title={d.wipNote}>{d.wipNote}</span>}
      {/* @req FR:reactor/board-page/open.rows.turn */}
      {d.assignee && <span className="rx-qtag" title={t('tagWithTip', { login: d.assignee })}>{t('tagWith', { login: d.assignee })}</span>}
      {d.adopted === 'bot' && <span className="rx-qtag" title={S.tagAdoptedTip}>{S.tagAdopted}</span>}
      {/* The cause the whole group shares sits in a tooltip; the line shows only what differs. @req FR:reactor/board-page/open.rows.queued.meta */}
      {/* The one reason the row is next. @req FR:reactor/board-page/open.rows.queued.reason */}
      {group === 'pending' && d.queued && queuedReason(d, now) && <span className="rx-qtag rx-qreason">{queuedReason(d, now)}</span>}
      {/* @req FR:reactor/board-page/open.rows.queued.tags */}
      {group === 'pending' && d.queued?.origin && !(d.queued.origin === 'asked' && queuedReason(d, now)) && <span className="rx-qtag" title={d.queued.why}>{d.queued.origin === 'asked' ? S.qOriginAsked : S.qOriginAuto}</span>}
      {group === 'pending' && !d.queued?.origin && d.queued?.why && <span className="rx-qtag" title={d.queued.why}>{d.queued.why}</span>}
      {group === 'pending' && d.queued?.autopilot && <span className="rx-qtag rx-qok">{d.queued.approved ? S.qApproved : S.qNotApproved}</span>}
      {group === 'pending' && d.queued?.rank !== undefined && (d.queued.sub === 'review' || d.queued.sub === 'update') && <span className="rx-rank" title={S.qRank}>#{d.queued.rank}</span>}
      {group === 'pinned' && d.pinnedFrom && <span className="rx-pinfrom" title={t('pinFrom', { group: flatTitle(d.pinnedFrom) })}>{flatTitle(d.pinnedFrom)}</span>}
      {group === 'pinned' && d.pinnedHidden && <span className="rx-pinhid" title={S[`pinHidden_${d.pinnedHidden}` as 'pinHidden_hidden']}>{S[`pinHidden_${d.pinnedHidden}` as 'pinHidden_hidden']}</span>}
      {/* @req FR:reactor/board-page/open.groups.waiting.review */}
      {group === 'waiting-review' && d.waitingReview && <span className="rx-qwhy" title={d.waitingReview}>{d.waitingReview}</span>}
      {d.held && !d.draftReview && <span className="rx-qwhy" title={d.held}>{d.held}</span>}
      {d.draftReview && <span className="rx-qwhy" title={S.draftReview}>{S.draftReview}</span>}
      {park}
      {d.stalled && <span className="rx-stall" role="img" aria-label={stalledText(d.stalled)} title={stalledText(d.stalled)} tabIndex={0}><ClockAlarm16Regular /></span>}
      {d.approveAgain && <Tag className="rx-ask" title={S.approveAgainTip}>{S.approveAgain}</Tag>}
      {group === 'waiting-draft' && d.draft && <Tag title={S.dDraftLine}>{S.draftChip}</Tag>}
      {(group === 'review' || group === 'unreviewed') && d.eta && !d.verdict && <Tag title={S.etaWord}>{t('eta', { eta: etaText(d.eta) })}</Tag>}
      {/* An open question is a prominent Answer button, not a dim tag. @req FR:reactor/decisions/interview */}
      {group === 'decision' && d.question && (d.question.state === 'open' || d.question.state === 'stale') && interview
        ? <Button size="small" appearance="subtle" className="rx-answer" disabled={held} onClick={(e) => { e.stopPropagation(); interview.start([`${row.repo}#${row.number}`]); }}>{d.question.questions.length > 1 ? t('ivAnswerN', { n: d.question.questions.length }) : S.ivTitle}</Button>
        : group === 'decision' && d.ask && <Tag className="rx-ask" title={d.ask}>{d.tag || d.ask.split(/\s+/).slice(0, 3).join(' ')}</Tag>}
      {/* @req FR:reactor/board-page/look.icons */}
      {action && <Tag title={actionText(action.kind)}><span role="img" aria-label={actionText(action.kind)}><KindIcon kind={action.kind} /></span> {age(now, action.at)}</Tag>}
      {comment && !action && <Tag title={comment.text}><span role="img" aria-label={S.queuedComment}><Chat16Regular aria-hidden /></span> {age(now, comment.at)}</Tag>}
      {saved.error && <Tag className="rx-ask" title={saved.error}>{S.dFailed}</Tag>}
    </>
  );
}

/** The seconds since a server began to start, ticking each second. @req FR:reactor/board-page/open.groups.live.elapsed */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const s = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return <span role="timer" aria-label={S.liveStarting}>{s < 60 ? t('elapsedS', { s }) : t('elapsedMS', { m: Math.floor(s / 60), s: s % 60 })}</span>;
}

/** One field text: a line each, the Recommend line apart, backticks as code. */
function Text({ value, open }: { value: string; open: Open }) {
  // Text with line breaks, such as an AI question with options, shows whole as lists and code. @req FR:reactor/board-page/details.full
  if (/\n/.test(value.trim())) return <Markdown text={value} open={open} />;
  return <>{fieldLines(value).map((l, i) => <div key={i} className="rx-ln" data-rec={l.rec || undefined}><Inline text={l.text} open={open} /></div>)}</>;
}

const Kv = ({ label, tip, fact, children }: { label: string; tip?: string; fact?: boolean; children: ReactNode }) => <div className="rx-kv" data-fact={fact || undefined}><span className="rx-k" title={tip}>{label}</span><div className="rx-v">{children}</div></div>;
const AUTOPILOT_GROUPS: GroupId[] = ['autopilot-approved', 'autopilot', 'autopilot-attention', 'autopilot-draft'];

/**
 * The blockers the current PR data shows, each failing check as a link to its run.
 * @req FR:reactor/board-page/details.blockers
 * @req FR:reactor/board-page/details.blockers.stale
 */
function Blockers({ b, open }: { b: NonNullable<RowDetail['blockers']>; open: Open }) {
  if (b.stale) return <>{S.dStale}</>;
  const th = b.threads;
  const thText = th && `${th.count === 1 ? S.dThread : t('dThreads', { count: th.count })}${th.author ? t('dThreadBy', { author: th.author }) : ''}${th.snippet ? `: ${th.snippet}` : ''}`;
  return (
    <ul>
      {b.checks?.map((c, i) => <li key={i}>{c.url ? <Link href={c.url} {...outside(c.url, open)}>{c.name}</Link> : c.name}: {c.state === 'action' ? S.dCheckAction : S.dCheckFail}</li>)}
      {th && <li>{th.url ? <Link href={th.url} {...outside(th.url, open)}><Inline text={thText ?? ''} open={open} /></Link> : <Inline text={thText ?? ''} open={open} />}</li>}
      {b.conflict && <li>{S.dConflict}</li>}
      {!!b.changes?.length && <li>{t('dChanges', { who: b.changes.join(', ') })}</li>}
      {b.review && <li>{S.dReviewMissing}</li>}
    </ul>
  );
}

/**
 * The text behind a row: sub-rows of label and value, nested under the row, in the order of the spec.
 * @req FR:reactor/board-page/details.groups
 * @req FR:reactor/board-page/details.label
 * @req FR:reactor/board-page/details.content
 * @req FR:reactor/board-page/details.grid
 * @req FR:reactor/board-page/details.action
 * @req FR:reactor/board-page/details.author
 * @req FR:reactor/board-page/details.state
 * @req FR:reactor/board-page/details.where
 * @req FR:reactor/board-page/details.attrs
 * @req FR:reactor/board-page/details.size
 * @req FR:reactor/board-page/details.grid.rule
 * @req FR:reactor/board-page/details.indent
 * @req FR:reactor/board-page/details.stale
 * @req FR:reactor/board-page/details.parked
 */
export function Details({ row, group, now, saved, open }: { row: QueueRow; group: GroupId; now: number; saved: SavedFor; open: Open }) {
  const d = row.detail ?? { subject: row.title };
  const parked = parkedOf(useContext(ParkedContext), row);
  const retry = parked && Date.parse(parked.retryAt) - now;
  const action = saved.action ?? (d.pending && d.pending.kind !== 'comment' ? { kind: d.pending.kind as ActionKind, at: d.pending.at } : undefined);
  const why = group === 'review' ? d.blocker ?? d.why : d.why ?? d.blocker;
  const proposal = d.proposal ?? (group === 'decision' ? d.ask : undefined);
  const status = statusLines(d, group, now);
  const fus = useContext(FollowupsContext)?.forPr(`${row.repo}#${row.number}`) ?? [];
  return (
    <div className="rx-dt" id={detailId(row)}><div className="rx-dti">
      {saved.error && <Kv label={S.dFailed}><Text value={saved.error} open={open} /></Kv>}
      {/* @req FR:reactor/board-page/details.parked */}
      {parked && d.question?.state !== 'open' && d.question?.state !== 'stale' && <Kv label={S.dParked}>{[t('dParkedText', { when: retry && retry > 0 ? t('dParkedIn', { age: sinceText(retry) }) : S.dParkedSoon }), parked.error].filter(Boolean).join(' ')}</Kv>}
      {action && <Kv label={S.dAction}>{t('dActionText', { text: actionText(action.kind), age: age(now, action.at) })}</Kv>}
      {saved.comment && <Kv label={S.dComment}><span className="rx-pre">{saved.comment.text}</span></Kv>}
      {/* A question of the AI replaces the context, problem, and proposal fields. @req FR:reactor/decisions/panel.where.row */}
      {d.question && <DecisionPanel set={d.question} open={open} prKey={`${row.repo}#${row.number}`} idPrefix={`dq-${detailId(row)}`} />}
      {!!d.labels?.length && <Kv label={S.labels}><Labels labels={d.labels} /></Kv>}
      {!d.question && d.context && <Kv label={S.dContext}><Text value={d.context} open={open} /></Kv>}
      {/* @req FR:reactor/followups/list.details */}
      {fus.length > 0 && <Kv label={S.fuField}><FollowupsField items={fus} open={open} /></Kv>}
      {!d.question && d.problem && <Kv label={S.dProblem}><Text value={d.problem} open={open} /></Kv>}
      {!d.question && proposal && <Kv label={S.dProposal}><Text value={proposal} open={open} /></Kv>}
      {why && <Kv label={group === 'review' ? S.dBlocker : group === 'fit' ? S.dReason : group === 'waiting' || group === 'waiting-draft' ? S.dWaitingOn : S.dWhy}><Text value={why} open={open} /></Kv>}
      {row.stale && <Kv label={S.dStaleLabel}><span data-testid="stale">{[row.staleReason, S.dStaleText].filter(Boolean).join(' ')}</span></Kv>}
      {!!d.steps?.length && <Kv label={S.dSteps}><Markdown text={d.steps.map((x, i) => `${i + 1}. ${x.replace(/\n/g, '\n   ')}`).join('\n')} open={open} /></Kv>}
      {d.blockers && <Kv label={S.dBlockers}><Blockers b={d.blockers} open={open} /></Kv>}
      {d.author && <Kv fact label={S.dAuthor}>{d.author}</Kv>}
      {d.draft && <Kv fact label={S.dState}>{S.dStateDraft}</Kv>}
      {status.length > 0 && <Kv fact label={S.dStatus}><ul>{status.map((s, i) => <li key={i}>{s}</li>)}</ul></Kv>}
      {d.milestone && <Kv fact label={S.dMilestone}>{d.milestone.name}{d.milestone.dueOn ? ` · ${t('dDue', { date: d.milestone.dueOn.slice(0, 10) })}` : ''}</Kv>}
      {d.added !== undefined && d.deleted !== undefined && <Kv fact label={S.dLines}>{t('dLinesText', { added: d.added, deleted: d.deleted })}</Kv>}
      {d.files !== undefined && <Kv fact label={S.dFiles}>{d.files}</Kv>}
      {AUTOPILOT_GROUPS.includes(group) && d.xeLines !== undefined && <Kv fact label={S.dXe} tip={S.dXeTip}>{d.xeLines}</Kv>}
      {d.updatedAt && <Kv fact label={S.dUpdated}>{t('dAgo', { age: age(now, d.updatedAt) })}</Kv>}
    </div></div>
  );
}

/**
 * The comment of a row: a box while the owner types, else the saved text with Edit and Clear.
 * @req FR:reactor/board-page/act.comment
 * @req FR:reactor/board-page/act.comment.edit
 * @req FR:reactor/board-page/act.comment.box
 * @req FR:reactor/board-page/act.comment.box.text
 * @req FR:reactor/board-page/act.comment.box.clear
 * @req FR:reactor/board-page/act.comment.keep
 * @req FR:reactor/board-page/act.comment.draft.restore
 * @req FR:reactor/board-page/act.comment.draft.drop
 */
/** The height the owner dragged a comment box to, kept for the session. @req FR:reactor/board-page/act.comment.resize */
let commentHeight: number | undefined;

function CommentArea({ draft, saved, onDraft, onSave, onClear, onCancel, autoFocus, prKey }: { /** The PR, for the Start follow-up option. */ prKey?: string; draft?: string; saved?: string; onDraft: (text: string) => void; onSave: (text: string) => void; onClear: () => void; onCancel: () => void; autoFocus?: boolean }) {
  if (draft !== undefined) {
    return (
      <div className="rx-cm" data-editing>
        <Textarea aria-label={S.commentLabel} rows={3} resize="vertical" textarea={{ style: commentHeight ? { height: commentHeight } : undefined }} autoFocus={autoFocus} value={draft} placeholder={S.commentHint} onChange={(_, d) => onDraft(d.value)}
          onMouseUp={(e) => { const h = (e.target as HTMLElement).offsetHeight; if (h > 0) commentHeight = h; }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSave(draft); } }} />
        <div className="rx-cb">
          <Button size="small" appearance="primary" onClick={() => onSave(draft)}>{S.save}</Button>
          <Button size="small" onClick={onCancel}>{S.cancel}</Button>
          {saved !== undefined && <Button size="small" appearance="subtle" onClick={onClear}>{S.clear}</Button>}
        </div>
        {/* @req FR:reactor/followups/own.option */}
        {prKey && <StartFollowup pr={prKey} text={draft} onStarted={onClear} />}
      </div>
    );
  }
  if (!saved) return null;
  return (
    <div className="rx-cm"><span className="rx-cm-text"><span role="img" aria-label={S.queuedComment}><Chat16Regular aria-hidden /></span> {saved}</span>
      <Button size="small" appearance="subtle" onClick={() => onDraft(saved)}>{S.edit}</Button>
      <Button size="small" appearance="subtle" onClick={onClear}>{S.clear}</Button>
    </div>
  );
}

/** What the row does with the action menu. */
export interface SelectProps { /** An action of the PR waits to be sent, so no other one starts. @req FR:reactor/focus/undo.hold.keep.row */ held?: boolean; /** The PR waits in the queue for the AI, so it can start now. */ runNow?: boolean; /** Opens the in-app chat with the agent of the PR; absent when the host has no chat. @req FR:reactor/board-page/act.chat */ chat?: () => void; kind?: ActionKind; /** The label actions the repo or the PR has a label for; the others are left out. */ labels?: readonly LabelActionKind[]; /** The flags the PR has now. */ flags?: FlagKind[]; /** The action the host is doing. */ busy?: ActionKind; hasComment: boolean; open: boolean; onOpen: (open: boolean) => void; onPick: (v: ActionKind | 'comment' | '') => void; /** A bot wrote the PR: Approve and merge stands where Autopilot would. @req FR:reactor/board-page/act.bot */ bot?: boolean; /** The milestone of the PR, and how to read and set it; absent when the host cannot. @req FR:reactor/board-page/act.milestone */ milestoneName?: string; loadMilestones?: () => Promise<Milestone[]>; onMilestone?: (pick: MilestonePick) => void; /** A milestone change of the PR is on its way. */ milestoneBusy?: boolean; /** Opens the picker of what this PR waits on, or of what waits on it. @req FR:reactor/board-page/act.blocks */ onBlocks?: (way: BlockWay) => void }

/**
 * The action menu: an emoji button, then each action with its name and its one-line description.
 * @req FR:reactor/board-page/act.select
 * @req FR:reactor/board-page/act.select.shape
 * @req FR:reactor/board-page/act.select.title
 * @req FR:reactor/board-page/act.select.words
 * @req FR:reactor/board-page/act.select.on
 * @req FR:reactor/board-page/act.select.clear
 * @req FR:reactor/board-page/act.comment.label
 * @req FR:reactor/board-page/keys.names
 * @req FR:reactor/board-page/read.layer.menu
 * @req FR:reactor/board-page/act.select.shape.target
 * @req FR:reactor/board-page/act.select.shape.dim
 * @req FR:reactor/board-page/act.now.busy
 * @req FR:reactor/board-page/act.now.flag
 */
/** The AI actions, which a click runs now once the host says they work. @req FR:reactor/sweep-driver/ai.menu */
export const AI_KINDS: readonly ActionKind[] = ['review', 'sweep', 'assist', 'autopilot', 'loop', 'loop-autopilot'];
/** The agent actions of a PR of the owner that the host offers: Review, Loop, and Loop then Autopilot. @req FR:reactor/actions/loop.menu */
export const OWN_AGENT_KINDS: readonly ActionKind[] = ['review', 'loop', 'loop-autopilot'];

/** Whether the menu offers the AI actions, and the fix when it does not. @req FR:reactor/sweep-driver/ai.menu */
export interface AiGate { ready: boolean; reason?: string; fix?: 'setup' | 'monitoring' | 'verify'; onFix?: (fix: 'monitoring' | 'verify') => void; /** Set while Claude Code is not signed in: the menu offers Sign in. @req FR:reactor/board-page/act.select.signin */ signIn?: 'expired' | 'none'; signingIn?: boolean; onSignIn?: () => void; /** Opens Settings, the fix of a gate with no other. */ onSettings?: () => void }
/** The fix the menu offers: Open monitoring, else Run a test. A click runs an AI action now, so no fix sets up Auto-sweep. @req FR:reactor/sweep-driver/ai.menu.off */
export const menuFix = (fix: AiGate['fix']): 'monitoring' | 'verify' | undefined => (fix === 'monitoring' ? 'monitoring' : fix ? 'verify' : undefined);
export const AiGateContext = createContext<AiGate>({ ready: true });

/** The flat icon of each action kind, in the menu and on the select. @req FR:reactor/board-page/act.select.words */
const KIND_ICON: Record<ActionKind, typeof Eye16Regular> = {
  're-request-review': Eye16Regular, done: Checkmark16Regular, review: Eye16Regular, snooze: ClockAlarm16Regular, approve: ThumbLike16Regular, 'approve-merge': ThumbLike16Regular, 'request-changes': ThumbDislike16Regular, pin: Pin16Regular, 'assign-me': PersonAdd16Regular, 'hand-off': PersonArrowRight16Regular, 'assign-back': ArrowUndo16Regular, ready: CheckmarkCircle16Regular, autopilot: Bot16Regular, sweep: Broom16Regular,
  'run-now': Play16Regular, loop: ArrowRepeatAll16Regular, 'loop-autopilot': ArrowRepeatAll16Regular, live: Beaker16Regular, refresh: ArrowClockwise16Regular, assist: Wand16Regular, blocker: ErrorCircle16Regular, priority: Star16Regular, stretch: Rocket16Regular,
};
export const KindIcon = ({ kind }: { kind: ActionKind }) => { const I = KIND_ICON[kind] ?? Flash16Regular; return <I aria-hidden />; };

/**
 * @req FR:reactor/sweep-driver/ai.menu
 * @req FR:reactor/sweep-driver/ai.menu.off
 * @req FR:reactor/sweep-driver/ai.menu.other
 * @req FR:reactor/sweep-driver/ai.menu.icons
 * @req FR:reactor/board-page/act.select.labels
 * @req FR:reactor/board-page/act.select.labels.sections
 */
/**
 * The action menu as a command bar: icon buttons with a label under each, then a short list. The bar holds Refresh, Sweep or Review,
 * Comment, and Autopilot or Approve; the list holds Live test, Assist, the Importance submenu, Assign…, and Snooze last. Done is not offered: it did what
 * Refresh does, so the host keeps `done` as an alias of Refresh.
 * @req FR:reactor/board-page/act.select.bar
 * @req FR:reactor/board-page/act.select.groups
 */
const FLAG_ITEMS: readonly ActionKind[] = ['blocker', 'priority', 'stretch'];
const OTHERS_ONLY: readonly ActionKind[] = ['approve'];
const OWN_ONLY: readonly ActionKind[] = ['sweep', 'autopilot', 'loop', 'loop-autopilot'];
// @req FR:reactor/board-page/act.menu.shared
export function ActionMenu({ held = false, runNow = false, chat, kind, labels, flags = [], busy, hasComment, open, onOpen, onPick, own = true, applied = [], canRequest = false, pinned = false, draft = false, strip = false, omit = [], valid, bot = false, adopted = false, milestoneName, loadMilestones, onMilestone, milestoneBusy, onBlocks }: SelectProps & { /** The actions the host says are valid for this PR; Review, Loop, and Loop then Autopilot show only when it lists them. */ valid?: readonly ActionKind[] } & { /** The trigger of the PR strip: a toolbar icon button with its own open state. */ strip?: boolean; /** Kinds to leave out: the ones the host already shows. */ omit?: readonly ActionKind[]; /** The PR is a draft of the owner, so Mark ready shows. @req FR:reactor/board-page/act.ready */ draft?: boolean; /** The PR is pinned: the command reads Unpin, with a filled pin. @req FR:reactor/board-page/act.pin */ pinned?: boolean; /** The row is in Recommend: Request changes, so the owner can submit that review. @req FR:reactor/board-page/act.request */ canRequest?: boolean; /** The owner wrote the PR. */ own?: boolean; /** A bot PR the owner took over. */ adopted?: boolean; /** The action labels the PR has. */ applied?: readonly string[] }) {
  const column = useContext(BoardColumn);
  const gate = useContext(AiGateContext);
  // Only what applies: no Review or Approve on the owner's PR, no Sweep or Autopilot on another's, and no flag the PR already has. @req FR:reactor/board-page/act.select.applies
  // A bot PR is approved, never put on Autopilot by itself. @req FR:reactor/board-page/act.bot
  const ofBot = (k: ActionKind) => (bot ? k !== 'autopilot' && k !== 'loop-autopilot' : k !== 'approve-merge');
  const choices = rowChoices(labels).filter((k) => ofBot(k) && (gate.ready || !AI_KINDS.includes(k)) && !(bot && (k === 'approve' || k === 'approve-merge') ? [] : own ? OTHERS_ONLY : OWN_ONLY).includes(k) && !applied.includes(k) && (!own || !OWN_AGENT_KINDS.includes(k) || (valid ? valid.includes(k) : true)) && (k !== 'loop-autopilot' || !applied.includes('autopilot')) && (k !== 'request-changes' || (canRequest && !own)) && (k !== 'ready' || (draft && own)) && k !== 'assign-me' && k !== 'assign-back' && !omit.includes(k) && (k !== 'run-now' || runNow));
  const fix = menuFix(gate.fix);
  const has = (k: ActionKind) => choices.includes(k);
  const barKinds = (['refresh', own ? 'autopilot' : 'review', 'comment', 'pin'] as const).filter((k) => (k === 'comment' ? gate.ready : has(k)));
  const bar = useRef<HTMLDivElement>(null);
  const barItems = () => [...(bar.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
  // One command alone is a normal item, with no bar. @req FR:reactor/board-page/act.select.single
  const barButton = (k: (typeof barKinds)[number], plain = false) => {
    const label = k === 'comment' ? (hasComment ? S.act_editComment : S.act_comment) : k === 'pin' ? (pinned ? S.act_unpin : S.act_pin) : actionName(k);
    const tip = k === 'comment' ? S.commentHint : k === 'autopilot' && draft ? S.autopilotDraftHint : actionHint(k);
    const icon = k === 'comment' ? (hasComment ? <CommentEdit16Regular /> : <Comment16Regular />) : k === 'pin' ? (pinned ? <Pin16Filled /> : <Pin16Regular />) : <KindIcon kind={k} />;
    return <MenuItem key={k} className={plain ? undefined : 'rx-cbi'} icon={icon} title={tip} disabled={!!busy} onClick={() => onPick(k)}>{label}</MenuItem>;
  };
  // The live test label shows as its removal; the importance labels show which one the PR has, and a pick of another swaps it. @req FR:reactor/board-page/act.select.importance
  const listItem = (k: ActionKind) => {
    if (FLAG_ITEMS.includes(k)) {
      const on = flags.includes(k as FlagKind);
      const Icon = k === 'blocker' ? (on ? ErrorCircle16Filled : ErrorCircle16Regular) : k === 'priority' ? (on ? Star16Filled : Star16Regular) : (on ? Rocket16Filled : Rocket16Regular);
      return <MenuItemRadio key={k} name="importance" value={k} icon={<Icon aria-hidden />} data-radio={on ? 'on' : 'off'} title={on ? S.relClear : actionHint(k)} disabled={!!busy} onClick={() => onPick(k)}>{S[`rel_${k}` as 'rel_blocker']}</MenuItemRadio>;
    }
    if (k === 'live' && flags.includes('live')) return <MenuItem key={k} icon={<Dismiss16Regular />} title={actionHint(k)} disabled={!!busy} onClick={() => onPick(k)}>{S.act_unlive}</MenuItem>;
    if (k === 'loop' || k === 'loop-autopilot') return <MenuItem key={k} icon={<KindIcon kind={k} />} title={actionHint(k)} disabled={!!busy} onClick={() => onPick(k)}>{actionName(k)}</MenuItem>;
    return <MenuItem key={k} icon={<KindIcon kind={k} />} title={k === 'autopilot' && draft ? S.autopilotDraftHint : actionHint(k)} disabled={!!busy} onClick={() => onPick(k)}>{bot && k === 'approve' ? S.act_approveOnly : actionName(k)}</MenuItem>;
  };
  // Left and Right move along the bar, Down leaves it for the list, and Up from the first list item comes back. @req FR:reactor/board-page/act.select.bar.keys
  const onBarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = barItems();
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); items[(i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); (bar.current?.parentElement?.querySelector<HTMLElement>(':scope > [role=menuitem]:not([aria-disabled=true])'))?.focus(); }
  };
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowUp') return;
    const first = bar.current?.parentElement?.querySelector<HTMLElement>(':scope > [role=menuitem]');
    if (first && document.activeElement === first) { e.preventDefault(); e.stopPropagation(); setTimeout(() => barItems()[0]?.focus(), 0); }
  };
  const flagKinds = FLAG_ITEMS.filter((r) => has(r));
  // The flag shows only while no importance is set; a set one shows its own filled icon. @req FR:reactor/board-page/act.select.importance.state
  const importance = FLAG_ITEMS.find((k) => flags.includes(k as FlagKind));
  const ImportanceIcon = importance === 'blocker' ? ErrorCircle16Filled : importance === 'priority' ? Star16Filled : importance === 'stretch' ? Rocket16Filled : Flag16Regular;
  const list = [has('sweep') && 'sweep', ...OWN_AGENT_KINDS.map((k) => own && has(k) && k), has('approve-merge') && 'approve-merge', has('approve') && 'approve', has('ready') && 'ready', has('live') && 'live', has('assist') && 'assist', has('request-changes') && 'request-changes', flagKinds.length > 0 && 'flag'].filter(Boolean) as (ActionKind | 'flag')[];
  const [stripOpen, setStripOpen] = useState(false);
  const menuOpen = strip ? stripOpen : open;
  const setMenuOpen = strip ? setStripOpen : onOpen;
  const commands = barKinds.length === 1 ? barButton(barKinds[0]!, true) : barKinds.length > 1 ? <div ref={bar} role="group" aria-label={S.actQuick} className="rx-cbar" onKeyDownCapture={onBarKey}>{barKinds.map((k) => barButton(k))}</div> : undefined;
  const rows = (flat: boolean) => (
    <>
          {/* A PR that waits in the queue can start now; it opens the list with Clear, beside Sweep. @req FR:reactor/board-page/act.run-now */}
          {has('run-now') && <MenuItem key="run-now" icon={<KindIcon kind="run-now" />} title={actionHint('run-now')} disabled={!!busy || held} onClick={() => onPick('run-now')}>{S['act_run-now']}</MenuItem>}
          {kind && <MenuItem key="clear" icon={<Dismiss16Regular />} disabled={!!busy} onClick={() => onPick('')}>{t('act_clear', { name: actionName(kind) })}</MenuItem>}
          {list.map((k) => (k === 'flag' && flat ? flagKinds.map((r) => listItem(r)) : k === 'flag'
            ? (
              <Menu key="flag" mountNode={column} positioning={menuPlace(column, 'after', 'start')}>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem icon={<ImportanceIcon aria-hidden />} data-importance={importance ?? 'none'} aria-description={S.releaseHint} disabled={!!busy}>{S.act_release}</MenuItem>
                </MenuTrigger>
                <MenuPopover className="rx-menu">
                  <MenuList checkedValues={{ importance: importance ? [importance] : [] }}>{flagKinds.map((r) => listItem(r))}{importance && <><MenuDivider /><MenuItem icon={<Dismiss16Regular />} disabled={!!busy} onClick={() => onPick(importance)}>{S.relRemove}</MenuItem></>}</MenuList>
                </MenuPopover>
              </Menu>
            )
            : k === 'assist' && !own && !adopted
            // @req FR:reactor/sweep-driver/switch.untrusted.tools.note
            ? <Fragment key={k}>{listItem(k)}<div role="presentation" className="rx-mi-note">{S.aiReadOnly}</div></Fragment>
            : listItem(k)))}
          {loadMilestones && onMilestone && <MilestoneMenu current={milestoneName} disabled={!!busy || !!milestoneBusy} load={loadMilestones} column={column} onPick={(p) => { setMenuOpen(false); onMilestone(p); }} />}
          {onBlocks && <MenuItem key="blocked-by" icon={<BranchRequest16Regular aria-hidden />} title={S.blockedByHint} disabled={!!busy} onClick={() => onBlocks('blockedBy')}>{S.blockedByItem}</MenuItem>}
          {onBlocks && <MenuItem key="blocks" icon={<BranchFork16Regular aria-hidden />} title={S.blocksHint} disabled={!!busy} onClick={() => onBlocks('blocks')}>{S.blocksItem}</MenuItem>}
          {/* Assign… and Snooze close the list, Snooze last. @req FR:reactor/board-page/act.assign */}
          {has('hand-off') && <MenuItem key="assign" icon={<PersonArrowRight16Regular aria-hidden />} title={S.assignHint} disabled={!!busy} onClick={() => onPick('hand-off')}>{S['act_hand-off']}</MenuItem>}
          {has('snooze') && listItem('snooze')}
          {chat && <><MenuDivider /><MenuItem icon={<Chat16Regular aria-hidden />} onClick={chat}>{S.act_chat}</MenuItem></>}
          {!gate.ready && (
            <>
              <MenuDivider />
              {gate.signIn && gate.onSignIn
                ? <MenuItem key="ai-signin" icon={gate.signingIn ? <Spinner size="extra-tiny" /> : <Person16Regular />} disabled={!!gate.signingIn} onClick={gate.onSignIn}>{S.aiSignIn}</MenuItem>
                : <MenuItem key="ai-off" icon={<Prohibited16Regular />} disabled className="rx-mi-off">{t('aiOff', { reason: gate.reason ?? '' })}</MenuItem>}
              {!gate.signIn && !fix && gate.onSettings && <MenuItem key="ai-settings" icon={<Settings16Regular />} onClick={gate.onSettings}>{S.aiSettings}</MenuItem>}
              {fix && gate.onFix && <MenuItem key="ai-fix" icon={fix === 'verify' ? <Beaker16Regular /> : <DataUsage16Regular />} onClick={() => gate.onFix!(fix)}>{fix === 'verify' ? S.aiVerify : S.aiMonitoring}</MenuItem>}
            </>
          )}
    </>
  );
  return (
    <>
    {/* The primary icon button for a PR that waits in the queue shows on hover. @req FR:reactor/board-page/act.run-now */}
    {has('run-now') && <Button size="small" appearance="subtle" className="rx-act rx-runnow" aria-label={S['act_run-now']} title={actionHint('run-now')} disabled={!!busy} icon={<KindIcon kind="run-now" />} onClick={() => onPick('run-now')} />}
    <Menu open={menuOpen} onOpenChange={(_, d) => { if (!d.open && /MouseLeave/.test(String(d.type))) return; setMenuOpen(d.open); }} mountNode={column} positioning={menuPlace(column, 'below', 'end')}>
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className={strip ? "rx-tbb" : "rx-act"} disabled={held} data-on={(!strip && kind) || hasComment || undefined} data-busy={(!strip && busy) || undefined} aria-busy={(!strip && !!busy) || undefined} aria-label={!strip && busy ? S.actBusy : S.actionLabel} title={!strip && busy ? S.actBusy : S.actionTitle} icon={!strip && busy ? <Hourglass16Regular /> : strip ? <MoreHorizontal24Regular /> : kind ? <KindIcon kind={kind} /> : <MoreHorizontal16Regular />} data-kind={(!strip && kind) || undefined} />
      </MenuTrigger>
      <MenuPopover className="rx-menu rx-cbar-menu" onKeyDownCapture={onListKey}>
        <CommandMenu commands={commands}>
          {rows(false)}
        </CommandMenu>
      </MenuPopover>
    </Menu>
    </>
  );
}

export interface RowProps {
  /** Why the row ranks here, in the ranked list. @req FR:reactor/board-page/open.list.ranked.why */
  why?: string;
  /** Dismisses the ack line of the PR; without it the line has no button. @req FR:reactor/board-page/row.ack.dismiss */
  onAck?: () => void;
  row: QueueRow; group: GroupId; now: number; open: Open;
  /** The pane shows this row's PR. */
  active?: boolean;
  /** The one row in the tab order. */
  tabbable?: boolean;
  /** The PR was loaded, or loaded and then updated. */
  viewed?: 'viewed' | 'updated';
  /** Details shown. */
  expanded: boolean; onToggle: () => void;
  saved: SavedFor;
  /** The select, absent when the host cannot save actions. */
  select?: SelectProps;
  comment?: { draft?: string; saved?: string; focus?: boolean; onDraft: (text: string) => void; onSave: (text: string) => void; onClear: () => void; onCancel: () => void };
}

/**
 * One row: chevron, repo, number, type, feature, subject, extras (with the agent link), action. A click anywhere else toggles details.
 * @req FR:reactor/board-page/open.rows.fields
 * @req FR:reactor/board-page/open.rows.link
 * @req FR:reactor/board-page/open.rows.agent
 * @req FR:reactor/board-page/open.rows.agent.tip
 * @req FR:reactor/board-page/open.rows.emoji
 * @req FR:reactor/board-page/open.rows.emoji.tip
 * @req FR:reactor/board-page/open.rows.type
 * @req FR:reactor/board-page/open.rows.type.tip
 * @req FR:reactor/board-page/open.rows.draft
 * @req FR:reactor/board-page/open.rows.draft.dim
 * @req FR:reactor/board-page/open.rows.cap
 * @req FR:reactor/board-page/details.toggle
 * @req FR:reactor/board-page/details.toggle.controls
 * @req FR:reactor/board-page/details.toggle.none.open
 * @req FR:reactor/board-page/cta.answer
 * @req FR:reactor/board-page/details.toggle.inside
 * @req FR:reactor/board-page/act.open
 * @req FR:reactor/board-page/look.names
 * @req FR:reactor/board-page/look.names.chevron
 * @req FR:reactor/board-page/read.active
 * @req FR:reactor/board-page/read.active.aria
 * @req FR:reactor/board-page/keys.rows
 * @req FR:reactor/board-page/read.viewed
 * @req FR:reactor/board-page/read.viewed.bold
 * @req FR:reactor/app/pane.active
 * @req FR:reactor/board-page/read.click.row
 * @req FR:reactor/board-page/open.rows.widths
 * @req FR:reactor/board-page/look.chevron
 * @req FR:reactor/board-page/look.chevron.place
 * @req FR:reactor/board-page/look.rows.select
 */
function BoardRowView({ why, row, group, now, open, active, tabbable, viewed, expanded, onToggle, select, comment, saved, onAck }: RowProps) {
  const d = row.detail;
  const fuCount = useContext(FollowupsContext)?.forPr(`${row.repo}#${row.number}`).length ?? 0;
  const more = hasDetails(d, group, saved, row.stale) || !!parkedOf(useContext(ParkedContext), row) || fuCount > 0;
  const feature = d?.feature ?? '';
  const subject = `${d?.draft ? S.draftPrefix : ''}${d?.subject ?? row.title}`;
  const type = d?.type;
  const repo = repoName(row.repo);
  const agentName = d?.agentTitle ? t('agentTitle', { title: d.agentTitle }) : S.agent;
  const onRow = (e: MouseEvent) => {
    if ((e.target as Element).closest('a, button, select, input, textarea, [role=menu], [data-cell=action], .rx-dt, .rx-cm')) return;
    if (window.getSelection()?.toString()) return;
    if (more) onToggle(); else open(row.url);
  };
  return (
    <li className="rx-row" data-group={group} data-key={`${row.repo}#${row.number}`} tabIndex={tabbable ? 0 : -1} data-more={more || undefined} data-open={(more && expanded) || undefined} data-active={active || undefined} data-draft={d?.draft || undefined}
      aria-current={active ? 'true' : undefined} data-viewed={viewed} aria-description={viewed === 'updated' ? S.rowUpdated : undefined} onClick={onRow}>
      <div className="rx-rl" title={viewed === 'updated' ? S.rowUpdated : undefined}>
        <span data-cell="chevron">{more && <Button size="small" appearance="transparent" className="rx-chev" data-open={expanded || undefined} aria-label={S.toggle} title={S.details} aria-expanded={expanded} aria-controls={detailId(row)} icon={<ChevronRight16Regular />} onClick={onToggle} />}</span>
        <span data-cell="repo" role="img" aria-label={repo} title={repo}><RepoIcon value={emojiOf(row)} /></span>
        <span data-cell="number"><Link href={row.url} data-viewed={viewed} {...linkOpen(row.url, open)}>{row.number}</Link></span>
        <span data-cell="type" role={type ? 'img' : undefined} aria-label={type ? typeName(type) : undefined} title={type ? typeName(type) : undefined}>{type ? <TypeIcon type={type} /> : ''}</span>
        <span data-cell="feature" className="rx-ell rx-feat" title={feature}>{feature}</span>
        <span data-cell="main" className="rx-rtitle">
          <span data-cell="subject" className="rx-ell" title={subject}>{subject}</span>
          <span data-cell="extras" className="rx-ex">{/* @req FR:reactor/board-page/open.list.ranked.why */}{why && <span className="rx-rankwhy" title={why}>{why}</span>}<Extras row={row} group={group} now={now} open={open} saved={saved} held={!!select?.held} /></span>
        </span>
        <span data-cell="chips" className="rx-rpin"><Pinned row={row} group={group} /></span>
        <span data-cell="action">{d?.agent && <Link data-cell="agent" href={d.agent} aria-label={agentName} title={agentName} {...outside(d.agent, open)}><Bot16Regular aria-hidden /></Link>}{select && <ActionMenu {...select} bot={!!d?.bot} adopted={d?.adopted === 'bot'} own={d?.mine ?? !d?.author} {...(extraOf(row).validActions ? { valid: extraOf(row).validActions } : {})} applied={appliedOf(row)} canRequest={group === 'review'} pinned={!!d?.pinned} draft={!!d?.draft} runNow={d?.queued?.sub === 'review' || d?.queued?.sub === 'update'} />}</span>
      </div>
      {/* The host handled a comment or request of the owner: a quiet line, for any PR. @req FR:reactor/board-page/row.ack */}
      {d?.ack && (
        <div className="rx-ack" data-testid="row-ack">
          <Checkmark16Regular aria-hidden /><span>{d.ack.text}</span><span className="rx-m">{age(now, d.ack.at)}</span>
          {onAck && <Button size="small" appearance="subtle" className="rx-ackx" icon={<Dismiss16Regular />} aria-label={S.ackDismiss} title={S.ackDismiss} onClick={onAck} />}
        </div>
      )}
      {/* An active server makes the row larger: the address and the test plan. @req FR:reactor/board-page/open.groups.live.active */}
      {group === 'live-active' && (
        <div className="rx-live">
          {d?.server ? (
            <>
              <Button appearance="primary" data-appearance="primary" size="small" icon={<ChevronRight16Regular />} iconPosition="after" title={S.server} onClick={() => open(d.server!, { server: row.url })}>{S.openServer}</Button>
              <Button size="small" icon={<Open16Regular />} onClick={() => open(d.server!, { server: row.url, external: true })}>{S.openBrowser}</Button>
            </>
          ) : <span className="rx-lvst"><Spinner size="extra-tiny" />{d?.serverStartedAt && <Elapsed since={d.serverStartedAt} />}</span>}
          {!!d?.steps?.length && <span className="rx-lvn">{d.steps.length === 1 ? S.testCountOne : t('testCount', { n: d.steps.length })}</span>}
        </div>
      )}
      <div className="rx-heldwrap" inert={!!select?.held}>
        {comment && <CommentArea {...comment} prKey={`${row.repo}#${row.number}`} autoFocus={comment.focus} />}
        {more && expanded && <Details row={row} group={group} now={now} saved={saved} open={open} />}
      </div>
    </li>
  );
}

/** Two objects hold the same data: every field is the same value, and every function counts as equal. */
const sameData = (a: object | undefined, b: object | undefined): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  const x = a as Record<string, unknown>; const y = b as Record<string, unknown>;
  const ka = Object.keys(x);
  if (ka.length !== Object.keys(y).length) return false;
  return ka.every((k) => (typeof x[k] === 'function' ? typeof y[k] === 'function' : x[k] === y[k]));
};
/** The object with each function calling the latest one of the same name, so a row that does not draw again never calls a stale one. */
const live = <T extends object>(obj: T | undefined, get: () => T | undefined): T | undefined => obj && (Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === 'function' ? (...a: unknown[]) => (get() as Record<string, (...x: unknown[]) => unknown> | undefined)?.[k]?.(...a) : v])) as T);
const MemoRow = memo(BoardRowView, (a, b) => a.why === b.why && a.row === b.row && a.group === b.group && Math.floor(a.now / 60_000) === Math.floor(b.now / 60_000) && a.active === b.active && a.tabbable === b.tabbable && a.viewed === b.viewed && a.expanded === b.expanded && !!a.onAck === !!b.onAck && sameData(a.saved, b.saved) && sameData(a.select, b.select) && sameData(a.comment, b.comment));

/**
 * One row, drawn again only when its own data changes. The page draws every row on each change of its state; a board of 400 PRs makes that a long task.
 * @req FR:reactor/board-page/look.perf
 */
export function BoardRow(props: RowProps) {
  const ref = useRef(props);
  ref.current = props;
  const fresh = (): RowProps => ref.current;
  const open = useMemo(() => ((...a: Parameters<Open>) => (fresh().open as (...x: unknown[]) => unknown)(...a)) as Open, []);
  const onToggle = useMemo(() => () => fresh().onToggle(), []);
  const onAck = props.onAck ? () => fresh().onAck?.() : undefined;
  return <MemoRow {...props} open={open} onToggle={onToggle} {...(onAck ? { onAck } : {})} select={live(props.select, () => fresh().select)} comment={live(props.comment, () => fresh().comment)} />;
}

/**
 * The info icon of a group header: its one-line description, and Learn more, which opens the groups guide at it.
 * @req FR:reactor/board-page/open.groups.info
 * @req FR:reactor/board-page/guide.source
 */
function GroupInfo({ id }: { id: GroupId | ParentId }) {
  const guide = useGuide();
  // The name does not repeat the title: the icon sits in the header of its group, and a search by title finds only the toggle.
  const label = S.gAbout;
  return guide
    ? <InfoBalloon text={groupDesc(id)} label={label} more={{ label: S.gGuideMore, onClick: () => guide(id) }} />
    : <InfoLabel info={groupDesc(id)} label={label} />;
}

/**
 * One group: its title and count in a toggle, then its rows when open. A sub-group draws one level in, with a smaller header.
 * @req FR:reactor/board-page/open.groups
 * @req FR:reactor/board-page/open.groups.title.style
 * @req FR:reactor/board-page/open.groups.layered.style
 * @req FR:reactor/board-page/open.groups.layered.aria
 * @req FR:reactor/board-page/open.rows
 * @req FR:reactor/board-page/look.chevron
 * @req FR:reactor/board-page/look.motion.collapse
 * @req FR:reactor/board-page/open.groups.info
 */
export function GroupSection({ onFocus, focusN, note, quiet, noInfo, desc, id, count, isOpen, onToggle, title, sub, parent, needs, action, children }: { /** A button after the title, such as Answer next. */ action?: ReactNode; /** Starts Focus on the rows of this group; shows on hover or focus. @req FR:reactor/focus/enter.group */ onFocus?: () => void; /** The count of cards that Focus walks in this group, for the tooltip. @req FR:reactor/focus/enter.group.tip */ focusN?: number; /** Warning text after the count. */ note?: string; /** The note is plain secondary text, not a warning. */ quiet?: boolean; /** Shows no info balloon: the subgroup has no guide entry. */ noInfo?: boolean; /** The info text of a subgroup with no guide entry. */ desc?: string; id: GroupId | ParentId; count: number; isOpen: boolean; onToggle: () => void; title?: string; sub?: boolean; parent?: boolean; needs?: boolean; children: ReactNode }) {
  const [closing, setClosing] = useState(false);
  const [was, setWas] = useState(isOpen);
  // A group that closes keeps its rows until the fade out ends; reduced motion removes them at once.
  if (was !== isOpen) { setWas(isOpen); setClosing(!isOpen && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches); }
  useEffect(() => {
    if (!closing) return;
    const id = setTimeout(() => setClosing(false), 400);
    return () => clearTimeout(id);
  }, [closing]);
  const name = title ?? groupTitle(id);
  const H = sub ? 'h3' : 'h2';
  return (
    <section className="rx-grp-sec" aria-label={name} data-group-id={id} data-sub={sub || undefined} data-parent={parent || undefined} data-needs={(needs ?? isNeedsMe(id as GroupId)) || undefined} data-open={isOpen || undefined}>
      {/* A click in the free part of the line toggles too; the keyboard uses the toggle. */}
      <H className="rx-gt" onClick={(e) => { if (e.target === e.currentTarget) onToggle(); }}>
        <Button appearance="transparent" className="rx-gh" data-group={id} aria-expanded={isOpen} aria-controls={`rx-gb-${id}`} icon={<ChevronRight16Regular className="rx-gchev" data-open={isOpen || undefined} />} onClick={onToggle}>
          <Emo text={name} /><span className="rx-gc">{count}</span>{note && <span className="rx-gn" data-quiet={quiet || undefined}>{note}</span>}
        </Button>
        {!noInfo && (desc ? <InfoLabel info={desc} label={S.gAbout} /> : <GroupInfo id={id} />)}
        {onFocus && <Button size="small" appearance="subtle" className="rx-gfocus" icon={<Play16Regular />} data-testid={`focus-these-${id}`} aria-label={S.focusThese} title={focusN === undefined ? S.focusThese : t('focusTheseN', { n: focusN })} onClick={onFocus} />}
        {action}
      </H>
      {parent ? isOpen && <div id={`rx-gb-${id}`} className="rx-subs">{children}</div>
        : (isOpen || closing) && <ul id={`rx-gb-${id}`} className="rx-rows" data-closing={closing && !isOpen || undefined} onAnimationEnd={(e) => { if (closing && e.target === e.currentTarget) setClosing(false); }}>{children}</ul>}
    </section>
  );
}
