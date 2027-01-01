/**
 * Focus: the PRs that wait on the owner, one card at a time, in an explained order.
 * @req FR:reactor/focus/enter.@page
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Labels } from '../Label';
import type { ActionKind, FocusOutcome, FocusSaved, FocusScope, QueueRow } from '@xerilium/catalyst-queue/schema';
import { cardTitle, isBare } from '@xerilium/catalyst-queue/card';
import { focusKey, focusQueue, waitsOnOwner, type FocusCommand, type FocusMode, type FocusSnapshot } from '@xerilium/catalyst-queue/focus';
import { Button, Spinner, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, ChevronRight16Regular, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, Dismiss16Regular } from '../genesis';
import type { QueueHost } from '../host';
import { Callout } from '../callout';
import { classify } from '@xerilium/catalyst-queue/path';
import type { InterviewItem } from '../interview';
import { DecisionSet } from '../decisionSet';
import { useDecisions } from '../decisionPanel';
import { linkOpen, type Open } from '../links';
import { prName, repoName } from '../board';
import { S, actionHint, actionName, groupTitle, t } from '../strings';
import { focusKeyId, focusSheet } from './keys';
import { detectPlatform } from '../platform';
import { KindIcon, OWN_AGENT_KINDS } from '../rows';
import type { FocusChrome } from './chrome';
import { cardActions, plainAction, verdictOf, type CardAction } from './actions';
import { extraOf, unblocksOf } from './extra';
import { ShipTrack } from './ShipTrack';
import { FocusRail } from './FocusRail';
import { outcomeOf } from './resolve';
import { isStep } from '@xerilium/catalyst-queue/path';
import { Disclosure } from '../disclosure';
import { FactsStrip } from './FactsStrip';
import { dueChip, finishOf, shipInfo, type Seg } from './ship';
import { DecisionCard, decisionOf } from './DecisionCard';
import { TaskCard } from './TaskCard';
import { aiReadsOnly } from '../actionSets';
import { isFollowupRow } from '../FollowupsGroup';
import { plain, plainItem } from './plain';
import { SignpostIcon } from './SignpostIcon';
import { activeDelta, backText, nextMonday, spentText, summaryCase } from './summary';
import { HeldNotice } from './HeldNotice';
import { useHoldStore, type HoldStore } from './holds';
import './focus.css';
import { errorText } from '../errorText';

/** How long an action waits before the host gets it. @req FR:reactor/focus/undo.hold */
// @req FR:reactor/focus/undo.back.many
/** The time `Add more time` adds to a box. */
const MORE_MINUTES = 15;
// @req FR:reactor/focus/batch.choose.box
const BOXES = [5, 10, 15, 30, 60];
/** The keys of the cheat sheet, with the string that names each. @req FR:reactor/focus/keys.sheet */
/** One line of text: the first line, trimmed, with no markup left over. */
const oneLine = (text: string): string => text.split(/\r?\n/).find((l) => l.trim())?.replace(/\s+/g, ' ').trim() ?? '';

const SUM_ROWS = 5;

export interface FocusProps {
  /** Asks the owner to accept the cost of a Loop; resolves false on Cancel. @req FR:reactor/actions/loop.cost */
  onAgent?: () => Promise<boolean>;
  /** The rows in scope: the board's selection, or the group or PRs the owner picked. */
  rows: QueueRow[];
  /** The milestone in scope: Focus shows the path to ship. @req FR:reactor/focus/path */
  ship?: { name: string; dueOn?: string; url: string; rows: QueueRow[] };
  now: number;
  scope?: string;
  /** The open question of a row as an interview item. */
  item: (r: QueueRow) => InterviewItem | undefined;
  open: Open;
  act: (row: QueueRow, kind: ActionKind) => Promise<unknown> | void;
  /** Loads the PR of the current card in the pane. */
  onShow: (r: QueueRow | undefined) => void;
  onExit: (last?: QueueRow) => void;
  /** The held actions, kept by the page so that leaving Focus keeps them. @req FR:reactor/focus/undo.hold.keep */
  holds?: HoldStore;
  onClearScope?: () => void;
  /** Every PR row of the board, so the empty state can count what Reactor works on and what waits outside the filter. */
  all?: QueueRow[];
  /** The age of the data, when the last read is old. */
  stale?: string | undefined;
  mode?: FocusMode; boxMinutes?: number;
  /** The walkthrough to continue: the saved state of the same scope. @req FR:reactor/focus/enter.resume.card */
  saved?: FocusSaved;
  /** What the walkthrough covers, saved with it. @req FR:reactor/focus/enter.resume.scope */
  scopeOf?: FocusScope;
  /** Shares what Focus shows with an agent, and takes its commands. @req FR:reactor/focus/agent.read */
  agent?: QueueHost['focus'];
  /** Gets what the top bar and the command bar show while Focus is on. @req FR:reactor/focus/view.header */
  onChrome?: (c: FocusChrome | undefined) => void;
  /** The one line of a draft PR. @req FR:reactor/focus/layout.question.plain.autopilot.draft */
  tldr?: (key: string) => Promise<string | undefined>;
  /** The presence of the agent and its chat, drawn inline in the card. @req FR:reactor/focus/layout.agent */
  renderAgent?: (r: QueueRow) => ReactNode;
  /** Gets the state of the walkthrough each time it changes. @req FR:reactor/focus/enter.resume */
  onSave?: (s: FocusSaved) => void;
  /** Asks the AI of a PR to restate its question as a block. @req FR:reactor/decisions/legacy.confidence */
  onRestate?: (r: QueueRow) => void;
  /** Sends the answer of a decision card to the AI of the PR. @req FR:reactor/focus/card.decision.answers */
  onReply?: (r: QueueRow, answer: string) => Promise<void>;
  /** Runs the button of a fix that Reactor offers: its route, or its page link. @req FR:reactor/focus/review.fix */
  onFix?: (r: QueueRow) => Promise<unknown> | void;
}

// @req FR:reactor/focus/view.header.one
// @req FR:reactor/focus/view.exit
// @req FR:reactor/focus/view.keys
// @req FR:reactor/focus/view.text
// @req FR:reactor/focus/layout.ref
// @req FR:reactor/focus/layout.ref.labels
// @req FR:reactor/focus/layout.title
// @req FR:reactor/focus/layout.ref.plain
// @req FR:reactor/focus/layout.ref.pane
// @req FR:reactor/focus/layout.ref.gap
// @req FR:reactor/focus/layout.context
// @req FR:reactor/focus/layout.context.tier
// @req FR:reactor/focus/layout.unblocks
// @req FR:reactor/focus/layout.unblocks.list
// @req FR:reactor/focus/layout.question
// @req FR:reactor/focus/layout.question.multi
// @req FR:reactor/focus/layout.question.fit
// @req FR:reactor/focus/layout.question.none
// @req FR:reactor/focus/layout.actions
// @req FR:reactor/focus/layout.actions.question
// @req FR:reactor/focus/layout.actions.skip
// @req FR:reactor/focus/layout.actions.done
// @req FR:reactor/focus/layout.actions.snooze
// @req FR:reactor/focus/review.kind
// @req FR:reactor/focus/review.verdict
// @req FR:reactor/focus/review.brief
// @req FR:reactor/focus/review.concerns
// @req FR:reactor/focus/review.concerns.more
// @req FR:reactor/focus/review.size
// @req FR:reactor/focus/review.primary.exclusive
// @req FR:reactor/focus/review.autopilot
// @req FR:reactor/focus/card.content
// @req FR:reactor/focus/card.primary
// @req FR:reactor/focus/card.primary.one
// @req FR:reactor/focus/card.alternatives.applies
// @req FR:reactor/focus/card.always
// @req FR:reactor/focus/card.decision.single
// @req FR:reactor/focus/card.advance
// @req FR:reactor/focus/undo.hold.notice
// @req FR:reactor/focus/undo.back
// @req FR:reactor/focus/progress.summary.line
// @req FR:reactor/focus/progress.summary.waiting
// @req FR:reactor/focus/progress.summary.empty
// @req FR:reactor/focus/progress.summary.back
// @req FR:reactor/focus/progress.summary.answer
// @req FR:reactor/focus/progress.summary.failed.many
// @req FR:reactor/focus/progress.summary.plain
// @req FR:reactor/focus/progress.summary.again
// @req FR:reactor/focus/batch.choose
// @req FR:reactor/focus/batch.choose.remember
// @req FR:reactor/focus/batch.box.left
// @req FR:reactor/focus/batch.rest
// @req FR:reactor/focus/agent.ui
// @req FR:reactor/focus/a11y.labels
// @req FR:reactor/focus/a11y.ring
// @req FR:reactor/focus/path.finish
/** The milestone name with the repo alias cut off its front; the ref to the left names the repo. @req FR:reactor/focus/layout.context.state */
const unAliased = (name: string, repo: string): string => { const a = repoName(repo); return name.toLowerCase().startsWith(a.toLowerCase() + " ") ? name.slice(a.length + 1) : name; };

export function FocusView({ rows, ship, now, scope, item, open, act, onShow, onExit, onClearScope, all: boardRows = rows, stale, onFix, onReply, onAgent, mode: mode0 = 'all', boxMinutes: box0, saved, scopeOf, onSave, agent, onChrome, renderAgent, onRestate, tldr, holds: shared }: FocusProps) {
  // A view with no owner of the holds keeps its own, and sends them when it ends.
  const own = useHoldStore();
  const holds = shared ?? own;
  const held = useSyncExternalStore(holds.subscribe, holds.held);
  const failures = useSyncExternalStore(holds.subscribe, holds.failed);
  /** The keys of the actions still held when the view starts, so a return does not ask for them again. @req FR:reactor/focus/undo.hold.keep */
  const [kept] = useState(() => holds.held().filter((h) => rows.some((r) => focusKey(r) === h.key)));
  const [mode, setMode] = useState<FocusMode>(mode0);
  const [boxMinutes, setBox] = useState<number | undefined>(box0);
  const [done, setDone] = useState<string[]>(() => [...new Set([...(saved?.done ?? []), ...kept.map((h) => h.key)])]);
  const [skipped, setSkipped] = useState<string[]>(saved?.skipped ?? []);
  const [snoozed, setSnoozed] = useState<string[]>(() => [...new Set([...(saved?.snoozed ?? []), ...kept.filter((h) => h.kind === 'snooze').map((h) => h.key)])]);
  const [pinned, setPinned] = useState<string[]>(saved?.pinned ?? []);
  const [used, setUsed] = useState(saved?.usedMin ?? 0);
  /** The alert line: the cause, and how to try the failed action again. @req FR:reactor/focus/states.action */
  const [alert, setAlert] = useState<{ text: string; again?: () => void } | undefined>();
  const setMsg = (text: string, again?: () => void) => setAlert(text ? { text, ...(again ? { again } : {}) } : undefined);
  const closeHelp = () => { dialogClosed.current = true; setTimeout(() => { dialogClosed.current = false; }, 0); setHelp(false); };
  const uid = useId();
  /** When the dialog last closed: the Esc that closed it must not also leave Focus. */
  const dialogClosed = useRef(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // One choice for every step, kept for the session; closed until the owner opens it. @req FR:reactor/focus/path.details
  const [detOpen, setDetOpen] = useState(() => { try { return sessionStorage.getItem('reactor.focus.details') === '1'; } catch { return false; } });
  const [unOpen, setUnOpen] = useState(false);
  /** The cards shown before this one, newest last. @req FR:reactor/focus/back.history */
  const [history, setHistory] = useState<string[]>([]);
  /** The card Back or Undo goes to, so the card it leaves is not added again. */
  const backTo = useRef<string | undefined>(undefined);
  /** Why Back did what it did, on the card it belongs to. @req FR:reactor/focus/back.sent */
  const [backNote, setBackNote] = useState<{ text: string; at: string | undefined } | undefined>(undefined);
  const [help, setHelpState] = useState(false);
  /** The dialog state at once: a key can come before the next render. */
  const helpRef = useRef(false);
  const setHelp = (v: boolean) => { helpRef.current = v; setHelpState(v); };
  const startedAt = useRef(saved?.startedAt ?? new Date(now).toISOString());
  /** The active time in Focus, in ms. @req FR:reactor/focus/progress.summary.time */
  const spentMs = useRef(saved?.spentMs ?? 0);
  const lastActive = useRef(Date.now());
  const [spent, setSpent] = useState(spentMs.current);
  /** What each finished card did, for the report. @req FR:reactor/focus/progress.summary.moved */
  const [outcomes, setOutcomes] = useState<Record<string, FocusOutcome>>(saved?.outcomes ?? {});
  const acts = useRef(new Map<string, { kind: ActionKind }>());
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const root = useRef<HTMLDivElement>(null);
  const seen = useRef(new Map<string, QueueRow>());
  const sumRef = useRef<{ enter: () => void } | undefined>(undefined);
  const head = useRef<HTMLHeadingElement>(null);
  // @req FR:reactor/focus/enter.exit.keep
  const saveRef = useRef(onSave);
  saveRef.current = onSave;

  // The order is built here and when the owner moves on, never behind them. @req FR:reactor/focus/order.stable
  const opts = { now, mode, ...(boxMinutes ? { boxMinutes } : {}), pinned, skipped, done, snoozed, usedMin: used };
  const [init] = useState(() => {
    const keys = focusQueue(rows, opts).map((c) => c.key).filter((k) => !(saved?.skipped ?? []).includes(k));
    // A saved card that no longer waits on the owner drops out, so the walk continues at the next card. @req FR:reactor/focus/enter.resume.stale
    return { keys, at: Math.max(0, saved?.current ? keys.indexOf(saved.current) : -1) };
  });
  // @req FR:reactor/focus/queue.live.calm
  // @req FR:reactor/focus/order.stable.calm
  const [order, setOrder] = useState<string[]>(init.keys);
  const [cur, setCur] = useState(init.at);
  const live = useMemo(() => focusQueue(rows, opts), [rows, mode, boxMinutes, pinned, skipped, done, snoozed, used]); // eslint-disable-line react-hooks/exhaustive-deps
  for (const r of rows) seen.current.set(focusKey(r), r);
  const byKey = new Map(live.map((c) => [c.key, c] as const));
  // @req FR:reactor/focus/queue.live
  // @req FR:reactor/focus/queue.live.drop
  // @req FR:reactor/focus/queue.live.keep
  const fresh = live.filter((c) => !order.includes(c.key) && !done.includes(c.key));
  const rebuild = (o: typeof opts) => { const q = focusQueue(rows, o).filter((c) => !(o.skipped ?? []).includes(c.key)); setOrder(q.map((c) => c.key)); return q; };

  const key = order[cur];
  const card = key ? byKey.get(key) : undefined;
  const row = key ? byKey.get(key)?.row ?? seen.current.get(key) : undefined;
  // @req FR:reactor/focus/queue.live.gone
  const gone = !!key && !byKey.has(key) && !done.includes(key);
  const doneRef = useRef(done);
  doneRef.current = done;
  /** The steps that another surface answered, with the note for the next card. @req FR:reactor/focus/queue.live.gone */
  const [auto, setAuto] = useState<Record<string, { label: string; what: string; pr: string; at: number }>>({});
  const [stepNote, setStepNote] = useState<{ text: string; from: string; at?: string } | undefined>(undefined);
  const [updated, setUpdated] = useState<string | undefined>(undefined);
  const sigs = useRef(new Map<string, string>());
  const keyRef = useRef(key);
  keyRef.current = key;
  /** The PRs of the milestone from the start, for the ship track. @req FR:reactor/focus/path.track */
  const baseKeys = useRef<string[]>([]);
  if (ship) for (const r of ship.rows) { const k = focusKey(r); if (!baseKeys.current.includes(k)) baseKeys.current.push(k); }
  const info = ship ? shipInfo(baseKeys.current, ship.rows, { done, snoozed, ...(key && !gone ? { cur: key } : {}) }) : undefined;
  const pickSeg = (sg: Seg) => { const at = order.indexOf(sg.key); if (at >= 0 && !done.includes(sg.key)) setCur(at); else if (sg.row) open(sg.row.url); };
  // A step whose PR stops needing the owner resolves from the state of the PR, from any surface. @req FR:reactor/focus/queue.live.gone
  // @req FR:reactor/focus/queue.live.gone.advance
  useEffect(() => {
    if (!gone || !key || !row) return;
    const k = key;
    const o = outcomeOf(rows.find((r) => focusKey(r) === k));
    const pr = `${repoName(row.repo)} ${row.number}`;
    setAuto((a) => ({ ...a, [k]: { label: o.label, what: o.what, pr, at: Date.now() } }));
    setOutcomes((x) => ({ ...x, [k]: { label: o.label, title: plain(cardTitle(row)) } }));
    const nd = [...doneRef.current, k];
    doneRef.current = nd;
    setDone(nd);
    setTimeout(() => {
      if (keyRef.current !== k) return;
      advance({ done: doneRef.current });
      setStepNote({ text: t('focusAutoNote', { what: o.what, pr }), from: k });
    }, 600);
  }, [gone, key]); // eslint-disable-line react-hooks/exhaustive-deps
  // The note shows on the next card only, and goes when the owner moves on.
  useEffect(() => { setStepNote((n) => (n ? (n.at === undefined ? (key !== n.from ? { ...n, at: key } : n) : n.at !== key ? undefined : n) : n)); setUpdated(undefined); }, [key]);
  // A PR that needs the owner again within 5 seconds brings the step back with the reason. @req FR:reactor/focus/queue.live.gone.undo
  useEffect(() => {
    for (const [k, a] of Object.entries(auto)) {
      const back = rows.find((r) => focusKey(r) === k);
      if (Date.now() - a.at > 5000 || !back || !waitsOnOwner(back) || !isStep(back) || !doneRef.current.includes(k)) continue;
      const nd = doneRef.current.filter((x) => x !== k);
      doneRef.current = nd;
      setDone(nd);
      setAuto((x) => { const { [k]: _gone, ...rest } = x; return rest; });
      setOutcomes((x) => { const { [k]: _o, ...rest } = x; return rest; });
      setStepNote(undefined);
      setOrder((o) => [k, ...o.filter((x) => x !== k)]);
      setCur(0);
      setMsg(S.focusAutoFail);
    }
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  // A step that only refreshed stays, with a small chip. @req FR:reactor/focus/queue.live.keep
  useEffect(() => {
    if (!key || !row || !byKey.has(key)) return;
    const sig = JSON.stringify([row.group, row.detail]);
    const prev = sigs.current.get(key);
    sigs.current.set(key, sig);
    if (prev !== undefined && prev !== sig) setUpdated(key);
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  // The card that leaves the screen goes into the history. @req FR:reactor/focus/back.history
  const shownKey = useRef(key);
  useEffect(() => {
    const left = shownKey.current;
    shownKey.current = key;
    if (left && left !== key && (backTo.current === undefined || backTo.current !== key)) setHistory((h) => [...h.filter((k) => k !== left), left]);
    backTo.current = undefined;
    setBackNote((n) => (n && n.at === key ? n : undefined));
  }, [key]);
  // @req FR:reactor/focus/card.advance.pane
  useEffect(() => { onShow(row); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const mark = () => { lastActive.current = Date.now(); };
    const ev = ['keydown', 'pointerdown', 'pointermove'] as const;
    for (const e of ev) window.addEventListener(e, mark, { passive: true });
    const id = setInterval(() => { spentMs.current += activeDelta(1000, Date.now(), lastActive.current, document.visibilityState === 'visible'); setSpent(spentMs.current); }, 1000);
    return () => { clearInterval(id); for (const e of ev) window.removeEventListener(e, mark); };
  }, []);
  // The keyboard focus moves to the title of a new card, never to a button, so a stray Enter or Space does nothing. @req FR:reactor/focus/a11y.focus.title
  useEffect(() => { root.current?.querySelector<HTMLElement>('[data-testid=focus-title]')?.focus(); }, [key, mode, boxMinutes]);
  const advance = (extra: Partial<typeof opts> = {}) => {
    const q = rebuild({ ...opts, ...extra });
    setCur(0);
    return q;
  };
  /** The send of the question card on screen. */
  const cardSend = useRef<(() => void) | undefined>(undefined);
  const fire = async (h: { row: QueueRow; kind: ActionKind; first?: () => Promise<void> }) => {
    await h.first?.();
    const res = await act(h.row, h.kind);
    if (res && typeof res === 'object' && 'failed' in res) throw new Error(String((res as { failed: string }).failed));
  };
  /** A send that failed stays in the report, marked, with a way to send it again. @req FR:reactor/focus/progress.summary.failed */
  // @req FR:reactor/focus/undo.error
  const failed = (h: { key: string; row: QueueRow; kind: ActionKind; label: string; first?: () => Promise<void> }, message: string) => {
    setOutcomes((o) => ({ ...o, [h.key]: { ...(o[h.key] ?? { label: h.label }), failed: true } }));
    setMsg(message, () => send(h));
  };
  const send = (h: { key: string; row: QueueRow; kind: ActionKind; label: string; first?: () => Promise<void> }) => {
    setOutcomes((o) => ({ ...o, [h.key]: { ...(o[h.key] ?? { label: h.label }), failed: false } }));
    fire(h).catch((e) => failed(h, errorText(e)));
  };
  // A send can fail while the owner is away, so the view reads the failures of the store. @req FR:reactor/focus/undo.hold.keep
  useEffect(() => {
    if (!failures.length) return;
    for (const f of failures) { acts.current.set(f.key, { kind: f.kind }); seen.current.set(f.key, f.row); failed(f, f.message); }
    holds.clearFailed();
  }, [failures]); // eslint-disable-line react-hooks/exhaustive-deps
  const hold = (r: QueueRow, kind: ActionKind, label: string, answer?: string, before?: () => Promise<void>) => {
    const k = focusKey(r);
    acts.current.set(k, { kind });
    setOutcomes((o) => ({ ...o, [k]: { label, ...(answer ? { answer } : {}), ...(kind === 'snooze' ? { until: new Date(nextMonday(now)).toISOString() } : {}), title: plain(cardTitle(r)) } }));
    // A snooze moves the PR out of the walkthrough, but costs no effort of the owner.
    const mins = kind === 'snooze' ? 0 : byKey.get(k)?.minutes ?? 0;
    // A retry after the action failed does not post the answer again.
    let sent = false;
    const first = before && (async () => { if (!sent) { await before(); sent = true; } });
    const more = first ? { first } : {};
    holds.add({ key: k, row: r, label, kind, mins, ...more }, () => fire({ row: r, kind, ...more }));
    const nextDone = [...done, k];
    setDone(nextDone);
    setUsed(used + mins);
    setMsg('');
    advance({ done: nextDone, usedMin: used + mins });
  };
  const undo = (which?: string) => {
    const h = holds.cancel(which);
    if (!h) return;
    const d = done.filter((x) => x !== h.key);
    const usedMin = Math.max(0, used - (done.includes(h.key) ? h.mins : 0));
    setDone(d);
    setUsed(usedMin);
    setSnoozed((s) => s.filter((x) => x !== h.key));
    const q = focusQueue(rows, { ...opts, done: d, usedMin });
    // An action of another walk has no card here, so the card on screen stays. @req FR:reactor/focus/undo.hold.keep.scope
    if (!q.some((c) => c.key === h.key)) { setBackNote({ text: t('focusBackCancelled', { action: h.label }), at: key }); return; }
    if (h.key !== key) backTo.current = h.key;
    setHistory((x) => x.filter((k) => k !== h.key));
    setOrder([h.key, ...q.map((c) => c.key).filter((k) => k !== h.key)]);
    setCur(0);
  };
  /** The card leaves this pass: the walk goes on, and the end of the queue shows the summary. @req FR:reactor/focus/layout.skip.end */
  // Skip on a question of a chat declines it in the chat. @req FR:reactor/chat/ask.decision
  const decisions = useDecisions();
  const skip = () => {
    if (!key) return;
    const asked = row?.detail?.question;
    if (asked?.source === 'chat') void decisions?.dismiss(asked);
    setSkipped([...skipped, key]); setCur(cur + 1);
  };
  // @req FR:reactor/focus/order.steer.later
  const snooze = () => { if (!row || !key) return; const s = [...snoozed, key]; setSnoozed(s); hold(row, 'snooze', S.focusSnooze); };
  const move = (d: number) => setCur((c) => Math.max(0, Math.min(order.length - 1, c + d)));
  /**
   * Goes back to the card shown before. A held action on it is cancelled and a skip is taken off; a card that cannot come back opens its PR, and says why.
   * @req FR:reactor/focus/back.unskip
   * @req FR:reactor/focus/back.held
   * @req FR:reactor/focus/back.sent
   */
  const goBack = () => {
    const k = history.at(-1);
    if (!k) return;
    setHistory((h) => h.slice(0, -1));
    const r = rows.find((x) => focusKey(x) === k) ?? seen.current.get(k);
    const pr = r ? `${repoName(r.repo)} ${r.number}` : k;
    const h = holds.held().find((x) => x.key === k);
    if (h) { undo(k); setHistory((x) => x.filter((y) => y !== k)); setBackNote({ text: t('focusBackCancelled', { action: h.label }), at: k }); return; }
    const stays = (why: 'focusBackSent' | 'focusBackGone') => { setBackNote({ text: t(why, { pr }), at: key }); if (r) open(r.url); };
    const sent = done.includes(k) && !auto[k];
    const unskipped = skipped.filter((x) => x !== k);
    const q = focusQueue(rows, { ...opts, skipped: unskipped, done: done.filter((x) => x !== k), snoozed: snoozed.filter((x) => x !== k) });
    if (sent) { stays('focusBackSent'); return; }
    if (!q.some((c) => c.key === k)) { stays('focusBackGone'); return; }
    backTo.current = k;
    setSkipped(unskipped);
    if (done.includes(k)) { setDone(done.filter((x) => x !== k)); setSnoozed((s) => s.filter((x) => x !== k)); }
    const at = order.indexOf(k);
    if (at >= 0) setCur(at); else { setOrder([k, ...order.filter((x) => x !== k)]); setCur(0); }
  };
  /** The fix runs, and the card is done: the PR leaves the walkthrough. */
  const doFix = async () => {
    if (!row || !key) return;
    let res: unknown;
    // @req FR:reactor/focus/states.action
    // @req FR:reactor/focus/states.action.stay
    // @req FR:reactor/focus/card.advance.none
    try { res = await onFix?.(row); } catch (e) { setMsg(errorText(e), () => void doFix()); return; }
    setMsg('');
    // A button that only goes to a page leaves the card: it clears when the cause clears. @req FR:reactor/focus/review.fix.stay
    if (res === 'navigated') return;
    setOutcomes((o) => ({ ...o, [key]: { label: 'Done', title: plain(cardTitle(row)) } }));
    const nd = [...done, key];
    setDone(nd);
    advance({ done: nd });
  };
  /** @req FR:reactor/sweep-driver/switch.untrusted.tools.note */
  const readHint = (a: CardAction) => (row && aiReadsOnly(row) && (a.kind === 'assist' || a.kind === 'sweep') ? S.aiReadOnly : undefined);
  const run = (a: CardAction) => {
    if (!row) return;
    if (a.run === 'review') { open(row.url, { external: true }); return; }
    if (a.run === 'answer') return;
    if (a.run === 'fix') { void doFix(); return; }
    if (a.kind === 'loop' || a.kind === 'loop-autopilot') { void pickAgent(a.kind); return; }
    hold(row, a.kind!, a.label);
  };
  /** Folds the added PRs in at their scored place; the card on screen stays. @req FR:reactor/focus/queue.live.fold */
  // @req FR:reactor/focus/queue.live.chip
  // @req FR:reactor/focus/queue.live.fold
  const fold = () => { const q = focusQueue(rows, opts).map((c) => c.key); setOrder(key ? [key, ...q.filter((k) => k !== key)] : q); setCur(0); };
  /** @req FR:reactor/focus/enter.resume.clear */
  const startOver = () => {
    const o = { now, mode, ...(boxMinutes ? { boxMinutes } : {}) };
    setSkipped([]); setSnoozed([]); setDone([]); setPinned([]); setUsed(0); setMsg('');
    spentMs.current = 0; setSpent(0); setOutcomes({}); startedAt.current = new Date(now).toISOString();
    setOrder(focusQueue(rows, o).map((c) => c.key));
    setCur(0);
  };
  /** @req FR:reactor/focus/batch.box.over */
  const moreTime = () => { const m = (boxMinutes ?? 0) + MORE_MINUTES; setBox(m); setOrder(focusQueue(rows, { ...opts, boxMinutes: m }).map((c) => c.key)); setCur(0); };

  const q0 = key ? item(row!) : undefined;
  const q = useMemo(() => (q0 ? plainItem(q0) : undefined), [q0]);
  const { primary, alternatives } = row ? cardActions(row, !!q) : { primary: undefined, alternatives: [] };
  const all = [primary, ...alternatives].filter((a): a is CardAction => !!a);

  /** What an agent reads: the same card and actions the owner sees. @req FR:reactor/focus/agent.read.card */
  const extras = [{ id: 'skip', label: S.focusSkip }, { id: 'snooze', label: S.focusSnooze }, { id: 'undo', label: S.focusUndo }];
  const snapshot = (): FocusSnapshot => ({
    on: true, position: Math.min(done.length + cur + 1, order.length + done.length), total: order.length + done.length, minutesLeft: left, mode,
    queue: order.map((k) => byKey.get(k)).filter((c): c is NonNullable<typeof c> => !!c).map((c) => ({ pr: c.key, title: cardTitle(c.row), why: c.why, minutes: c.minutes })),
    ...(row && key ? { current: { pr: key, title: cardTitle(row), why: card?.why ?? '', recommendation: oneLine([row.detail?.decision?.title, row.detail?.verdict, row.detail?.why].find((x) => !isBare(x)) ?? S.focusNoRec), ...(primary && primary.run !== 'answer' ? { primary: { id: primary.id, label: primary.label } } : {}), alternatives: [...alternatives.map((a) => ({ id: a.id, label: a.label })), ...extras], ...(q ? { question: true } : {}) } } : {}),
  });
  const sig = useRef('');
  useEffect(() => {
    if (!agent) return;
    const snap = finished || empty ? { on: false } : snapshot();
    const j = JSON.stringify(snap);
    if (j !== sig.current) { sig.current = j; agent.publish(snap as FocusSnapshot); }
  });
  // @req FR:reactor/focus/agent.read.off
  useEffect(() => () => { agent?.publish({ on: false }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** A command of an agent runs the path of the control it names. @req FR:reactor/focus/agent.act.same */
  const cmdRef = useRef<(c: FocusCommand) => void>(() => undefined);
  cmdRef.current = (c) => {
    if (c.type === 'skip') skip();
    else if (c.type === 'later') snooze();
    else if (c.type === 'next') move(1);
    else if (c.type === 'prev') move(-1);
    else if (c.type === 'undo') undo();
    else if (c.type === 'exit') onExit(row);
    else if (c.type === 'run') {
      const id = c.action ?? primary?.id;
      if (id === 'skip') skip(); else if (id === 'later' || id === 'snooze') snooze(); else if (id === 'undo') undo();
      else { const a = all.find((x) => x.id === id); if (a) run(a); }
    } else if (c.type === 'answer') {
      const box = root.current?.querySelector('.rx-qc');
      if (!box) return;
      if (c.option) box.querySelectorAll<HTMLInputElement>('.rx-qopts input')[c.option - 1]?.click();
      if (c.button) [...box.querySelectorAll<HTMLButtonElement>('.rx-qact button')].find((b) => b.textContent?.trim().toLowerCase() === c.button!.toLowerCase())?.click();
    }
  };
  useEffect(() => agent?.onCommand((c) => cmdRef.current(c)), [agent]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // A dialog over Focus keeps its own keys, Esc included. @req FR:reactor/focus/keys.exit
      if (el?.closest('.fui-DialogSurface') && !helpRef.current) return;
      const typing = !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      // Esc closes the popover first, then leaves. An open menu takes Esc to close itself. @req FR:reactor/focus/keys.exit
      if (e.key === 'Escape') {
        if (typing || el?.closest('.fui-DialogSurface, [role=menu]') || el?.getAttribute('aria-expanded') === 'true') return;
        e.preventDefault(); if (helpRef.current || dialogClosed.current) { closeHelp(); return; } onExit(row); return;
      }
      // Only a key with Cmd or Ctrl acts, and never from a text field. @req FR:reactor/focus/keys.mod
      const id = focusKeyId({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
      if (!id || typing || e.defaultPrevented) return;
      // @req FR:reactor/focus/keys.sheet
      if (id === 'help') { e.preventDefault(); setHelp(!helpRef.current); return; }
      if (helpRef.current) return;
      // @req FR:reactor/focus/keys.accept.mod
      if (id === 'primary') { if (el?.closest('.rx-qc')) return; e.preventDefault(); if (row) { if (cardSend.current) cardSend.current(); else if (primary) run(primary); } else sumRef.current?.enter(); }
      // @req FR:reactor/focus/keys.move.mod
      // @req FR:reactor/focus/keys.move.safe
      else if (id === 'next') { e.preventDefault(); move(1); }
      else if (id === 'back') { e.preventDefault(); goBack(); }
      // @req FR:reactor/focus/keys.undo
      else if (id === 'undo') { e.preventDefault(); undo(); }
    };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  });

  const counts = useMemo(() => ({ all: focusQueue(rows, { ...opts, mode: 'all' }).length, quick: focusQueue(rows, { ...opts, mode: 'quick' }).length, ...Object.fromEntries(BOXES.map((m) => [`box${m}`, focusQueue(rows, { ...opts, mode: 'box', boxMinutes: m }).length])) } as Record<string, number>), [rows, pinned, skipped, done, snoozed, used]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The current card and the cards after it. @req FR:reactor/focus/view.header.sum */
  const left = order.slice(cur).reduce((n, k) => n + (byKey.get(k)?.minutes ?? 0), 0);
  const total = order.length + done.length;
  const waiting = rows.some(waitsOnOwner);
  const empty = !waiting && order.length === 0;
  const finished = !card && !gone && !row;
  const moreTimeOn = mode === 'box' && finished && focusQueue(rows, { ...opts, mode: 'all' }).length > 0;

  // The walkthrough is saved at each change; a finished one starts clean next time. @req FR:reactor/focus/enter.resume
  useEffect(() => {
    const at = new Date(now).toISOString();
    const choice = { mode, ...(boxMinutes ? { boxMinutes } : {}) };
    if (finished || empty) saveRef.current?.({ on: false, ...choice, skipped: [], snoozed: [], done: [], pinned: [], usedMin: 0, startedAt: at, spentMs: 0, savedAt: at });
    else saveRef.current?.({ on: true, ...(scopeOf ? { scope: scopeOf } : {}), ...choice, ...(key ? { current: key } : {}), skipped, snoozed, done, pinned, usedMin: used, startedAt: startedAt.current, spentMs: spentMs.current, savedAt: at, outcomes });
  }, [key, mode, boxMinutes, skipped, snoozed, done, pinned, used, finished, empty, outcomes]); // eslint-disable-line react-hooks/exhaustive-deps
  const g = row ? (row.detail?.pinned && row.detail.pinnedFrom ? row.detail.pinnedFrom : row.group) : undefined;
  // `Pending review` says nothing about one PR. @req FR:reactor/focus/layout.context.review
  const groupName = g === 'autopilot' && !row?.detail?.approved ? S.focusFactNotApproved : g ? plain(groupTitle(g)) : '';
  const choice = mode === 'box' ? `box${boxMinutes}` : mode;
  const pick = (v: string) => { const m = v === 'all' ? 'all' : v === 'quick' ? 'quick' : 'box'; setMode(m); setBox(m === 'box' ? Number(v.slice(3)) : undefined); rebuild({ ...opts, mode: m, ...(m === 'box' ? { boxMinutes: Number(v.slice(3)) } : {}) }); setCur(0); };

  /** Only the options that change the set show. @req FR:reactor/focus/view.commands.show */
  const filterOptions = useMemo(() => {
    const label = (v: string) => (v === 'all' ? S.focusShowAll : v === 'quick' ? S.focusQuick : t('focusBox', { m: Number(v.slice(3)) }));
    const out: { value: string; label: string }[] = [{ value: 'all', label: `${label('all')} · ${counts.all}` }];
    const seenN = new Set([counts.all ?? 0]);
    for (const v of ['quick', ...BOXES.map((m) => `box${m}`)]) {
      const n = counts[v] ?? 0;
      if (v === choice || (n > 0 && !seenN.has(n))) { out.push({ value: v, label: `${label(v)} · ${n}` }); seenN.add(n); }
    }
    return out;
  }, [counts, choice]);
  // @req FR:reactor/focus/view.commands.over
  const hasProgress = done.length + skipped.length + snoozed.length > 0;
  const api = useRef({ pick, startOver, exit: () => onExit(row), keys: () => setHelp(true) });
  api.current = { pick, startOver, exit: () => onExit(row), keys: () => setHelp(true) };
  // @req FR:reactor/focus/queue.scope.label
  // @req FR:reactor/focus/progress.line.values
  // @req FR:reactor/focus/view.header.sub
  // @req FR:reactor/focus/progress.line.live
  const chromeSig = JSON.stringify([info?.cleared, info?.m, finished ? total : Math.min(done.length + cur + 1, total), total, finished ? 0 : left, choice, filterOptions, hasProgress]);
  useEffect(() => {
    onChrome?.({ ...(info && ship ? { ship: { n: info.cleared, m: info.m, name: `${repoName(ship.rows[0]?.repo ?? '')} ${ship.name}`.trim(), ...(dueChip(ship.dueOn, now) ? { due: dueChip(ship.dueOn, now)! } : {}) } } : {}), n: finished ? total : Math.min(done.length + cur + 1, total), m: total, minutes: finished ? 0 : left, filter: { value: choice, options: filterOptions, pick: (v) => api.current.pick(v) }, ...(hasProgress ? { startOver: () => api.current.startOver() } : {}), keys: () => api.current.keys(), exit: () => api.current.exit() });
  }, [chromeSig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onChrome?.(undefined), []); // eslint-disable-line react-hooks/exhaustive-deps

  const extra = row ? extraOf(row) : {};
  const unblocks = row ? unblocksOf(row, rows) : [];
  const more = plain(extra.moreContext ?? '');
  // The one text of the card is the question of the decision; a bare verdict word is never shown. @req FR:reactor/decisions/quality.card
  const recText = (d: NonNullable<typeof row>['detail']): string => d?.decision?.title ?? [d?.verdict, d?.why].find((x) => !isBare(x)) ?? '';
  const rec = row ? plain(oneLine(recText(row.detail))) : '';
  const brief = plain(row?.detail?.brief ?? '');
  const body = brief || rec;
  const dec = row && !q ? decisionOf(row) : undefined;
  const preparing = false;
  // A draft PR of the owner takes one line about the PR in place of general words. @req FR:reactor/focus/layout.question.plain.autopilot.draft
  const draftPilot = !!row && !q && !dec && primary?.kind === 'autopilot' && !!row.detail?.draft && !!row.detail?.mine;
  const [lines, setLines] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!draftPilot || !key || lines[key] !== undefined || !tldr) return;
    void tldr(key).then((x) => setLines((l) => ({ ...l, [key]: x ?? '' })), () => undefined);
  }, [draftPilot, key, tldr]); // eslint-disable-line react-hooks/exhaustive-deps
  const manual = false;
  const verdict = row && !q && !preparing ? verdictOf(row) : undefined;
  const heading = draftPilot ? S.focusReviewPilot : preparing ? S.focusPreparing : manual ? S.focusPlainReview : verdict === 'approve' ? S.focusVerdictApprove : verdict === 'request-changes' ? S.focusVerdictChanges : verdict === 'discuss' ? S.focusVerdictDiscuss : plain(extra.doNext || (primary ? plainAction(primary) : ''));
  const concerns = (row?.detail?.concerns ?? []).map(plain).filter(Boolean);
  const concernsMore = Math.max(0, (row?.detail?.concernsTotal ?? concerns.length) - 3);
  const sz = row?.detail?.size;
  const secondary = preparing ? undefined : alternatives.find((a) => a.id !== 'done' && a.id !== 'ready' && a.kind !== 'loop' && a.kind !== 'loop-autopilot');
  const overflow = alternatives.filter((a) => a !== secondary);

  // Review, Loop, and Loop then Autopilot, for the PR of the owner when the host lists them. Never the primary. @req FR:reactor/actions/loop.menu
  const pickAgent = async (k: ActionKind) => { if (!row) return; if (k !== 'review' && onAgent && !(await onAgent())) return; hold(row, k, actionName(k)); };
  /** Shows whenever there is a card to go back to. @req FR:reactor/focus/back.show */
  const backBtn = (size: 'small' | 'large' = 'small') => (history.length > 0 ? <Button appearance="secondary" size={size} data-testid="focus-back-card" onClick={goBack}>{S.focusBackCard}</Button> : null);
  const overflowMenu = (
    <Menu>
              <MenuTrigger disableButtonEnhancement><Button appearance="subtle" data-testid="focus-overflow" icon={<MoreHorizontal16Regular />} aria-label={S.focusMoreActions} title={S.focusMoreActions} /></MenuTrigger>
              <MenuPopover className="rx-menu"><MenuList>
                {!q && overflow.map((x) => <MenuItem key={x.id} data-testid={`focus-alt-${x.id}`} onClick={() => run(x)}>{x.label}</MenuItem>)}
                <MenuItem data-testid="focus-snooze" onClick={snooze}>{S.focusSnoozeMonday}</MenuItem>
              </MenuList></MenuPopover>
            </Menu>
  );

  /** The report at the end of the queue: what moved, what waits for later, and what still waits. @req FR:reactor/focus/progress.summary */
  const sumKeys = { moved: done.filter((k) => !snoozed.includes(k)), snoozed, skipped: skipped.filter((k) => !done.includes(k)) };
  const waitCards = finished ? focusQueue(rows, { now, mode: 'all', pinned, done, snoozed, skipped: [], usedMin: 0 }).filter((c) => !skipped.includes(c.key)) : [];
  // @req FR:reactor/focus/states.empty.back
  const sumCase = summaryCase(sumKeys.moved.length, waitCards.length + sumKeys.skipped.length);
  const openNext = () => { if (mode !== 'all') pick('all'); else advance({}); };
  /** The chip of added PRs: inline after the count, one button that adds them to the path. @req FR:reactor/focus/path.new */
  const newChip = fresh.length > 0 ? <Button size="small" appearance="secondary" className="rx-fo-new" data-testid="focus-new" onClick={fold}>{t(fresh.length === 1 ? 'focusNewPr' : 'focusNewPrs', { n: fresh.length })}</Button> : null;
  const goAgain = () => { setSkipped([]); const q2 = focusQueue(rows, { ...opts, skipped: [] }); setOrder(q2.map((c) => c.key)); setCur(0); };
  const nextCard = waitCards[0];
  const clamp = (x: string, n: number) => (x.length > n ? `${x.slice(0, n - 1).trimEnd()}…` : x);
  const mainIs = sumCase === 'clear' ? 'back' : sumCase === 'nothing' || !nextCard ? (sumKeys.skipped.length ? 'again' : 'back') : 'next';
  sumRef.current = finished ? { enter: mainIs === 'next' ? openNext : mainIs === 'again' ? goAgain : () => onExit() } : undefined;
  useEffect(() => { if (finished) head.current?.focus(); }, [finished]);
  const PAST: Record<string, string> = { Approve: 'Approved', 'Request changes': 'Asked for changes', 'Take out of draft': 'Marked ready', Autopilot: 'Set to Autopilot', 'Mark live test done': 'Marked done', Done: 'Marked done', Assign: 'Assigned', Answered: 'Answered' };
  const whyOf = (w: string) => ({ decide: 'Waiting on your answer', approve: 'Needs your review', review: 'Needs your review', autopilot: 'Ready for Autopilot', publish: 'Ready to publish', validate: 'Needs a live test' } as Record<string, string>)[w.trim().toLowerCase()] ?? plain(w);
  const prLine = (k: string, detail: string) => { const r = seen.current.get(k); return r ? { k, title: plain(cardTitle(r)), ref: prName(r.repo, r.number), detail } : undefined; };
  const li = (x: NonNullable<ReturnType<typeof prLine>>, icon: string, out?: ReactNode) => (
    <li key={x.k} className="rx-fo-sr" data-testid="focus-sum-row">
      <span className={`rx-fo-si rx-fo-si-${icon}`} aria-hidden />
      <span className="rx-fo-st"><span className="rx-fo-sn" title={x.title}>{x.title}</span><span className="rx-fo-sd">{[x.ref, x.detail].filter(Boolean).join(' · ')}</span></span>
      {out && <span className="rx-fo-so">{out}</span>}
    </li>
  );
  /** A section lists up to 5 rows, and the rest behind a button. @req FR:reactor/focus/progress.summary.more */
  const sec = (id: string, label: string, items: ReactNode[], n: number, note?: string) => (n === 0 ? null : (
    <section className="rx-fo-ss" aria-labelledby={`${uid}-${id}`}>
      <h2 id={`${uid}-${id}`} className="rx-fo-sh">{label}<span>{n}</span></h2>
      {note && <p className="rx-fo-sdn">{note}</p>}
      <ul className="rx-fo-sl">{showAll[id] ? items : items.slice(0, SUM_ROWS)}</ul>
      {!showAll[id] && items.length > SUM_ROWS && <Button appearance="transparent" size="small" className="rx-fo-smore" data-testid={`focus-sum-more-${id}`} onClick={() => setShowAll({ ...showAll, [id]: true })}>{t('focusShowMore', { n: items.length - SUM_ROWS })}</Button>}
    </section>
  ));
  /** Sends a failed action again. @req FR:reactor/focus/progress.summary.failed */
  const retry = (k: string) => {
    const r0 = seen.current.get(k); const a0 = acts.current.get(k);
    if (!r0 || !a0) return;
    setOutcomes((o) => ({ ...o, [k]: { ...(o[k] as FocusOutcome), failed: false } }));
    fire({ row: r0, ...a0 }).catch((e) => failed({ key: k, row: r0, kind: a0.kind, label: outcomes[k]?.label ?? '' }, errorText(e)));
  };
  const failedKeys = sumKeys.moved.filter((k) => outcomes[k]?.failed);
  const heldKeys = new Set(held.map((h) => h.key));
  const movedRows = sumKeys.moved.map((k) => { const o = outcomes[k]; const x = prLine(k, o?.answer ? `Answered: ${clamp(plain(o.answer), 48)}` : PAST[o?.label ?? ''] ?? o?.label ?? 'Done'); return x && !x.title && o?.title ? { ...x, title: o.title } : x; }).filter((x): x is NonNullable<typeof x> => !!x);
  const laterRows = [
    ...sumKeys.snoozed.map((k) => { const u = outcomes[k]?.until; const x = prLine(k, ''); return x && li(x, 'moon', u ? backText(Date.parse(u), now) : undefined); }),
    ...sumKeys.skipped.map((k) => { const x = prLine(k, whyOf(byKey.get(k)?.why ?? '')); return x && li(x, 'skip', S.focusFirstAgain); }),
  ].filter(Boolean);
  const note = mode === 'quick' ? S.focusLeftQuick : mode === 'box' ? t('focusLeftBox', { m: boxMinutes ?? 0 }) : undefined;
  const sumLine = [
    sumKeys.moved.length ? `${sumKeys.moved.length} moved forward` : '',
    sumKeys.snoozed.length + sumKeys.skipped.length ? `${sumKeys.snoozed.length + sumKeys.skipped.length} for later` : '',
    waitCards.length ? `${waitCards.length} still waiting` : '',
    held.length ? `${held.length} not sent yet` : '',
    spentText(spent),
  ].filter(Boolean).join(' · ');
  const report = (
    <div className="rx-fo-sum" data-testid="focus-summary">
      {sumCase === 'clear' && <span className="rx-fo-mark rx-fo-mark-full" aria-hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 12.5l4 4 8-9" /></svg></span>}
      {sumCase === 'some' && <span className="rx-fo-mark" aria-hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 12.5l4 4 8-9" /></svg></span>}
      <h1 ref={head} tabIndex={-1} className="rx-fo-sh1">{sumCase === 'clear' ? S.focusSumClear : sumCase === 'nothing' ? S.focusSumNothing : S.focusSumSome}</h1>
      <p className="rx-fo-sline" data-testid="focus-sum-line">{sumLine}</p>
      {failedKeys.length > 1 && <Callout tone="critical"><span className="rx-sbt">{t('focusFailedMany', { n: failedKeys.length })}</span><Button size="small" appearance="secondary" onClick={() => failedKeys.forEach(retry)}>{S.focusTryAll}</Button></Callout>}
      {sec('moved', S.focusSecMoved, movedRows.map((x) => li(x, outcomes[x.k]?.failed ? 'fail' : 'check', outcomes[x.k]?.failed ? <><span className="rx-fo-fail">{S.focusDidNotSend}</span><Button size="small" appearance="transparent" onClick={() => retry(x.k)}>{S.focusTryAgain}</Button></> : heldKeys.has(x.k) ? S.focusSending : undefined)), movedRows.length)}
      {sec('later', S.focusSecLater, laterRows as ReactNode[], laterRows.length)}
      {sec('wait', S.focusSecWait, waitCards.slice(0, 3).map((c) => li({ k: c.key, title: plain(cardTitle(c.row)), ref: prName(c.row.repo, c.row.number), detail: [whyOf(c.why), `~${c.minutes} min`].filter(Boolean).join(' · ') }, 'dot')), waitCards.length, note)}
      <div className="rx-fo-acts" role="group" aria-label={S.focusActions}>
        {moreTimeOn && <Button appearance="primary" size="large" data-testid="focus-more-time" onClick={moreTime}>{S.focusMore}</Button>}
        {mainIs === 'next' && nextCard && <Button appearance={moreTimeOn ? 'secondary' : 'primary'} size="large" {...(moreTimeOn ? {} : { 'data-primary': true })} data-testid="focus-open-next" aria-label={t('focusOpenNextAria', { pr: prName(nextCard.row.repo, nextCard.row.number), title: plain(cardTitle(nextCard.row)) })} onClick={openNext}>{t('focusOpenNext', { pr: prName(nextCard.row.repo, nextCard.row.number), title: clamp(plain(cardTitle(nextCard.row)), 32) })}</Button>}
        {mainIs === 'again' && <Button appearance="primary" size="large" data-primary data-testid="focus-again" onClick={goAgain}>{S.focusAgain}</Button>}
        {mainIs === 'back' && <Button appearance="primary" size="large" data-primary data-testid="focus-back" onClick={() => onExit()}>{S.focusBack}</Button>}
        {mainIs === 'next' && sumKeys.skipped.length > 0 && <Button appearance="secondary" size="large" data-testid="focus-again" onClick={goAgain}>{S.focusAgain}</Button>}
        {mainIs === 'again' && <Button appearance="secondary" size="large" data-testid="focus-back" onClick={() => onExit()}>{S.focusBack}</Button>}
        {mainIs === 'next' && <Button appearance="subtle" size="large" data-testid="focus-back" onClick={() => onExit()}>{S.focusBack}</Button>}
        {backBtn('large')}
      </div>
    </div>
  );

  return (
    <div className="rx-focus" ref={root} role="region" aria-label={S.focusTitle} data-testid="focus-view">
      <Dialog open={help} onOpenChange={(_, d) => { if (!d.open) closeHelp(); }}>
        <DialogSurface className="rx-keys" aria-label={S.focusSheet} data-testid="focus-sheet">
          <DialogBody>
            <DialogTitle>{S.focusSheet}</DialogTitle>
            <DialogContent>
              <dl>{focusSheet(detectPlatform()).map(([k, w]) => <div key={k} className="rx-keyrow"><dt><kbd>{k}</kbd></dt><dd>{S[w]}</dd></div>)}</dl>
            </DialogContent>
            <DialogActions><Button appearance="primary" data-testid="focus-sheet-close" onClick={() => closeHelp()}>{S.focusSheetClose}</Button></DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      {ship && info && (
        <div className="rx-sh-wrap" data-testid="focus-ship">
          <FocusRail keys={[...done, ...order]} at={key ?? ''} done={done} {...(row && key ? { onSkip: skip, ...(history.length > 0 ? { onBack: goBack } : {}) } : {})}
            track={<ShipTrack info={info} line={t('focusTrackLine', { n: info.cleared, m: info.m, need: info.needs, ai: info.ai + info.others })} onPick={pickSeg} />} />
          <div className="rx-sh-line" data-testid="focus-track-line"><span><b>{t('focusCleared', { n: info.cleared, m: info.m })}</b>{newChip}</span><span>{t('focusSplitLine', { need: info.needs, ai: info.ai })}{info.others > 0 ? t('focusSplitOthers', { n: info.others }) : ''}{info.snoozed > 0 ? t('focusSplitSnoozed', { n: info.snoozed }) : ''}</span></div>
        </div>
      )}
      {/* @req FR:reactor/focus/progress.track */}
      {!(ship && info) && row && key && <FocusRail keys={[...done, ...order]} at={key} done={done} onSkip={skip} {...(history.length > 0 ? { onBack: goBack } : {})} />}
      {/* @req FR:reactor/focus/queue.live.chip */}
      {!ship && newChip}
      {/* @req FR:reactor/focus/a11y.region */}
      {/* @req FR:reactor/focus/a11y.announce */}
      <p className="rx-fo-live" role="status" aria-live="polite">{row ? t('focusLive', { title: cardTitle(row), why: card?.why ?? '', n: done.length + cur + 1, total }) : ''}</p>
      {/* @req FR:reactor/focus/states.stale */}
      {stale && <Callout tone="warn" data-testid="focus-stale"><span className="rx-sbt">{stale}</span></Callout>}
      {backNote && backNote.at === key && <Callout tone="info" data-testid="focus-back-note"><span className="rx-sbt" role="status">{backNote.text}</span></Callout>}
      {alert && (
        <Callout tone="critical">
          <span className="rx-sbt">{alert.text}</span>
          {/* @req FR:reactor/focus/states.action.retry */}
          {alert.again && <Button size="small" appearance="secondary" onClick={() => { const again = alert.again!; setAlert(undefined); again(); }}>{S.focusTryAgain}</Button>}
          {/* @req FR:reactor/focus/states.action.dismiss */}
          <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label={S.focusDismiss} title={S.focusDismiss} onClick={() => setAlert(undefined)} />
        </Callout>
      )}
      {ship && info && (finished || (empty && done.length === 0)) && (() => {
        // @req FR:reactor/focus/path.blocked
        const kind = finishOf(info);
        const skippedN = info.segs.filter((x) => (x.state === 'step' || x.state === 'cur') && skipped.includes(x.key)).length;
        const why = [skippedN > 0 ? t('focusStillSkipped', { n: skippedN }) : '', info.needs - skippedN > 0 ? t('focusStillFiltered', { n: info.needs - skippedN }) : ''].filter(Boolean).join(', ');
        const title = { still: t('focusStill', { n: info.needs }), snoozed: t('focusSnoozedTitle', { n: info.snoozed }), idle: S.focusIdle, almost: t('focusAlmost', { name: ship.name }), ready: t('focusReady', { name: ship.name }) }[kind];
        const line = { still: t('focusStillLine', { why }), snoozed: S.focusSnoozedLine, idle: t('focusIdleLine', { n: info.ai + info.others }), almost: t('focusAlmostLine', { n: info.passed }), ready: t('focusReadyLine', { m: info.m }) }[kind];
        const goThem = () => { setMode('all'); setBox(undefined); setSkipped([]); const q2 = focusQueue(rows, { ...opts, mode: 'all', boxMinutes: undefined, skipped: [] } as typeof opts); setOrder(q2.map((c) => c.key)); setCur(0); };
        return (
          <div className="rx-sh-end" data-testid="focus-ship-end">
            <h2 tabIndex={-1} ref={head} data-testid="focus-ship-title">{title}</h2>
            <p>{line}</p>
            <div className="rx-fo-acts" role="group" aria-label={S.focusActions}>
              {kind === 'still' && <Button appearance="primary" size="large" data-primary data-testid="focus-go-them" onClick={goThem}>{t('focusGoThem', { n: info.needs })}</Button>}
              {kind === 'ready' && <Button appearance="primary" size="large" data-primary data-testid="focus-open-milestone" onClick={() => open(ship.url) /* @req FR:reactor/focus/path.finish.open */}>{S.focusOpenMilestone}</Button>}
              <Button appearance={kind === 'ready' || kind === 'still' ? 'secondary' : 'primary'} size="large" data-testid="focus-back" onClick={() => onExit()}>{S.focusBack}</Button>
              {kind !== 'still' && backBtn('large')}
            </div>
          </div>
        );
      })()}
      {/* @req FR:reactor/focus/states.empty */}
      {/* @req FR:reactor/focus/states.empty.count @req FR:reactor/focus/states.empty.scope @req FR:reactor/focus/states.empty.clear @req FR:reactor/focus/states.empty.back */}
      {!ship && empty && done.length === 0 && (() => {
        const inScope = new Set(rows.map((r) => focusKey(r).toLowerCase()));
        const outside = boardRows.filter((r) => waitsOnOwner(r) && !inScope.has(focusKey(r).toLowerCase())).length;
        return (
          <div className="rx-fo-empty" data-testid="focus-empty">
            <h3>{outside > 0 ? S.focusEmptyScope : S.focusClear2}</h3>
            <p>{t('focusEmptyWorking', { n: boardRows.filter((r) => classify(r).state === 'ai').length })}{outside > 0 ? ` ${t('focusEmptyOutside', { n: outside })}` : ''}</p>
            <div className="rx-fo-acts">
              {outside > 0 && onClearScope && <Button appearance="primary" onClick={onClearScope}>{S.focusClearFilter}</Button>}
              <Button appearance={outside > 0 && onClearScope ? 'secondary' : 'primary'} onClick={() => onExit()}>{S.focusBack}</Button>
            </div>
          </div>
        );
      })()}
      {(!ship && finished && !(empty && done.length === 0)) && report}
      {row && isFollowupRow(row) && (
        <article className="rx-fo-card" aria-label={plain(row.followup.title)} data-testid="focus-card" data-pr={key}>
          <TaskCard key={key} row={row} open={open} sendRef={cardSend} onHold={(a, post) => hold(row, 'done', 'Answered', a, post)} {...(q ? { item: q } : {})} extra={null} />
        </article>
      )}
      {row && !isFollowupRow(row) && (
        <article className="rx-fo-card" aria-label={plain(cardTitle(row))} data-testid="focus-card" data-pr={key}>
  {/* About the card before, so it sits above this one. @req FR:reactor/focus/queue.live.gone.advance.note */}
          {stepNote && stepNote.at === key && <p className="rx-fo-note" data-testid="focus-note">{stepNote.text}</p>}
          <div className="rx-fo-refline">
            <a className="rx-fo-ref" data-testid="focus-ref" href={row.url} {...linkOpen(row.url, open)}>{repoName(row.repo)} {row.number}</a>
            <Labels labels={extra.labels} />
            {row.detail?.milestone && <span className="rx-fo-ms" data-testid="focus-milestone">{/* The header of a milestone walk shows the date already. @req FR:reactor/focus/layout.context.due */}<SignpostIcon />{[unAliased(plain(row.detail.milestone.name), row.repo), ship ? undefined : dueChip(row.detail.milestone.dueOn, now)?.text].filter(Boolean).join(' · ')}</span>}
            {renderAgent && <div className="rx-fo-agent" data-testid="focus-agent">{renderAgent(row)}</div>}
          </div>
          <h2 className="rx-fo-title" data-testid="focus-title" tabIndex={-1}>{plain(cardTitle(row))}</h2>
          <div className="rx-fo-ctx" data-testid="focus-context">
            {/* The state and the time only: the milestone shows in the top line. @req FR:reactor/focus/layout.context.state */}
            {/* @req FR:reactor/focus/card.content.why @req FR:reactor/focus/order.why */}
            {card && !preparing && !manual && <p className="rx-fo-why" data-testid="focus-next">{card.why}</p>}
            <p className="rx-fo-why" data-testid="focus-why">{[preparing || manual ? '' : groupName, sz ? t('focusSize', { files: sz.files, added: sz.added, deleted: sz.deleted }) : '', card && (preparing || manual) ? `${card.minutes} min` : ''].filter(Boolean).join(' · ')}{updated === key && <span className="rx-fo-upd" data-testid="focus-updated">{S.focusUpdated}</span>}</p>
            {/* The state of an agent run on this step, until it finishes and the step moves on. @req FR:reactor/focus/queue.live.agent */}
            {(() => { const w = row.intents?.find((i) => i.status !== 'failed'); return w ? <Callout tone="info" data-testid="focus-working" data-state={w.status}><span className="rx-sbt">{w.status === 'running' ? S.focusIntentRunning : S.focusIntentQueued}</span></Callout> : null; })()}
            {key && auto[key] && !gone && <Callout tone="info" data-testid="focus-resolved"><span className="rx-sbt">{auto[key]!.label}</span></Callout>}
            {unblocks.length > 0 && (
              <div className="rx-fo-unb">
                <button type="button" className="rx-fo-tg" data-testid="focus-unblocks" aria-expanded={unOpen} aria-controls={`${uid}-unb`} onClick={() => setUnOpen(!unOpen)}><ChevronRight16Regular aria-hidden /><span>{unblocks.length === 1 ? S.focusUnblocks1 : t('focusUnblocksN', { n: unblocks.length })}</span></button>
                {unOpen && <ul id={`${uid}-unb`} aria-label={S.focusUnblocksList}>{unblocks.map((u) => <li key={`${u.repo}#${u.number}`} title={plain(`${prName(u.repo, u.number)} ${u.title}`)}>#{u.number} {plain(u.title)}</li>)}</ul>}
              </div>
            )}
          </div>
          <section className="rx-fo-q" aria-label={S.focusQuestion}>
            {dec
              // A new PR or question set starts a new card. @req FR:reactor/focus/card.decision.key
              ? <DecisionCard key={`${key}:${dec.map((d) => d.question).join()}`} sendRef={cardSend} questions={dec} row={row} now={now} open={open} onAnswer={(a) => hold(row, 'done', 'Answered', a, onReply && (() => onReply(row, a)))} onOpenPr={() => open(row.url, { external: true })} extra={<><Button appearance="secondary" size="small" data-testid="focus-open-pr" onClick={() => open(row.url, { external: true })}>{S.focusOpenPr}</Button>{overflowMenu}</>} />
              : q
              ? <DecisionSet key={`${key}:${q.set.id}`} sendRef={cardSend} set={q.set} prKey={q.prKey} open={open} onHold={(a, post) => hold(row, 'done', 'Answered', a, post)} extra={overflowMenu} {...(onRestate ? { onRestate: () => onRestate(row) } : {})} />
              : (
              <>
                  {preparing ? <div className="rx-fo-prep" role="status" aria-busy="true"><Spinner size="tiny" /><h3 className="rx-fo-h3" data-testid="focus-ask">{heading}</h3></div> : <h3 className="rx-fo-h3" data-testid="focus-ask" title={heading}>{heading}</h3>}
                  {/* @req FR:reactor/focus/layout.question.plain.autopilot */}
                  {draftPilot && key && lines[key] && <p className="rx-fo-brief" data-testid="focus-tldr">{lines[key]}</p>}
                  {primary?.kind === 'autopilot' && !draftPilot && <p className="rx-fo-brief" data-testid="focus-does">{S.focusAutopilotDoes}</p>}
                  {!preparing && !draftPilot && brief && <p className="rx-fo-brief" data-testid="focus-brief">{brief}</p>}
                  {!preparing && !draftPilot && !brief && rec && <p className="rx-fo-brief" data-testid="focus-rec" title={rec}>{rec}</p>}
                  {!preparing && concerns.length > 0 && (
                    <ul className="rx-fo-concerns" data-testid="focus-concerns" aria-label={S.focusConcerns}>{concerns.slice(0, 3).map((c) => <li key={c}>{c}</li>)}</ul>
                  )}
                  {!preparing && concernsMore > 0 && <p className="rx-fo-cmore" data-testid="focus-concerns-more">{t('focusConcernsMore', { n: concernsMore })}</p>}
                  {preparing ? <div className="rx-fo-skel" aria-hidden data-testid="focus-skel"><span /><span /></div> : <div className="rx-fo-acts" role="group" aria-label={S.focusActions}>
                    {primary && <Button appearance="primary" size="large" data-primary data-testid="focus-primary" title={readHint(primary)} onClick={() => run(primary)}>{primary.label}</Button>}
                    {secondary && <Button appearance="secondary" size="small" data-testid={`focus-alt-${secondary.id}`} title={readHint(secondary)} onClick={() => run(secondary)}>{secondary.label}</Button>}
                    {overflowMenu}
                  </div>}
                  {/* @req FR:reactor/sweep-driver/switch.untrusted.tools.note */}
                </>
            )}
          </section>
            {/* @req FR:reactor/focus/path.details */}
          {row && !dec && !q && (
            <Disclosure className="rx-fo-det" testId="focus-details" label={S.focusDetails} open={detOpen} onToggle={() => { const next = !detOpen; setDetOpen(next); try { sessionStorage.setItem('reactor.focus.details', next ? '1' : '0'); } catch { /* no storage */ } }}>
              <FactsStrip row={row} now={now} />
            </Disclosure>
          )}
          {more && (
            <div className="rx-fo-moreb">
              <button type="button" className="rx-fo-tg" data-testid="focus-more" aria-expanded={moreOpen} aria-controls={`${uid}-more`} onClick={() => setMoreOpen(!moreOpen)}><ChevronRight16Regular aria-hidden /><span>{S.focusMoreContext}</span></button>
              {moreOpen && <p id={`${uid}-more`} className="rx-fo-moret" data-testid="focus-more-text">{more}</p>}
            </div>
          )}
        </article>
      )}
      {/* Last in the view, so it lies over the bottom and moves nothing. @req FR:reactor/focus/undo.hold.notice.overlay */}
      <HeldNotice holds={holds} onUndo={() => undo()} />
    </div>
  );
}
