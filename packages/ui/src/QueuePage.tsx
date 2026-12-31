/**
 * The board page: PRs in attention groups with filters, row details, and one action per row.
 */
import { ConfirmHost, askConfirm } from './confirmPopover';
import { PrLinkMenu } from './prLinkMenu';
import { prAddress, type PrLink } from '@xerilium/catalyst-queue/prLink';
import { parseEmoji } from './policy';
import { LOOP_CONFIRM, LoopCostDialog, loopConfirmed, loopNoteOff } from './loopCost';
import { setRepoIcons } from './repoIcon';
import { dueChip } from './focus/ship';
import { createPortal } from 'react-dom';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { FLAG_KINDS, GROUP_TREE, QUEUED_SUBS, parentOf, type ActionKind, type FocusScope, type FocusSaved, type ParentId, type ActResult, type FlagKind, type GroupId, type Banner, type PageState, type QueueList, type QueueRow, type MilestoneChange, type BlockWay } from '@xerilium/catalyst-queue/schema';
import { useLightDismiss } from './pop';
import { timeLeft } from './focus/timeLeft';
import { ArrowClockwise16Regular, ArrowCounterclockwise16Regular, Filter16Regular, Button, Spinner, ErrorCircle24Regular, Link, ProgressBar, TaskListSquareLtr24Regular, Dismiss16Regular, ThemeRegion, useTheme } from './genesis';
import type { LoadStatus, QueueHost } from './host';
import type { ActivityEvent, ToriContext } from './chat';
import { toriPr } from './toriContext';
import { LATEST, NONE, DECISION_SUBS, countOf, decisionKind, subgroups, PULLS, applyMarks, groupRows, isOpen, layers, ownOpen, rowsShown, milestoneChips, needsMeCount, rankedRows, groupOfRow, idOfRow, outsideMatches, hiddenByNumber, repoName, prName, rowKey, setRepoNames, visible, counted, listRows, pinnedCount, type Sel } from './board';
import { Banners } from './banner';
import { suggestFilters, type Dim } from './suggest';
import { pinTheme, subscribeTheme, themeSnapshot } from './theme';
import { NoMatch } from './filters';
import { QueueFooter } from './footer';
import { CheatSheet, keyAction } from './keys';
import { detectPlatform, type Platform } from './platform';
import { FeedbackDialog } from './feedback';
import { ReportContext, anonymize, type ReportPrefill } from './errorReport';
import { Rail, needsCount, scopeName, collectionTiles, useRail } from './rail';
import { CapacityGauge } from './CapacityGauge';
import { SettingsView } from './SettingsPage';
import { MonitoringView } from './MonitoringView';
import { useDriver, type Driver } from './driver';
import { gateOf } from './capacity';
import { STALE_MS, TopBar } from './topbar';
import { HandOffDialog } from './HandOff';
import { OutsideMatches } from './outsideMatches';
import { BlocksDialog, NewMilestoneDialog, type MilestonePick } from './prEdits';
import { ChatPanel } from './ChatPanel';
import { AgentChat, useAgents, useChatUnread } from './agentsUi';
import { AgentTalk } from './AgentPresence';
import { DecisionsProvider } from './decisionPanel';
import { InterviewContext, type InterviewItem } from './interview';
import { isNeedsMe } from '@xerilium/catalyst-queue/schema';
import { FocusView } from './focus/FocusView';
import { HeldNotice } from './focus/HeldNotice';
import { useHoldStore } from './focus/holds';
import type { FocusChrome } from './focus/chrome';
import { PreFocus } from './focus/PreFocus';
import { servedRows } from './focus/preset';
import { hasChoice, preBoxes, type PreInput } from './focus/preset';
import { focusQueue, resumeFocus, waitsOnOwner } from '@xerilium/catalyst-queue/focus';
import { AI_KINDS, AiGateContext, ParkedContext, parkedMap, rowChoices, type AiGate, BoardColumn, BoardRow, GroupSection, hasDetails, isWipGroup, isWipStale, type Open, type SavedFor, type SelectProps } from './rows';
import { usePane, type StripData } from './paneDock';
import { S, ageText, actionName, flatTitle, groupTitle, limitText, shownText, snoozedTitle, stepText, t } from './strings';
import { PanelBoundary } from './panelBoundary';
// The styles read Genesis `--gen-` values only.
// @req FR:reactor/board-page/look.values.none
// @req FR:reactor/board-page/look.values.known
import './page.css';
import { GroupsGuideProvider, guideCounts, useGuide, useGuideCounts } from './guide';
import { changed, progressAction, prFailKey, prNoticeKey, prSentence, progressText, type Progress } from './actionNotice';
import { NotifyProvider, NotifyTray, useNotify, useNotifyApi } from './notify';
import { useHostNotices, type PageStep } from './prompt';
import { requestHighlight } from './highlight';
import { Callout } from './callout';
import { DISK_TILE } from './sweepCause';
import { FollowupsContext, useFollowups } from './followups';

import { FollowupRowItem, followupRows, isFollowupRow } from './FollowupsGroup';
import { SuggestionRowItem, isSuggestionRow, suggestionRows, useSuggestions } from './SuggestionsGroup';
import { scopeRows, type ScopeCounts, type ScopeKind } from './noticeScope';
import { choseFirst, replyText, aiReadsOnly } from './actionSets';
import { CloudSetupDialog } from './CloudSetup';
import { SetupDialog } from './SetupDialog';
import { createNoticeGate } from './noticeGate';
import { StatesPage } from './statesPage';
import { errorText } from './errorText';
import { timeText, dayTimeText } from './format';

type Phase = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; list: QueueList };


/**
 * The loading state: three skeleton groups of three rows, a thin indeterminate bar, and the step the host reports.
 * @req FR:reactor/board-page/state.loading
 * @req FR:reactor/board-page/state.loading.step
 * @req FR:reactor/board-page/look.states
 */
/** Keeps the old value when the new one is equal, so a signal that changes nothing draws nothing. @req FR:reactor/board-page/state.live.quiet */
function keep<T>(prev: T, next: T): T { return JSON.stringify(prev) === JSON.stringify(next) ? prev : next; }
/** Two lists are the same when they differ only in the time the host read them. */
function sameList(a: QueueList, b: QueueList): boolean { return JSON.stringify({ ...a, at: 0 }) === JSON.stringify({ ...b, at: 0 }); }

function LoadingNote({ status, onSettings }: { status: LoadStatus; onSettings?: () => void }) {
  return (
    <div className="rx-loading">
      <ProgressBar className="rx-prog" thickness="medium" aria-label={S.loadingGroups} />
      <p className="rx-step" role="status">{status.step ? stepText(status.step) : S.loading}</p>
      <OwnNote status={status} onSettings={onSettings} />
      <div aria-hidden className="rx-skg">
        {[0, 1, 2].map((g) => (
          <div key={g} className="rx-skgrp"><div className="rx-skh"><i className="rx-sk" style={{ width: 120 + g * 30 }} /></div>
            {[0, 1, 2].map((r) => <div key={r} className="rx-skr"><i className="rx-sk" /><i className="rx-sk" /><i className="rx-sk" /><i className="rx-sk" /><i className="rx-sk" /><i className="rx-sk rx-skw" /><i className="rx-sk" /></div>)}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Says that only the owner's own repos are read, and how to add owners, in the loading, error, and empty states.
 * @req FR:reactor/board-page/state.loading.own
 * @req FR:reactor/board-page/state.loading.own.how
 * @req FR:reactor/board-page/state.loading.own.screens
 */
function OwnNote({ status, onSettings }: { status: LoadStatus; onSettings?: () => void }) {
  if (!status.ownOnly) return null;
  return <p className="rx-own">{S.ownOnly}{' '}{onSettings ? <Link as="button" onClick={onSettings}>{S.ownOnlyLink}</Link> : S.ownOnlyLink}.</p>;
}

/**
 * The host's error message, with Retry and Open Settings.
 * @req FR:reactor/board-page/state.error
 * @req FR:reactor/board-page/state.error.retry
 * @req FR:reactor/board-page/look.states.error
 */
function ErrorNote({ message, onRetry, onSettings }: { message: string; onRetry: () => void; onSettings?: () => void }) {
  return (
    <div className="rx-hero rx-herr" role="alert">
      <ErrorCircle24Regular className="rx-big" />
      <h2>{S.errorTitle}</h2>
      <p>{message}</p>
      <div className="rx-acts"><Button appearance="primary" onClick={onRetry}>{S.retryNow}</Button>{onSettings && <Button onClick={onSettings}>{S.settingsOpen}</Button>}</div>
    </div>
  );
}

/**
 * The retry time above the queue the page still shows.
 * @req FR:reactor/board-page/state.limit
 * @req FR:reactor/board-page/state.limit.text
 * @req FR:reactor/board-page/state.limit.queue
 * @req FR:reactor/board-page/state.limit.place
 */
/**
 * The persistent quit toast: one at a time, by stage, updated in place. The countdown wins over the hold-off, and the hold-off over the wait for sessions; with no session left to wait for, the toast is gone.
 * @req FR:reactor/sweep-driver/quit.toast
 */
/** What the quit waits for: the sessions by name, three at most and then +n, or the count when the host names none. */
export function drainText(left: number, on?: { key: string }[]): string {
  if (!on?.length) return left === 1 ? S.drainOne : t('drainMany', { left });
  const name = (k: string) => { const [repo = '', n] = k.split('#'); return n ? prName(repo, n) : repoName(repo); };
  const shown = on.slice(0, 3).map((x) => name(x.key)).join(', ');
  const more = Math.max(left, on.length) - Math.min(on.length, 3);
  return t(on.length === 1 && left === 1 ? 'drainNamedOne' : 'drainNamed', { names: more > 0 ? `${shown} +${more}` : shown });
}
function QuitPin({ driver, host }: { driver: Driver | undefined; host: QueueHost }) {
  const api = useNotifyApi();
  const view = driver?.view;
  const quit = view?.quit;
  const left = view?.draining?.left ?? 0;
  // The shell says the owner chose Quit; the page shows it before the host answers, and the host toast takes over. @req FR:reactor/sweep-driver/quit.local
  const [local, setLocal] = useState(0);
  const [ack, setAck] = useState(false);
  const hostSays = !!quit || left > 0;
  const [line, setLine] = useState('');
  useEffect(() => host.onQuitting?.(() => { setLocal(Date.now()); setAck(false); setLine(''); }), [host]);
  useEffect(() => host.onQuitStatus?.((x) => { setLine(x); }), [host]);
  useEffect(() => { if (hostSays) setLocal(0); }, [hostSays]);
  // A quit the host cancels leaves no state, so the page gives up the wait after 5 seconds, unless the shell has sent a status line (it then quits within 3 seconds).
  useEffect(() => { if (!local || line) return undefined; const id = setTimeout(() => setLocal(0), 5000); return () => clearTimeout(id); }, [local, line]);
  const send = (a: 'now' | 'cancel' | 'snooze') => { void host.quitDriver?.(a).then(() => driver?.refresh()); };
  const stop = () => { void host.drainDriver?.(false).then(() => driver?.refresh()); };
  const next = (() => {
    if (quit?.stage === 'countdown') return { stage: 'countdown', text: quit.left === 1 ? S.quitCountOne : t('quitCount', { left: quit.left }), actions: host.quitDriver ? [{ label: S.drainCancel, onClick: () => send('cancel') }, { label: S.quitSnooze, onClick: () => send('snooze') }] : [] };
    if (quit?.stage === 'wait') return { stage: 'wait', text: S.quitWait, actions: host.quitDriver ? [{ label: S.quitNow, onClick: () => send('now') }, { label: S.quitKeep, onClick: () => send('cancel') }] : [] };
    if (left > 0) return { stage: 'drain', text: drainText(left, view?.draining?.on), actions: [...(host.quitDriver ? [{ label: S.quitNowNow, onClick: () => send('now') }] : []), ...(host.drainDriver ? [{ label: S.drainCancel, onClick: stop }] : [])] };
    return null;
  })();
  const key = next ? `${next.stage}|${next.text}` : '';
  const set = api?.setPin;
  useEffect(() => { set?.(next); return () => set?.(null); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, set, !!host.quitDriver, !!host.drainDriver]);
  return local && !hostSays ? <div className="rx-quitdim" role="status" aria-live="polite" data-testid="quit-dim" data-ack={ack ? '1' : undefined} onPointerDown={() => setAck(true)} onClick={() => setAck(true)}><div className="rx-quitcard" data-testid="quit-card"><Spinner size="large" aria-hidden /><span className="rx-quittitle">{S.quitting}</span>{line && <span className="rx-quitline" data-testid="quit-line">{line}</span>}</div></div> : null;
}

/** The commands of Focus, in the command bar: the time filter, and Start over. @req FR:reactor/focus/view.commands */
// @req FR:reactor/focus/view.commands.one
// @req FR:reactor/focus/view.commands.icon
// @req FR:reactor/focus/view.commands.why
function FocusCommands({ chrome }: { chrome: FocusChrome }) {
  // @req FR:reactor/focus/enter.resume.reset
  const one = chrome.filter.options.length <= 1;
  return (
    <>
      <span className="rx-fo-modew" data-disabled={one || undefined}>
        <Filter16Regular aria-hidden />
        <select className="rx-fo-mode" data-testid="focus-scope" aria-label={S.focusShowAll} disabled={one} {...(one ? { title: S.focusShowAllWhy } : {})} value={chrome.filter.value} onChange={(e) => chrome.filter.pick(e.target.value)}>
          {chrome.filter.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </span>
      {chrome.startOver && <Button appearance="subtle" className="rx-cb" data-testid="focus-startover" icon={<ArrowCounterclockwise16Regular />} onClick={chrome.startOver}>{S.focusStartOver}</Button>}
    </>
  );
}

function LimitBanner({ until }: { until: string }) {
  return <div className="rx-banner" role="status"><Callout tone="warn"><span className="rx-sbt">{limitText(until)}</span></Callout></div>;
}

/**
 * The state shown when the queue has no rows: nothing waits, or (first run) no owner and no repo is set.
 * @req FR:reactor/board-page/open.empty
 * @req FR:reactor/board-page/look.states.empty
 * @req FR:reactor/board-page/open.empty.first
 */
function EmptyNote({ first, onRefresh, onSettings }: { first: boolean; onRefresh: () => void; onSettings?: () => void }) {
  if (first) {
    return (
      <div className="rx-hero">
        <TaskListSquareLtr24Regular className="rx-big" />
        <h2>{S.firstTitle}</h2>
        {onSettings && <div className="rx-acts"><Button appearance="primary" onClick={onSettings}>{S.sFirstRepos}</Button></div>}
      </div>
    );
  }
  return (
    <div className="rx-hero">
      <TaskListSquareLtr24Regular className="rx-big" />
      <h2>{S.empty}</h2>
      <div className="rx-acts"><Button onClick={onRefresh} icon={<ArrowClockwise16Regular />}>{S.emptyRefresh}</Button></div>
    </div>
  );
}

/** The owner declined a risk the host named. */
class Declined extends Error {}

/**
 * The queue page. It takes a host, never a token, and offers no merge, approve, or close.
 * @req FR:reactor/board-page/open.@page
 * @req FR:reactor/github-connection/auth.token.private
 * @req FR:reactor/board-page/act.nomerge
 */
export function QueuePage(props: { host: QueueHost; now?: () => number }) {
  // A page of every shared component in each state, for a reviewer. @req FR:reactor/board-page/look.consistency
  if (location.hash === '#/states') return <Region native={false}><StatesPage /></Region>;
  return (
    <Region native={!!(props.host as { setTheme?: unknown }).setTheme}>
      {/* One groups guide for the board and Settings. @req FR:reactor/board-page/guide */}
      <PanelBoundary page><NotifyProvider><GroupsGuideProvider><Board {...props} /></GroupsGuideProvider></NotifyProvider></PanelBoundary>
    </Region>
  );
}

/**
 * The Genesis theme region, set from the `ui.theme` setting.
 * @req FR:reactor/board-page/look.region
 * @req FR:reactor/board-page/look.region.theme
 * @req FR:reactor/board-page/settings.appearance.web
 * @req FR:reactor/board-page/look.palette.gap
 * @req FR:reactor/board-page/look.type.min
 * @req FR:reactor/board-page/look.contrast
 */
function Region({ children, native }: { children: ReactNode; native: boolean }) {
  const mode = useSyncExternalStore(subscribeTheme, themeSnapshot);
  if (!native) pinTheme(mode);
  return <ThemeRegion themeId={useTheme()} className="rx-region">{children}</ThemeRegion>;
}


const EMPTY: PageState = { open: {}, details: {}, repos: [], milestones: [], pane: {}, drafts: {}, viewed: {} };
interface Saved { actions: Record<string, { kind: ActionKind; at: string; until?: string }>; comments: Record<string, { text: string; at: string }>; errors: Record<string, string> }
/** The line under the header: what the host did, with an Undo when it can be undone. @req FR:reactor/board-page/act.mark */
interface Mark { text: string; key: string; undo?: () => void; error?: boolean }

/** The row element of a key, or null. */
const rowEl = (key: string | null | undefined): HTMLElement | null => (key ? [...document.querySelectorAll<HTMLElement>('li.rx-row[data-key]')].find((e) => e.dataset.key === key) ?? null : null);
/** True for a field where typing text is the point. */
const isTyping = (el: Element | null) => !!el?.closest('input, textarea, select, [contenteditable=""], [contenteditable=true], [role=menu], [role=dialog], [role=alertdialog], [role=separator]');

/**
 * The page behind the region and the crash boundary.
 * @req FR:reactor/board-page/state.crash
 * @req FR:reactor/board-page/keep.save
 * @req FR:reactor/board-page/keep.restore
 */
const ROW_CHUNK = 100;
function Board({ host, now = Date.now }: { host: QueueHost; now?: () => number }) {
  const [state, setState] = useState<Phase>({ phase: 'loading' });
  const [feedback, setFeedback] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'sweep' | undefined>();
  const [prefill, setPrefill] = useState<ReportPrefill | undefined>();
  // The host takes out what is personal; the page's own pass runs after it as a second guard. @req FR:reactor/board-page/error.report.anon
  const report = host.createIssue ? (p: ReportPrefill) => { void (async () => { let text = p.actual; try { if (host.anonymize) text = await host.anonymize(text); } catch { /* the page's own pass follows */ } setPrefill({ title: p.title, actual: anonymize(text) }); setFeedback(true); })(); } : undefined;
  const [, setTick] = useState(0);
  const [status, setStatus] = useState<LoadStatus>({});
  const [ps, setPs] = useState<PageState>(EMPTY);
  const psRef = useRef(ps);
  const [psReady, setPsReady] = useState(!host.state);
  const [search, setSearch] = useState('');
  /** The row key of the last link from another app, in lower case. Never saved. */
  const [linked, setLinked] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved>({ actions: {}, comments: {}, errors: {} });
  // The action each PR is doing now, and the flag the owner just set, shown before the host answers: @req FR:reactor/board-page/act.now.busy
  const [rowErr, setRowErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, ActionKind>>({});
  // The acks the owner dismissed, hidden at once while the host drops them. @req FR:reactor/board-page/row.ack.dismiss
  const [acked, setAcked] = useState<Set<string>>(() => new Set());
  // What the host works on after it answered, from its intent journal: the rows show as working, also after a reload. @req FR:reactor/board-page/act.optimistic.journal
  const [intents, setIntents] = useState<Record<string, ActionKind>>({});
  const [pinsNow, setPinsNow] = useState<Record<string, boolean>>({});
  const [flagsNow, setFlagsNow] = useState<Record<string, { kind: FlagKind; on: boolean; drop?: FlagKind[] }>>({});
  // The milestone the owner just set, shown before the host answers; null is none. @req FR:reactor/board-page/act.milestone.optimistic
  const [milestonesNow, setMilestonesNow] = useState<Record<string, { name: string; dueOn?: string } | null>>({});
  // The row whose New milestone or Blocks… dialog is open.
  const [newMilestone, setNewMilestone] = useState<QueueRow | null>(null);
  const [blocksFor, setBlocksFor] = useState<{ row: QueueRow; way: BlockWay } | null>(null);
  const [banners, setBanners] = useState<Banner[]>([]);
  // Each mark goes to the Notifications tray. @req FR:reactor/board-page/act.mark
  const notify = useNotify();
  const guide = useGuide();
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [column, setColumn] = useState<HTMLElement | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Focus the page owes a row after the next render: a jump, or a new comment box.
  const owe = useRef<{ key: string; comment?: boolean } | null>(null);
  const [commentFocus, setCommentFocus] = useState<string | null>(null);
  // The row whose hand-off picker is open. @req FR:reactor/board-page/act.handoff
  const [handOff, setHandOff] = useState<QueueRow | null>(null);
  /** The PR whose chat is open. @req FR:reactor/board-page/act.chat */
  const [chatWant, setChatWant] = useState<{ n: number; key: string } | null>(null);
  const [chatDraft, setChatDraft] = useState<string | undefined>();
  /** The Reactor chat, which is not on a PR. @req FR:reactor/chat/kinds.reactor */
  const [toriOpen, setToriOpen] = useState(false);
  const inShell = (el: ReactNode) => { const shell = typeof document === 'undefined' ? null : document.querySelector('.rx-shell'); return shell ? createPortal(el, shell) : el; };
  // Tori floats over the page until the owner docks her; the choice is kept per user. @req FR:reactor/chat/tori.dock
  const [toriDock, setToriDock] = useState(() => { try { return localStorage.getItem('rx-tori-dock') === '1'; } catch { return false; } });
  const flipDock = () => setToriDock((d) => { try { localStorage.setItem('rx-tori-dock', d ? '0' : '1'); } catch { /* no storage */ } return !d; });
  const [agentId, setAgentId] = useState<string | null>(null);
  // A web shell has no pane, so `?chat=owner/repo#n` opens the PR chat in the panel. @req FR:reactor/chat/tab.web
  const [prKey] = useState<string | null>(() => { try { return new URLSearchParams(location.search).get('chat'); } catch { return null; } });
  const [prOpen, setPrOpen] = useState(prKey !== null && /^.+#\d+$/.test(prKey));
  useEffect(() => { if (prOpen && host.chat) setToriOpen(true); }, [prOpen, host.chat]);
  // Tori opens with the PR of the pane as her context, or the PR a chat sent with /tori. @req FR:reactor/chat/tori.context
  const [toriCtx, setToriCtx] = useState<ToriContext | undefined>();
  const toggleTori = () => {
    setToriDraft(undefined); setAgentId(null); setPrOpen(false);
    if (!toriOpen) { const m = /^(.+)#(\d+)$/.exec(pane.active ?? ''); setToriCtx(m ? { repo: m[1]!, number: Number(m[2]) } : undefined); }
    setToriOpen((o) => !o);
  };
  const askTori = (c: ToriContext) => { setToriDraft(undefined); setAgentId(null); setPrOpen(false); setToriCtx(c); setToriOpen(true); };
  const openAgent = (id: string) => { setToriDraft(undefined); setPrOpen(false); setAgentId(id); setToriOpen(true); };
  const unread = useChatUnread(host.chat);
  const agentsList = useAgents(host.chat);
  // Reading her chat clears her unread messages. @req FR:reactor/releases/attention.badge
  useEffect(() => { if (toriOpen && !agentId && host.chat?.tori?.read) void host.chat.tori.read().then(unread.refresh).catch(() => undefined); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toriOpen, agentId]);
  useEffect(() => {
    if (!toriOpen) return undefined;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest?.('[role=menu],[role=dialog],[role=listbox],[role=feed],[aria-controls=rx-slash]')) {
      // Focus goes back to the toggle that opened the chat, so the keyboard does not land on the page body. @req FR:reactor/chat/a11y.focus
      const inside = !!(e.target as HTMLElement | null)?.closest?.('.rx-tori');
      setToriOpen(false);
      if (inside) setTimeout(() => document.querySelector<HTMLElement>('[data-chat-toggle]')?.focus(), 0);
    } };
    // The capture phase, so a tooltip that took the key does not keep the panel open.
    document.addEventListener('keydown', esc, true);
    return () => document.removeEventListener('keydown', esc, true);
  }, [toriOpen]);
  // A floating Tori closes on a press outside her; a docked one stays. Her own toggle and anything opened from inside her do not count. The window losing focus does not close her.
  // @req FR:reactor/chat/tori.dismiss
  // A control that opens a flyout counts as inside, so the flyout opens on top of her and she stays.
  const FLYOUT_OPENER = '.rx-tori, [data-chat-toggle], [aria-haspopup], .rx-bell, .rx-capb';
  useLightDismiss(toriOpen && !toriDock, (n) => !!(n as Element).closest?.(FLYOUT_OPENER) || !!(n.parentElement?.closest?.(FLYOUT_OPENER)), () => setToriOpen(false), false, false);
  // The panel starts under the page header, whatever its height. @req FR:reactor/chat/tori.dock
  useEffect(() => {
    if (!toriOpen) return undefined;
    const fit = () => { const h = [...document.querySelectorAll('.rx-head')].find((x) => x.getBoundingClientRect().height > 0); if (h) document.documentElement.style.setProperty('--rx-tori-top', `${Math.round(h.getBoundingClientRect().bottom)}px`); };
    fit();
    window.addEventListener('resize', fit);
    return () => { window.removeEventListener('resize', fit); document.documentElement.style.removeProperty('--rx-tori-top'); };
  }, [toriOpen]);
  useEffect(() => { document.documentElement.toggleAttribute('data-tori-docked', toriOpen && toriDock); return () => document.documentElement.removeAttribute('data-tori-docked'); }, [toriOpen, toriDock]);
  const [toriDraft, setToriDraft] = useState<string | undefined>();
  const refOf = (r: QueueRow) => `${repoName(r.repo)} ${r.number}`;
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wroteDefaults = useRef(false);
  const platform: Platform = host.platform ?? detectPlatform();
  const rail = useRail();
  const [settingsOpen, setSettingsOpen] = useState(() => location.hash.replace(/^#\/?/, '').startsWith('settings'));
  const [settingsSearch, setSettingsSearch] = useState('');
  // Monitoring is a view in this window too, beside Settings: @req FR:reactor/sweep-driver/monitor.page
  const [monitoringOpen, setMonitoringOpen] = useState(() => location.hash.replace(/^#\/?/, '').startsWith('monitoring'));
  const driver = useDriver(host, now);
  // The notices of the host in the tray, and the setup prompt of held cloud work. @req FR:reactor/board-page/notify.host @req FR:reactor/board-page/prompt.open
  // What a notice action opens in the page; set below, where the views are known. @req FR:reactor/followups/list.notice.focus
  const stepRef = useRef<(s: PageStep) => void>(() => undefined);
  /** The count of each scope of a notice link, set where the rows are known. @req FR:reactor/board-page/notify.scope.count */
  const [counts, setCounts] = useState<ScopeCounts>({});
  const hostUi = useHostNotices(host, driver, now, (s) => stepRef.current(s), counts);
  const followups = useFollowups(host);
  const [refreshing, setRefreshing] = useState(false);
  /** What the last refresh did or why it failed; a result fades, an error stays until the next refresh. @req FR:reactor/board-page/state.refresh.result */
  const [note, setNote] = useState<{ text: string; error: boolean } | undefined>();
  /** When the host last read GitHub, which a read that changed nothing moves and the list alone does not. */
  const [readAt, setReadAt] = useState<number | undefined>();
  /** The last refresh of this session, kept for the status flyout after its note fades. @req FR:reactor/board-page/state.refresh.panel */
  const [last, setLast] = useState<{ at: number; text: string; error: boolean } | undefined>();
  useEffect(() => { if (note) setLast({ at: now(), text: note.text, error: note.error }); }, [note]); // eslint-disable-line react-hooks/exhaustive-deps
  // A refresh says what it did as a notice, never as text in the command bar: one error notice with Retry, cleared by the next success. @req FR:reactor/board-page/notify.page
  const notifyApi = useNotifyApi();
  const retryRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!note || !notifyApi) return;
    if (note.error) notifyApi.push({ key: 'refresh-error', kind: 'error', text: note.text, action: { label: S.refreshRetry, run: () => retryRef.current() } });
    else { notifyApi.clearKey('refresh-error'); notifyApi.push({ key: 'refresh-result', kind: 'done', text: note.text }); }
  }, [note]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!note || note.error) return; const id = setTimeout(() => setNote(undefined), 8000); return () => clearTimeout(id); }, [note]);
  const [icons, setIcons] = useState<Record<string, string>>({});
  // The platform on the root, so the styles pick the band height, the focus ring, and the scrollbars. @req FR:reactor/app/native.titlebar.inset
  useEffect(() => { document.documentElement.dataset.platform = platform; document.documentElement.dataset.shell = host.pane ? 'native' : 'web'; }, [platform, host]);
  // The traffic lights show on a Mac window, until it goes full screen: the toggle sits beside them, or at the left edge. @req FR:reactor/board-page/look.header.nav @req FR:reactor/app/native.titlebar.lights
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    let live = true;
    host.fullscreen?.().then((on) => { if (live) setFullscreen(on); }).catch(() => undefined);
    const off = host.onFullscreen?.((on) => setFullscreen(on));
    return () => { live = false; off?.(); };
  }, [host]);
  useEffect(() => { if (platform === 'darwin' && host.pane && !fullscreen) document.documentElement.dataset.lights = 'on'; else delete document.documentElement.dataset.lights; }, [platform, host, fullscreen]);
  // The nav mode on the root: the collapsed nav is only 52px wide, so its toggle moves clear of the lights. @req FR:reactor/board-page/look.titlebar.collapsed
  useEffect(() => { document.documentElement.dataset.nav = rail.mode; }, [rail.mode]);
  const openMenu = host.menu && platform === 'win32' ? () => host.menu!() : undefined;
  // Settings is a view in this window, in place of the board and the pane: @req FR:reactor/board-page/settings.@view
  // @req FR:reactor/board-page/settings.@page.open
  // @req FR:reactor/board-page/keys.mod
  const openSettings = host.policy ? () => { setMonitoringOpen(false); setSettingsOpen(true); try { history.replaceState(null, '', '#/settings'); } catch { /* no history */ } } : undefined;
  const closeSettings = () => { setSettingsOpen(false); setSettingsSection(undefined); setSettingsSearch(''); try { history.replaceState(null, '', location.pathname + location.search); } catch { /* no history */ } };

  const openMonitoring = driver ? (tab?: string) => { setSettingsOpen(false); setMonitoringOpen(true); try { history.replaceState(null, '', tab ? `#/monitoring/${tab}` : '#/monitoring'); } catch { /* no history */ } if (tab) window.dispatchEvent(new CustomEvent('rx-mon-tab', { detail: tab })); } : undefined;
  // The host says whether AI actions run; the menu offers the fix when they do not. @req FR:reactor/sweep-driver/ai.menu.off
  // The test runs from the menu and says how it went. @req FR:reactor/sweep-driver/verify.page
  const runTest = async () => {
    const v = await driver?.verify();
    if (v) flash(v.ok ? { text: t('aiVerified', { s: Math.max(1, Math.round(v.durationMs / 1000)) }), key: 'ai-test' } : { text: t('aiVerifyFailed', { error: (v.error || 'No reason given').replace(/\.+$/, '') }), key: 'ai-test', error: true });
  };
  // The PRs Auto-sweep parked, for their row chip and details. @req FR:reactor/board-page/open.rows.parked
  const parked = useMemo(() => parkedMap(driver?.view?.parked), [driver?.view?.parked]);
  const aiGate: AiGate = { ...gateOf(driver), signIn: driver?.view?.signIn, signingIn: !!driver?.view?.signingIn, onSignIn: () => void driver?.setPaused(false), onSettings: driver?.view?.aiActions && openSettings ? openSettings : undefined, onFix: (fix) => { if (fix === 'monitoring') openMonitoring?.(); else void runTest(); } };
  const closeMonitoring = () => { setMonitoringOpen(false); try { history.replaceState(null, '', location.pathname + location.search); } catch { /* no history */ } };

  const list = state.phase === 'ready' ? state.list : null;
  setRepoNames(list?.names);
  // The rows as the marks put them, before the host answers: @req FR:reactor/board-page/act.mark.group
  const marked = useMemo(() => applyMarks(list ? list.rows : [], saved.actions, saved.comments, flagsNow, now(), pinsNow).map((r) => {
    const m = milestonesNow[rowKey(r)];
    return m === undefined || !r.detail ? r : { ...r, detail: { ...r.detail, milestone: m ?? undefined } };
  }), [list, saved.actions, saved.comments, flagsNow, pinsNow, milestonesNow]);
  // The Queued for AI group follows the driver: read the queue again when its time changes. @req FR:reactor/board-page/state.queue.follow
  const queueAt = driver?.view?.queue?.at;
  const lastAt = useRef(queueAt);
  const loadRef = useRef<() => Promise<unknown>>(async () => undefined);
  useEffect(() => { if (queueAt && lastAt.current && queueAt !== lastAt.current) void loadRef.current(); lastAt.current = queueAt; }, [queueAt]);
  const lastList = useRef<QueueList | undefined>(undefined);
  const readFailed = useRef(false);
  const clearRefreshError = useRef<() => void>(() => undefined);
  clearRefreshError.current = () => notifyApi?.clearKey('refresh-error');
  const load = useCallback(async (quiet = false): Promise<QueueList | undefined> => {
    let next: QueueList;
    try { next = await host.queue(); setState((p) => (p.phase === 'ready' && sameList(p.list, next) ? p : { phase: 'ready', list: next })); }
    catch (e) {
      // With a board on screen, a failed read is a notice, never a lost board. @req FR:reactor/board-page/state.error.keep
      if (!lastList.current) { setState({ phase: 'error', message: errorText(e) }); return undefined; }
      const reset = (e as { resetAt?: unknown }).resetAt;
      readFailed.current = true;
      setNote({ text: typeof reset === 'string' ? t('refreshLimited', { time: timeText(reset) }) : t('refreshFailed', { message: errorText(e) }), error: true });
      return undefined;
    }
    // @req FR:reactor/board-page/state.error.keep.clear
    if (readFailed.current) { readFailed.current = false; setNote(undefined); clearRefreshError.current(); }
    // A read that changed nothing leaves the actions and banners as they are. @req FR:reactor/board-page/state.live.quiet
    const unchanged = quiet && !!lastList.current && sameList(lastList.current, next) && !pendingRef.current;
    lastList.current = next;
    if (unchanged) return next;
    host.actions?.().then((a) => { setIntents((p) => keep(p, Object.fromEntries(((a as { pending?: { key: string; kind: string; status: string }[] }).pending ?? []).filter((p) => p.status === 'pending' || p.status === 'running').map((p) => [p.key, p.kind as ActionKind])))); return a; }).then((a) => setSaved((p) => keep(p, { actions: { ...Object.fromEntries(((a as { pending?: { key: string; kind: string; at: string; status: string }[] }).pending ?? []).filter((p) => (p.status === 'pending' || p.status === 'running') && AI_KINDS.includes(p.kind as ActionKind)).map((p) => [p.key, { kind: p.kind as ActionKind, at: p.at }])), ...Object.fromEntries(a.actions.map((x) => [x.key, { kind: x.kind, at: x.at, ...(x.until ? { until: x.until } : {}) }])) }, comments: Object.fromEntries(a.comments.map((x) => [x.key, { text: x.text, at: x.at }])), errors: Object.fromEntries(a.actions.flatMap((x) => (x.error ? [[x.key, x.error]] : []))) }))).catch(() => undefined);
    host.banners?.().then((b) => setBanners((p) => keep(p, Array.isArray(b) ? b : []))).catch(() => setBanners((p) => keep(p, [])));
    return next;
  }, [host]);
  loadRef.current = load;

  // While the host works on intents, the page asks again until they end. @req FR:reactor/board-page/act.optimistic.journal
  const pendingActs = useRef(new Map<string, { label: string; pr: string; note: string }>());
  useEffect(() => { for (const [k, v] of [...pendingActs.current]) if (!intents[k]) { pendingActs.current.delete(k); gate.speak({ action: v.label, rowKey: k, input: { text: `${t('actDone', { action: v.label, pr: v.pr })}${v.note}`, kind: 'done', key: prNoticeKey(k) } }); } }, [intents]); // eslint-disable-line react-hooks/exhaustive-deps
  const pendingN = Object.keys(intents).length;
  const pendingRef = useRef(0);
  pendingRef.current = pendingN;
  useEffect(() => { if (!pendingN) return; const id = setInterval(() => { void load(); }, 2000); return () => clearInterval(id); }, [pendingN, load]);

  // The collection icons of the policy, for the rail tiles: @req FR:reactor/board-page/settings.structure.icon
  useEffect(() => {
    if (!host.policy) return;
    const read = () => host.policy!().then((v) => { loopOff.current = loopNoteOff(v.values); setRepoIcons(parseEmoji(v.values['queue.emoji'])); setRepoTick((n) => n + 1); return v; }).then((v) => setIcons(Object.fromEntries((v.values['queue.collection-icons'] ?? '').split(';').flatMap((p) => { const [k = '', e = ''] = p.split('='); return k.trim() && e.trim() ? [[k.trim(), e.trim()] as [string, string]] : []; })))).catch(() => undefined);
    void read();
    return host.subscribe(() => void read());
  }, [host]);

  // The saved page state is read once: @req FR:reactor/board-page/keep.restore
  useEffect(() => {
    if (!host.state) return;
    let live = true;
    host.state().then((s) => { if (live) { psRef.current = { ...EMPTY, ...s }; setPs(psRef.current); } }).catch(() => undefined).finally(() => { if (live) setPsReady(true); });
    return () => { live = false; };
  }, [host]);

  // The host signals a change: @req FR:reactor/board-page/state.live
  useEffect(() => { void load(); return host.subscribe(() => void load(true)); }, [host, load]);
  // Age labels move by the minute, so the page redraws when the minute changes. @req FR:reactor/board-page/state.live.quiet
  const tickMin = useRef(Math.floor(now() / 60_000));
  useEffect(() => { const t = setInterval(() => setTick((n) => { const m = Math.floor(now() / 60_000); return m === tickMin.current ? n : (tickMin.current = m, n + 1); }), 10_000); return () => clearInterval(t); }, []);
  useEffect(() => () => { clearTimeout(draftTimer.current); }, []);
  // The step, asked for once a second while the first queue loads: @req FR:reactor/board-page/state.loading.step.poll
  const loading = state.phase === 'loading' || !psReady;
  // Rows kept from the last session show a quiet note, with the count of the read, until a read confirms them. @req FR:reactor/queue-feed/fresh.cache.marked
  const cachedRows = state.phase === 'ready' && !!state.list.cached;
  useEffect(() => {
    if (!host.status) return;
    let live = true;
    const poll = () => { host.status!().then((s) => { if (live) setStatus(s); }).catch(() => undefined); };
    poll();
    if (!loading && !cachedRows) return () => { live = false; };
    const t = setInterval(poll, 1000);
    return () => { live = false; clearInterval(t); };
  }, [host, loading, cachedRows]);

  /** Saves what the owner changed, at once. @req FR:reactor/board-page/keep.save */
  const patch = useCallback((p: Partial<PageState>) => {
    clearTimeout(draftTimer.current);
    psRef.current = { ...psRef.current, ...p };
    setPs(psRef.current);
    host.state?.(psRef.current).catch(() => undefined);
  }, [host]);
  const savePane = useCallback((pane: NonNullable<PageState['pane']>) => patch({ pane }), [patch]);

  // Only the owner's toggles are saved. An older build wrote every default, so those go once. @req FR:reactor/board-page/keep.owner.migrate
  useEffect(() => {
    if (!host.state || !psReady || !list || wroteDefaults.current) return;
    wroteDefaults.current = true;
    if ((psRef.current.openV ?? 0) < 2) patch({ open: ownOpen(psRef.current.open ?? {}), openV: 2 });
  }, [host, psReady, list, patch]);

  // A follow-up that waits is a row of Needs decision for the counts, the filters, and the list. @req FR:reactor/followups/list.group
  const suggestions = useSuggestions(host);
  const boardRows = useMemo(() => [...marked, ...followupRows(followups?.items, marked), ...suggestionRows(suggestions.items, marked)], [marked, followups?.items, suggestions.items]);
  /** The rows Focus may walk: no suggestion from facts, so no agent reads one. @req FR:reactor/followups/facts.show.focus */
  const walkRows = useMemo(() => boardRows.filter((r) => !isSuggestionRow(r)), [boardRows]);
  // The window title counts the rows of the Needs me tile, with no filter: @req FR:reactor/board-page/open.brand.window
  const needs = list ? needsMeCount(boardRows) : null;
  useEffect(() => { document.title = needs === null ? S.title : needs > 0 ? t('windowTitle', { n: needs }) : S.title; }, [needs]);
  const needsMe = !!ps.act;
  /** The temporary view of a notice link: it reads no saved view and writes none. @req FR:reactor/board-page/notify.scope @req FR:reactor/board-page/notify.scope.kept */
  const [scope, setScope] = useState<ScopeKind | undefined>();
  const scoped = scope ? scopeRows(scope, boardRows) : [];
  const nDecisions = list ? scopeRows('decisions', boardRows).length : undefined;
  const nSuggested = list && followups?.loaded ? scopeRows('suggested', boardRows).length : undefined;
  useEffect(() => { setCounts({ ...(nDecisions === undefined ? {} : { decisions: nDecisions }), ...(nSuggested === undefined ? {} : { suggested: nSuggested }) }); }, [nDecisions, nSuggested]);
  // The interview walks the open questions of the PRs it got, one after another. @req FR:reactor/decisions/interview.all
  // Focus walks the PRs that wait on the owner, one card at a time. It replaces the interview popup. @req FR:reactor/focus/enter.@page
  const [focus, setFocus] = useState<FocusScope | undefined>();
  // The one gate of the notices of an action: none for a success inside Focus, one for a burst outside it. @req FR:reactor/board-page/notify.burst
  const live = useRef({ notify, notifyApi, focus });
  live.current = { notify, notifyApi, focus };
  const gate = useRef(createNoticeGate({ inFocus: () => !!live.current.focus, notify: (n) => live.current.notify?.(n), clear: (k) => live.current.notifyApi?.clearKey(k) })).current;
  const askOpen = (r: QueueRow) => !!r.detail?.question && (r.detail.question.state === 'open' || r.detail.question.state === 'stale');
  /** The key of a row for the interview: a follow-up has its own id. */
  const keyOf = (r: QueueRow) => (isFollowupRow(r) ? `followup:${r.followup.id}` : rowKey(r));
  const startInterview = (keys: string[]) => { if (keys.length) setFocus({ keys }); };
  /** The open question of a row as an interview item. */
  const itemOf = (r: QueueRow): InterviewItem | undefined => (askOpen(r) ? { set: r.detail!.question!, prKey: isFollowupRow(r) ? r.followup.sources[0]?.pr ?? rowKey(r) : rowKey(r), label: isFollowupRow(r) ? r.followup.title : `${repoName(r.repo)} ${r.number}` } : undefined);
  /** Runs the effect of a set with an action: the action the row had before. @req FR:reactor/decisions/card.only */
  const actSet = async (set: import('@xerilium/catalyst-queue/question').QuestionSet, answers: import('@xerilium/catalyst-queue/question').Answer[], key?: string): Promise<string | undefined> => {
    const first = choseFirst(set, answers);
    try {
      if (set.action === 'followup') { const id = set.id.slice('followup:'.length); return await followups?.act(id, first ? 'start' : 'dismiss'); }
      const row = key ? marked.find((x) => rowKey(x).toLowerCase() === key.toLowerCase()) : undefined;
      if (set.action === 'assist') { if (first && row) await act(row, 'assist'); else if (!first) await host.post?.(`/api/decisions/${encodeURIComponent(set.id)}/dismiss`, {}).catch(() => undefined); return undefined; }
      if (set.action === 'settings') { if (first) openSettings?.(); return undefined; }
      if (set.action === 'comment') { const text = replyText(set, answers); if (text && key) setComment(key, text, row); return undefined; }
    } catch (e) { return errorText(e); }
    return undefined;
  };
  const railOn = (rail.shown || rail.over) && (!list || list.rows.length > 0);
  const rowsNow = marked;
  // The List choice. The Priority list holds every PR of the view, by score. @req FR:reactor/board-page/open.list.ranked.counts
  const listView = ps.layout ?? 'layered';
  const ranked = listView === 'ranked';
  const layout = listView === 'flat' ? 'flat' as const : 'layered' as const;
  const sel: Sel = { repos: ps.repos ?? [], milestones: ps.milestones ?? [], search, needs: needsMe, hidePinned: !!ps.hidePinned };
  const shown = listRows(boardRows, sel);
  // The dimension the owner added to last: an empty view offers it first. @req FR:reactor/board-page/open.none.suggest
  const picked = useRef<{ repos: string[]; milestones: string[]; needs: boolean; last?: Dim }>({ repos: sel.repos, milestones: sel.milestones, needs: needsMe });
  {
    const was = picked.current;
    const added = (now: string[], before: string[]) => now.some((x) => !before.includes(x));
    const last: Dim | undefined = added(sel.milestones, was.milestones) ? 'milestones' : added(sel.repos, was.repos) ? 'repos' : needsMe && !was.needs ? 'needs' : was.last;
    picked.current = { repos: sel.repos, milestones: sel.milestones, needs: needsMe, ...(last ? { last } : {}) };
  }
  /**
   * A view of many PRs draws its first rows at once and the rest in chunks, so a switch of view answers at once.
   * @req FR:reactor/board-page/look.perf.chunks
   */
  const viewKey = JSON.stringify([sel.repos, sel.milestones, sel.needs, sel.hidePinned]);
  const [chunk, setChunk] = useState({ key: viewKey, n: ROW_CHUNK });
  const rowLimit = chunk.key === viewKey ? chunk.n : ROW_CHUNK;
  if (chunk.key !== viewKey) setChunk({ key: viewKey, n: ROW_CHUNK });
  useEffect(() => {
    if (shown.length <= rowLimit) return undefined;
    const id = setTimeout(() => setChunk((c) => ({ key: viewKey, n: (c.key === viewKey ? c.n : ROW_CHUNK) + ROW_CHUNK })), 30);
    return () => clearTimeout(id);
  }, [shown.length, rowLimit, viewKey]);
  // A group with no row after the filters drops out of this list. Its saved open state and order stay in the page state, so it returns as it was:
  // @req FR:reactor/board-page/open.groups.filtered.kinds
  // @req FR:reactor/board-page/open.groups.filtered.keep
  // @req FR:reactor/board-page/open.groups.filtered.back
  const groups = groupRows(shown, needsMe);
  const rankedList = ranked ? rankedRows(shown, needsMe) : [];
  /** The rows Focus walks: the board selection with the Needs me lens off, then the group or PRs the owner picked. @req FR:reactor/focus/queue.scope */
  // @req FR:reactor/focus/queue.scope.lens
  const focusRows = (f: NonNullable<typeof focus> | undefined) => {
    if (f?.all) return f.keys ? walkRows.filter((r) => f.keys!.some((k) => keyOf(r).toLowerCase() === k.toLowerCase())) : walkRows;
    if (f?.variant === 'collections' || f?.variant === 'latest') { const r = visible(walkRows, { repos: [], milestones: sel.milestones, search: '', needs: false }); return f.variant === 'latest' ? r.filter((x) => x.detail?.latest) : r; }
    const base = visible(walkRows, { ...sel, needs: false });
    if (!f || (!f.keys && !f.group && !f.parent && !f.variant)) return listRows(walkRows, { ...sel, needs: false }).filter((r) => groupOfRow(r) !== 'pinned'); // Focus takes pinned PRs only through Include pinned.
    if (f?.variant === 'nopins') return base.filter((r) => !r.detail?.pinned);
    if (f?.keys) return base.filter((r) => f.keys!.some((k) => keyOf(r).toLowerCase() === k.toLowerCase()));
    if (f?.group) return groupRows(base, false).find((g) => g.id === f.group)?.rows ?? [];
    if (f?.parent) return groupRows(base, false).filter((g) => GROUP_TREE[f.parent as ParentId]?.includes(g.id)).flatMap((g) => g.rows);
    return base;
  };
  /** The one milestone the board shows as a release. @req FR:reactor/releases/view.@page */
  const oneRelease = (ps.milestones ?? []).filter((m) => m !== LATEST).length === 1 && (ps.milestones ?? []).length === 1 ? ps.milestones![0]! : undefined;
  /** The rows Focus serves for a start: the one list of every count. @req FR:reactor/focus/queue.one */
  const served = (rows: QueueRow[], f: NonNullable<typeof focus> | undefined) => servedRows(rows, now(), { mode: ps.focus?.mode, boxMinutes: ps.focus?.boxMinutes }, resumeFocus(ps.focus, f, now()));
  const focusCount = countOf(served(focusRows(undefined), undefined));
  /** The Focus button counts the current filter; the menu also offers every repo. @req FR:reactor/focus/enter.button.menu */
  const [chrome, setChrome] = useState<FocusChrome | undefined>();
  const filterOn = (ps.repos ?? []).length > 0 || (ps.milestones ?? []).length > 0 || !!search.trim();
  const viewLine = (() => {
    const repos = (ps.repos ?? []).map(repoName);
    const parts = [repos.length === 0 ? S.focusEveryRepo : repos.length <= 2 ? repos.join(', ') : t('focusRepos', { n: repos.length }), ...((ps.milestones ?? []).length ? [(ps.milestones ?? []).join(', ')] : []), ...(search.trim() ? [`“${search.trim()}”`] : [])];
    return parts.join(' · ');
  })();
  /** What the owner can include before Focus starts. @req FR:reactor/focus/pre */
  const preInput = useMemo<PreInput>(() => {
    // The boxes that start on hold exactly the rows the button counts. @req FR:reactor/focus/queue.one
    const view = focusRows(undefined);
    const pinned = walkRows.filter((r) => r.group === 'pinned' || r.detail?.pinned);
    const pool = visible(walkRows, { ...sel, milestones: [], needs: false }).filter((r) => r.group !== 'pinned' && !r.detail?.pinned);
    return { view, pool, board: walkRows.filter((r) => r.group !== 'pinned' && !r.detail?.pinned && r.group !== 'snoozed'), pinned, viewIsPinned: false };
  }, [walkRows, ps.repos, ps.milestones, search]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The path to ship: the PRs of the one milestone in scope, with its due date and its GitHub page. @req FR:reactor/focus/path */
  // @req FR:reactor/focus/path.due.header
  const ship = useMemo(() => {
    if (!oneRelease) return undefined;
    const rs = listRows(boardRows, { ...sel, needs: false }).filter((r) => groupOfRow(r) !== 'pinned' && r.detail?.milestone?.name === oneRelease);
    const m = rs.find((r) => r.detail?.milestone?.dueOn)?.detail?.milestone;
    const repo = rs[0]?.repo;
    return { name: oneRelease, ...(m?.dueOn ? { dueOn: m.dueOn } : {}), url: repo ? `https://github.com/${repo}/milestones` : 'https://github.com', rows: rs };
  }, [boardRows, ps.repos, ps.milestones, search, oneRelease]); // eslint-disable-line react-hooks/exhaustive-deps
  const preBoxList = useMemo(() => preBoxes(preInput), [preInput]);
  const [pre, setPre] = useState(false);
  /** Opens the questions before Focus, or starts at once when the view offers no choice. @req FR:reactor/focus/pre.skip */
  // @req FR:reactor/focus/enter.button.scope
  // @req FR:reactor/focus/pre.milestone.none
  const askFocus = () => { if (pre) return; if (!oneRelease && hasChoice(preBoxList)) setPre(true); else startFocus(); };
  const cardsOf = useCallback((rows: QueueRow[]) => served(rows, { keys: rows.map(keyOf), all: true }), [now, ps.focus]); // eslint-disable-line react-hooks/exhaustive-deps
  // Focus leaves Settings and Monitoring, so its command bar and Leave focus always show.
  const startFocus = (f: NonNullable<typeof focus> = {}) => { setScope(undefined); setPre(false); if (settingsOpen) closeSettings(); if (monitoringOpen) closeMonitoring(); setFocus(f); };
  /** Leaves Focus and keeps the walkthrough for a return, with the focus on the row of the last card. @req FR:reactor/focus/enter.exit */
  const focusPane = useRef(false);
  /** What showed before a notice link opened its view. */
  const before = useRef<{ focus: typeof focus; settings: boolean; monitoring: boolean; top: number }>(undefined);
  const boardTop = () => document.querySelector<HTMLElement>('.rx-bd')?.scrollTop ?? 0;
  /** Opens the view of a notice link: Focus on exactly its items, or their list. @req FR:reactor/board-page/notify.scope */
  const openScope = (kind: ScopeKind, walk: boolean) => {
    const keys = scopeRows(kind, boardRows).map(keyOf);
    if (!keys.length) return;
    if (!scope) before.current = { focus, settings: settingsOpen, monitoring: monitoringOpen, top: boardTop() };
    if (settingsOpen) closeSettings();
    if (monitoringOpen) closeMonitoring();
    setPre(false);
    focusPane.current = false;
    setScope(kind);
    setFocus(walk ? { keys, all: true } : undefined);
  };
  /** Back to the view from before, as it was. @req FR:reactor/board-page/notify.scope.back */
  const closeScope = () => {
    const was = before.current;
    setScope(undefined);
    setFocus(was?.focus);
    focusPane.current = false;
    if (was?.settings) openSettings?.();
    if (was?.monitoring) openMonitoring?.();
    if (was?.top) setTimeout(() => { const b = document.querySelector<HTMLElement>('.rx-bd'); if (b) b.scrollTop = was.top; }, 0);
  };
  const escScope = useRef<() => void>(undefined);
  escScope.current = scope && !focus ? closeScope : undefined;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as Element | null)?.closest?.('[role=menu],[role=dialog],[role=listbox]') && !isTyping(e.target as Element)) escScope.current?.(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);
  // The holds live with the page, so leaving Focus keeps them. @req FR:reactor/focus/undo.hold.keep
  const holds = useHoldStore();
  const heldList = useSyncExternalStore(holds.subscribe, holds.held);
  // @req FR:reactor/focus/undo.hold.keep.row
  const heldKeys = useMemo(() => new Set(heldList.map((h) => h.key)), [heldList]);
  /** Undo from the board: the action goes, and its card is the current one on the return. @req FR:reactor/focus/undo.hold.keep.undo */
  const undoHeld = () => {
    const h = holds.cancel();
    const k = psRef.current.focus;
    if (!h || !k) return;
    const without = (keys: string[]) => keys.filter((x) => x !== h.key);
    const { [h.key]: _gone, ...outcomes } = (k as FocusSaved).outcomes ?? {};
    patch({ focus: { ...k, current: h.key, done: without(k.done), snoozed: without(k.snoozed), usedMin: Math.max(0, k.usedMin - h.mins), savedAt: new Date(now()).toISOString(), ...{ outcomes } } });
  };
  const leaveFocus = (last?: QueueRow) => {
    if (scope) { closeScope(); return; }
    setFocus(undefined);
    focusPane.current = false;
    const kept = psRef.current.focus;
    if (kept?.on) patch({ focus: { ...kept, on: false } });
    if (last) focusPr(rowKey(last));
  };
  // A restart reopens Focus where the owner left it on. @req FR:reactor/focus/enter.resume.open
  const reopened = useRef(false);
  useEffect(() => {
    if (loading || reopened.current) return;
    reopened.current = true;
    const k = psRef.current.focus;
    if (k?.on && resumeFocus(k, k.scope, now())) setFocus(k.scope ?? {});
  }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps
  // What a search finds that the view does not show: a row in a closed group is not on screen. @req FR:reactor/board-page/filter.search.outside
  const onScreen = new Set<string>();
  if ((search.trim() || linked) && ranked) for (const r of rankedList) onScreen.add(idOfRow(r));
  else if (search.trim() || linked) {
    const states = ps.open ?? {};
    for (const g of groups) {
      if (!rowsShown(states, g.id, layout)) continue;
      const split = g.id === 'pending' ? QUEUED_SUBS.filter((s) => g.rows.some((r) => (r.detail?.queued?.sub ?? 'update') === s)).length > 1 : g.id === 'decision' && !!subgroups(g.rows, DECISION_SUBS, decisionKind);
      for (const r of g.rows) if (!split || (states[g.id === 'pending' ? `pending:${r.detail?.queued?.sub ?? 'update'}` : `decision-${decisionKind(r)}`] ?? true)) onScreen.add(idOfRow(r));
    }
  }
  const outside = outsideMatches(boardRows, sel, onScreen);
  // A linked row the view hides shows on its own, so no filter or group changes. @req FR:reactor/app/link.show.hidden
  const linkedRow = linked ? walkRows.find((r) => !isFollowupRow(r) && rowKey(r).toLowerCase() === linked) : undefined;
  const linkedHidden = linkedRow && !onScreen.has(idOfRow(linkedRow)) ? linkedRow : undefined;
  const hiddenHits = hiddenByNumber(list?.hiddenPrs ?? [], sel).filter((h) => !boardRows.some((r) => keyOf(r).toLowerCase() === `${h.repo}#${h.number}`.toLowerCase()));
  const nextRow = (ranked ? rankedList : groups.flatMap((g) => g.rows)).find((r) => !isSuggestionRow(r));
  // The chat is a tab of the pane, and its links open through the page's own opener. @req FR:reactor/chat/tab.pane
  const openLink = useRef<Open>(() => undefined);
  /** The agent chat of the PR in the pane is a tab; Tori has a panel of her own. @req FR:reactor/chat/tab.pane @req FR:reactor/chat/tori.panel */
  /** The PR agent sessions of the machine, from Monitoring's list, as the chat switcher shows them. @req FR:reactor/chat/switch.list */
  const switchItems = useMemo(() => (driver?.view?.sessions ?? []).filter((s) => s.repo && s.number != null).map((s) => ({ key: `${s.repo}#${s.number}`, repo: s.repo!, number: s.number!, presence: (s.status === 'active' ? 'working' : 'available') as 'working' | 'available', status: s.title || (s.name.replace(/\s/g, '').toLowerCase() === `${s.repo}#${s.number}`.replace(/\s/g, '').toLowerCase() ? s.kindLabel : s.name) })), [driver?.view?.sessions]);
  const switchTo = (key: string) => { const r = all.find((x) => `${x.repo}#${x.number}`.toLowerCase() === key.toLowerCase()); if (r) requestChat(r); };
  const sessionsProp = host.chat && (switchItems.length || agentsList.length) ? { sessions: { items: switchItems, onPick: switchTo, agents: agentsList, onAgent: openAgent } } : {};
  /** The chat of a PR key, where its activity shows. @req FR:reactor/chat/read.activity */
  const openChatOf = (key: string, kind?: string) => { const r = all.find((x) => `${x.repo}#${x.number}`.toLowerCase() === key.toLowerCase()); if (!r) return; if (kind) setActFocus((f) => ({ kind, n: (f?.n ?? 0) + 1 })); requestChat(r); };
  // An action the owner takes shows in the open chat of its PR at once, as Requested, until the host row replaces it. @req FR:reactor/chat/read.activity.live
  // The icons of Settings reach every place that draws a repo icon through one resolver. @req FR:reactor/board-page/filter.repo.emoji
  const [, setRepoTick] = useState(0);
  const [actPending, setActPending] = useState<{ pending: ActivityEvent[]; version: number }>({ pending: [], version: 0 });
  const [actFocus, setActFocus] = useState<{ kind: string; n: number } | undefined>();
  const activityActions = {
    pending: actPending.pending, version: actPending.version, ...(actFocus ? { focus: actFocus } : {}), ...(openMonitoring ? { log: () => openMonitoring() } : {}),
    ...(host.post ? { post: (path: string) => host.post!(path) } : {}), askLoop: () => askLoop(),
    retry: (e: { key: string; kind: string }) => { const r = all.find((x) => `${x.repo}#${x.number}`.toLowerCase() === e.key.toLowerCase()); if (r) void act(r, e.kind as ActionKind, undefined, true); },
    startAnyway: () => { void host.post?.('/api/driver/start-anyway', {}).then(() => driver?.refresh()); },
  };
  const paneChat = {
    enabled: !!host.chat, ...(host.chat ? { host: host.chat } : {}), want: chatWant,
    render: (key: string, close: () => void, headerHost: HTMLElement | null) => {
      const m = /^(.+)#(\d+)$/.exec(key);
      if (!host.chat || !m) return null;
      const row = all.find((x) => `${x.repo}#${x.number}`.toLowerCase() === key.toLowerCase());
      return <PanelBoundary><ChatPanel key={key} question={row?.detail?.question} activity={activityActions} host={host.chat} target={{ kind: 'pr', repo: m[1]!, prNumber: Number(m[2]) }} title={row ? refOf(row) : key} open={(u, o) => openLink.current(u, o)}
        headerHost={headerHost} onTori={askTori} onClose={() => { close(); setChatDraft(undefined); }} {...(chatDraft ? { draft: chatDraft } : {})} {...(openMonitoring ? { onMonitoring: () => { close(); openMonitoring(); } } : {})} /></PanelBoundary>;
    },
  };
  const pane = usePane({ chat: paneChat, host, saved: ps.pane ?? {}, save: savePane, ready: !loading, rows: rowsNow, next: nextRow, hidden: settingsOpen || monitoringOpen, reserve: rail.shown && railOn ? rail.width : 0, onSites: openSettings, icons, onFilter: (repos) => patch({ repos }), onAct: (r, k) => void act(r, k as ActionKind) });

  /** A plain click loads the PR; the page keeps the number so a later update shows. @req FR:reactor/board-page/read.viewed.keep */
  /** Opens the PR in the pane and asks for its Chat tab. @req FR:reactor/chat/tab.pane */
  const requestChat = (r: QueueRow) => { setChatWant((p) => ({ n: (p?.n ?? 0) + 1, key: `${r.repo}#${r.number}` })); pane.openUrl(r.url); };
  const open: Open = (url, o) => {
    pane.openUrl(url, o);
    const row = !o?.external && rowsNow.find((r) => r.url === url);
    if (row) patch({ viewed: { ...ps.viewed, [rowKey(row)]: row.detail?.updatedAt ?? list!.at } });
  };
  openLink.current = open;

  /**
   * A link from another app shows its PR, and does nothing else.
   * @req FR:reactor/app/link.show
   * @req FR:reactor/app/link.show.outside
   * @req FR:reactor/app/link.safe
   */
  const showLink = useRef<(l: PrLink) => void>(() => undefined);
  showLink.current = (l) => {
    const want = `${l.owner}/${l.repo}#${l.number}`.toLowerCase();
    const row = marked.find((r) => rowKey(r).toLowerCase() === want);
    // The board comes back in front of any other view.
    if (settingsOpen) closeSettings();
    if (monitoringOpen) closeMonitoring();
    setPre(false);
    if (scope) { setScope(undefined); setFocus(undefined); } else if (focus) leaveFocus();
    pane.showPr();
    // A PR the queue does not hold is a plain page, so the pane says nothing of the list.
    open(row?.url ?? prAddress(l), row ? undefined : { plain: true });
    setLinked(want);
    if (row) { owe.current = { key: rowKey(row) }; setFocusKey(rowKey(row)); }
  };
  // Listening says the board is ready, so a link that came first arrives now. @req FR:reactor/app/link.wait
  const boardReady = state.phase === 'ready' && psReady;
  useEffect(() => (boardReady ? host.onLink?.((l) => showLink.current(l)) : undefined), [host, boardReady]);

  const drafts = ps.drafts ?? {};

  /**
 * The rows in view: those of open groups, in order.
 * @req FR:reactor/board-page/keys.rows.closed
 */
  /** The rows of an open group in the order they draw: a closed sub-group shows none. */
  const openRows = (g: { id: GroupId; rows: QueueRow[] }): QueueRow[] => {
    const subs = g.id === 'pending' ? QUEUED_SUBS.map((s) => ({ id: `pending:${s}`, rows: g.rows.filter((r) => (r.detail?.queued?.sub ?? 'update') === s) })).filter((s) => s.rows.length)
      : g.id === 'decision' ? subgroups(g.rows, DECISION_SUBS, decisionKind)?.map((s) => ({ id: `decision-${s.id}`, rows: s.rows })) : undefined;
    return subs && subs.length >= 2 ? subs.flatMap((s) => (ps.open?.[s.id] ?? true ? s.rows : [])) : g.rows;
  };
  // A follow-up or a suggestion row takes no focus, so the arrows pass it.
  const inView = (ranked ? rankedList.map((r) => ({ row: r, group: groupOfRow(r), key: rowKey(r) })) : groups.flatMap((g) => (rowsShown(ps.open ?? {}, g.id, layout) ? openRows(g).map((r) => ({ row: r, group: g.id, key: rowKey(r) })) : []))).filter((v) => !isSuggestionRow(v.row) && !isFollowupRow(v.row));
  const view = linkedHidden ? [{ row: linkedHidden, group: groupOfRow(linkedHidden), key: rowKey(linkedHidden) }, ...inView] : inView;
  const savedFor = (key: string, _row: QueueRow): SavedFor => ({ action: saved.actions[key], comment: saved.comments[key], error: saved.errors[key] ?? rowErr[key] });
  const tabKey = view.some((v) => v.key === focusKey) ? focusKey : view[0]?.key ?? null;
  // The guide shows the counts the board shows. @req FR:reactor/board-page/guide.count
  const setGuideCounts = useGuideCounts();
  const guideKey = groups.map((g) => `${g.id}:${g.rows.length}`).join(',');
  useEffect(() => { setGuideCounts?.(guideCounts(groups)); }, [guideKey]); // eslint-disable-line react-hooks/exhaustive-deps

/**
 * @req FR:reactor/board-page/act.mark.text
 * @req FR:reactor/board-page/act.mark.live
 */
  const flash = (m: Mark) => notify?.({ text: m.text, kind: m.error ? 'error' : 'done', ...(m.undo ? { undo: m.undo } : {}) });
/**
 * @req FR:reactor/board-page/act.comment.draft.drop
 */
  const setDraft = (key: string, text: string | undefined, keep = false) => {
    const { [key]: _gone, ...rest } = drafts;
    const next = text === undefined ? rest : { ...rest, [key]: text };
    if (!keep) { patch({ drafts: next }); return; }
    // Each keystroke shows at once and saves within 400 ms: @req FR:reactor/board-page/act.comment.draft
    psRef.current = { ...psRef.current, drafts: next };
    setPs(psRef.current);
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => { host.state?.(psRef.current).catch(() => undefined); }, 400);
  };
  const setComment = (key: string, text: string | null, row?: QueueRow) => {
    const prev = saved.comments[key]?.text;
    setSaved((s) => { const { [key]: _gone, ...rest } = s.comments; return { ...s, comments: text ? { ...rest, [key]: { text, at: new Date().toISOString() } } : rest }; });
    setDraft(key, undefined);
    host.setComment?.(key, text).catch(() => undefined);
    if (text && row) flash({ text: t('commentSaved', { pr: prName(row.repo, row.number) }), key, undo: () => setComment(key, prev ?? null) });
  };
  /** Shows the host's message, or its refusal, in the line under the header. */
  const say = (m: Mark) => flash(m);
  /** Drops the row's failure note and sets it again when there is a new one. */
  const setErr = (key: string, message?: string) => setRowErr((s) => { const { [key]: _gone, ...rest } = s; return message ? { ...rest, [key]: message } : rest; });
  /** Does the host's answer to an action, then reads the list and the saved set again. */
  const settle = async (key: string) => { await load(); setBusy((b) => { const { [key]: _x, ...rest } = b; return rest; }); setFlagsNow((f) => { const { [key]: _x, ...rest } = f; return rest; }); setPinsNow((p) => { const { [key]: _x, ...rest } = p; return rest; }); };
  /**
   * The action acts when picked: the host does it and answers. A flag shows at once and goes back if the host refuses.
   * @req FR:reactor/board-page/act.now
   * @req FR:reactor/board-page/act.now.busy
   * @req FR:reactor/board-page/act.now.error
   * @req FR:reactor/board-page/act.now.approve
   */
  // Approve is a direct GitHub call, not queued for AI: its row stays in place with the working marker until the host answers. @req FR:reactor/board-page/act.optimistic
  const SAVED_KINDS: readonly ActionKind[] = AI_KINDS;
  /**
   * A requested action is one notice from the click to the end: it names the PR, links to it, shows the place and the wait reason of the host, and ends as done or failed.
   * @req FR:reactor/board-page/act.progress
   */
  const watching = useRef(new Map<string, { kind?: string; action: string; pr: string; url: string; seen: boolean; /** When the owner asked, in ms. */ at: number; settled?: number; said?: string; retry: () => void; timer?: ReturnType<typeof setTimeout> }>());
  const tell = (key: string, p: Progress, kind: 'info' | 'done' | 'warning' | 'error' = 'info', extra: { undo?: () => void; text?: string; retry?: boolean; action?: { label: string; run: () => void }; details?: string[] } = {}) => {
    const w = watching.current.get(key);
    if (!w) return;
    // A new request drops the failure row of the same action. @req FR:reactor/board-page/notify.pr.replace
    if (p === undefined && kind === 'info') notifyApi?.clearKey(prFailKey(key, w.action));
    gate.speak({ action: w.action, rowKey: key, input: { text: extra.text ? prSentence(w.pr, w.action, extra.text) : progressText(w.action, w.pr, p), kind, ...(kind === 'info' ? { state: p && typeof p === 'object' && p.state === 'waiting' && p.why ? 'held' as const : 'working' as const } : {}), key: kind === 'error' || kind === 'warning' ? prFailKey(key, w.action) : prNoticeKey(key), ...(extra.undo ? { undo: extra.undo } : {}), action: extra.action ?? (extra.retry ? { label: S.actRetry, run: w.retry } : (host.chat ? { label: S.actOpenChat, run: () => openChatOf(key) } : { label: S.actOpenPr, run: () => host.open(w.url) })), ...(extra.retry ? { action2: { label: S.notifyDetails, run: () => openChatOf(key, w.kind) } } : {}) } });
  };
  const qref = useRef<NonNullable<NonNullable<typeof driver>['view']>['queue']>(undefined);
  qref.current = driver?.view?.queue;
  /** Only the host's list of ended runs marks a run as done, failed, or cancelled; a run in neither list did not start. */
  const check = (key: string) => {
    const w = watching.current.get(key);
    if (!w) return;
    const queue = qref.current;
    const it = queue?.items.find((x) => x.key === key);
    if (it) {
      w.seen = true;
      const start = it.startAnyway && host.post ? { label: S.actStartAnyway, run: () => { void host.post!('/api/driver/start-anyway', {}).then(() => driver?.refresh()); } } : undefined;
      const p: Progress = it.state === 'running' ? { state: 'running' } : { state: 'waiting', ...(it.rank ? { rank: it.rank } : {}), ...(it.position ? { position: it.position.n } : {}), ...(it.why ? { why: it.why } : {}) };
      if (changed(w, p)) tell(key, p, 'info', start ? { action: start } : {});
      return;
    }
    const end = queue?.finished?.find((f) => f.key === key && (!w.kind || !f.kind || f.kind === w.kind) && Date.parse(f.at) >= w.at - 1000);
    const stop = () => { clearTimeout(w.timer); watching.current.delete(key); };
    if (end) {
      if (end.outcome === 'done') tell(key, 'done', 'done');
      // The notice of the Host already tells this failure, so the page takes its own one away. @req FR:reactor/sweep-driver/notice.copy
      else if (end.told) notifyApi?.clearKey(prNoticeKey(key));
      else tell(key, { state: 'ended', outcome: end.outcome, reason: end.reason || S.actNoCause }, end.outcome === 'failed' ? 'error' : 'warning', { retry: true });
      stop();
    } else if (w.settled && Date.now() - w.settled >= 10000) {
      tell(key, { state: 'not-started', reason: queue?.hold || S.actNoCause }, 'warning', { retry: true });
      stop();
    }
  };
  const qitems = driver?.view?.queue?.items;
  useEffect(() => { for (const key of [...watching.current.keys()]) check(key); }, [qitems]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { for (const w of watching.current.values()) clearTimeout(w.timer); }, []);
  const IMPORTANCE: readonly FlagKind[] = ['blocker', 'priority', 'stretch'];
  const loopOff = useRef(false);
  const [loopAsk, setLoopAsk] = useState<{ done: (ok: boolean) => void } | null>(null);
  /** True once the owner accepted what a Loop costs, or turned the note off. */
  const askLoop = (): Promise<boolean> => (loopConfirmed() || loopOff.current ? Promise.resolve(true) : new Promise<boolean>((done) => setLoopAsk({ done })));
  const act = async (row: QueueRow, kind: ActionKind, assignee?: string, noConfirm?: boolean): Promise<{ failed: string } | undefined> => {
    let failed: string | undefined;
    const key = rowKey(row);
    // A held action has the row until it is sent or undone. @req FR:reactor/focus/undo.hold.keep.row
    if (busy[key] || !host.setAction || holds.held().some((h) => h.key === key)) return;
    if (kind === 'hand-off' && !assignee) { setHandOff(row); return; }
    // The first Loop of a session says what it costs. @req FR:reactor/actions/loop.cost
    if ((kind === 'loop' || kind === 'loop-autopilot') && !(await askLoop())) return;
    // Focus holds the action 8 seconds with Undo, so it asks no confirm. @req FR:reactor/focus/card.primary.confirm
    if (!noConfirm && (kind === 'approve' || kind === 'approve-merge' || kind === 'request-changes')) {
      const rc = kind === 'request-changes';
      const merge = kind === 'approve-merge';
      const ask = { message: rc ? S.requestDialog : merge ? S.approveMergeDialog : S.approveDialog, detail: t(rc ? 'requestDetail' : merge ? 'approveMergeDetail' : 'approveDetail', { pr: prName(row.repo, row.number), title: row.detail?.subject ?? row.title }), confirm: rc ? S.requestGo : merge ? S['act_approve-merge'] : S.approveGo, cancel: S.approveCancel };
      const ok = await askConfirm(ask);
      if (!ok) return;
    }
    if (kind !== 'pin') {
      const ts = new Date().toISOString();
      const row: ActivityEvent = { id: `opt:${key}:${kind}`, ts, updated: ts, kind, text: t('actReqRow', { action: progressAction(kind) }), summary: t('actReqRow', { action: progressAction(kind) }), state: 'requested', actor: 'owner', key };
      setActPending((s) => ({ pending: [...s.pending.filter((x) => x.id !== row.id && Date.now() - Date.parse(x.ts) < 30000), row], version: s.version + 1 }));
    }
    /** Takes the "requested" row out of the chat; the host history says what happened. */
    const dropPending = () => setActPending((s) => ({ pending: s.pending.filter((x) => x.id !== `opt:${key}:${kind}`), version: s.version + 1 }));
    const flag = (FLAG_KINDS as readonly string[]).includes(kind) ? (kind as FlagKind) : undefined;
    const pin = kind === 'pin';
    const op = flag ? (row.detail?.flags?.includes(flag) ? 'remove' : 'add') : pin ? (row.detail?.pinned ? 'remove' : 'add') : undefined;
    if (pin) setPinsNow((p) => ({ ...p, [key]: op === 'add' }));
    setBusy((b) => ({ ...b, [key]: kind }));
    setErr(key);
    // The owner sees the request at once, before the host answers. @req FR:reactor/board-page/act.progress
    // Hand off is a direct action: it ends when the host answers. @req FR:reactor/board-page/act.progress.direct
    const progressive = AI_KINDS.includes(kind);
    if (progressive) { clearTimeout(watching.current.get(key)?.timer); watching.current.set(key, { kind, action: progressAction(kind), pr: prName(row.repo, row.number), url: row.url, seen: false, at: Date.now(), retry: () => { void act(row, kind, assignee, true); } }); tell(key, undefined); }
    // The row moves at once from local state; it goes back if the host fails. @req FR:reactor/board-page/act.optimistic
    const before = saved.actions[key];
    if (SAVED_KINDS.includes(kind)) setSaved((s) => ({ ...s, actions: { ...s.actions, [key]: { kind, at: new Date(now()).toISOString() } } }));
    // A setup prompt that holds this PR opens once it shows. @req FR:reactor/board-page/prompt.open
    if (AI_KINDS.includes(kind)) hostUi.watch(key);
    // A pick of another importance swaps the label in one step. @req FR:reactor/board-page/act.select.importance
    const drop = flag && op === 'add' ? IMPORTANCE.filter((x) => x !== flag && row.detail?.flags?.includes(x)) : [];
    if (flag) setFlagsNow((f) => ({ ...f, [key]: { kind: flag, on: op === 'add', ...(drop.length ? { drop } : {}) } }));
    try {
      const body: { kind: ActionKind; confirm?: string[]; op?: 'add' | 'remove'; replaces?: FlagKind; assignee?: string } = { kind, ...(assignee ? { assignee } : {}), ...(op ? { op } : {}), ...(drop[0] ? { replaces: drop[0] } : {}) };
      // The host names a risk, such as a pending draft review; the owner confirms it and the same call goes again. @req FR:reactor/board-page/act.draft
      // Each confirm is its own step: the call carries only the ones the owner accepted, so the cost note of a Loop never skips the draft review. The cost note was asked before the call. @req FR:reactor/board-page/act.draft
      const accepted: string[] = [];
      let r: ActResult | void;
      for (;;) {
        try { r = (await host.setAction(key, { ...body, ...(accepted.length ? { confirm: accepted } : {}) })) as ActResult | void; break; } catch (e) {
          const need = (e as { confirm?: string }).confirm;
          if (!need || accepted.includes(need)) throw e;
          if (need !== 'loop-cost') {
            const ask = { message: errorText(e), detail: '', confirm: actionName(kind), cancel: S.approveCancel };
            if (!(await askConfirm(ask))) throw new Declined();
          }
          accepted.push(need);
        }
      }
      // @req FR:reactor/board-page/act.mark.undo
      const undo = flag ? () => { void (async () => { setBusy((b) => ({ ...b, [key]: kind })); try { await host.setAction!(key, drop[0] ? { kind: drop[0], op: 'add', replaces: kind as FlagKind } : { kind, op: op === 'add' ? 'remove' : 'add' }); } catch (e) { say({ text: errorText(e), key, error: true }); } await settle(key); })(); }
        : kind === 'snooze' || kind === 'review' || kind === 'sweep' || kind === 'assist' || kind === 'autopilot' ? () => { void (async () => { try { await host.setAction!(key, null); } catch { /* the page reads the list again */ } await load(); })(); } : undefined;
      if (progressive) { const w = watching.current.get(key); if (w) { w.settled = Date.now(); w.timer = setTimeout(() => check(key), 10100); } tell(key, undefined, 'info', { ...(undo ? { undo } : {}), ...(r?.message ? { text: r.message } : {}) }); void driver?.refresh(); }
      else {
        // The one builder: the PR, the label of the action, and the state; a pending intent ends as done when the host drops it. @req FR:reactor/board-page/notify.pr.replace
        const pr = prName(row.repo, row.number); const label = progressAction(kind);
        // @req FR:reactor/sweep-driver/switch.untrusted.tools.note
        const note = kind === 'assign-me' && aiReadsOnly(row) && !row.detail?.bot ? ` ${S.aiReadOnly}` : '';
        if (r?.pending) pendingActs.current.set(key, { label, pr, note });
        gate.speak({ action: label, rowKey: key, input: { text: `${r?.pending || r?.message ? prSentence(pr, label, r.message) : t('actDone', { action: label, pr })}${note}`, kind: r?.pending ? 'info' : 'done', ...(r?.pending ? { state: 'working' as const } : {}), key: prNoticeKey(key), ...(undo ? { undo } : {}) } });
      }
    } catch (e) {
      const message = errorText(e);
      failed = message;
      if (progressive) { if (e instanceof Declined) notifyApi?.clearKey(prNoticeKey(key)); else tell(key, undefined, 'error', { text: message }); watching.current.delete(key); }
      dropPending();
      if (!(e instanceof Declined)) { setErr(key, message); if (!progressive) notify?.({ text: prSentence(prName(row.repo, row.number), actionName(kind), message), kind: 'error', key: prFailKey(key, actionName(kind)) }); }
      // @req FR:reactor/board-page/act.optimistic.rollback
      if (SAVED_KINDS.includes(kind)) setSaved((s) => { const { [key]: _gone, ...rest } = s.actions; return { ...s, actions: before ? { ...rest, [key]: before } : rest }; });
    }
    await settle(key);
    // An action the host does at once is done when it answers, so it shows no spinner. @req FR:reactor/chat/read.activity.live
    if (!progressive) dropPending();
    // The pane shows GitHub, so it reloads when the step changed the PR it shows. @req FR:reactor/board-page/read.act
    if (pane.active === key && (kind === 'approve' || kind === 'approve-merge' || kind === 'autopilot' || flag)) pane.reload();
    return failed === undefined ? undefined : { failed };
  };
  /** The button of a fix that Reactor offers: its route, else its page link. @req FR:reactor/focus/review.fix */
  const runFix = async (row: QueueRow): Promise<'sent' | 'navigated'> => {
    const a = row.detail?.ctaAction;
    if (a?.route) {
      if (a.route.method === 'PUT' && a.route.body?.kind === 'assist') { const res = await act(row, 'assist'); if (res) throw new Error(res.failed); return 'sent'; }
      await host.post?.(a.route.path, a.route.body);
      return 'sent';
    }
    if (a?.link === 'settings' || a?.link === 'settings:account') openSettings?.();
    else if (a?.link === 'monitoring') openMonitoring?.();
    else if (a?.url) host.open(a.url, { external: true });
    else host.open(row.url, { external: true });
    return 'navigated';
  };
  const clear = async (key: string) => {
    setSaved((s) => { const { [key]: _gone, ...rest } = s.actions; return { ...s, actions: rest }; });
    try { await host.setAction?.(key, null); } catch (e) { say({ text: errorText(e), key, error: true }); }
    await load();
  };
  /**
   * Sets, removes, or creates the milestone: the row shows it at once, and shows the old one again when the host fails.
   * @req FR:reactor/board-page/act.milestone.optimistic
   */
  const saveMilestone = async (row: QueueRow, change: MilestoneChange, shown: { name: string; dueOn?: string } | null) => {
    const key = rowKey(row);
    const pr = prName(row.repo, row.number);
    setMilestonesNow((s) => ({ ...s, [key]: shown }));
    setErr(key);
    try {
      const r = await host.setMilestone!(key, change);
      notify?.({ text: r.message, kind: 'done', key: prNoticeKey(key) });
    } catch (e) {
      const message = errorText(e);
      setErr(key, message);
      notify?.({ text: prSentence(pr, S.msName, message), kind: 'error', key: prFailKey(key, S.msName) });
    }
    await load();
    setMilestonesNow((s) => { const { [key]: _x, ...rest } = s; return rest; });
  };
  const pickMilestone = (row: QueueRow, p: MilestonePick) => {
    if (p === 'new') setNewMilestone(row);
    else if (p === null) void saveMilestone(row, { number: null }, null);
    else void saveMilestone(row, { number: p.number }, { name: p.title, ...(p.dueOn ? { dueOn: p.dueOn } : {}) });
  };
  /** Saves the waits the owner picked, then reads the list again, also after a save that failed in part. */
  const saveBlocks = async (row: QueueRow, way: BlockWay, change: { add: number[]; remove: number[] }) => {
    const key = rowKey(row);
    const item = way === 'blockedBy' ? S.blockedByItem : S.blocksItem;
    notify?.({ text: t('blocksBusy', { pr: prName(row.repo, row.number) }), kind: 'info', state: 'working', key: prNoticeKey(key) });
    try {
      const r = await host.setBlocks!(key, way, change);
      notify?.({ text: r.message, kind: 'done', key: prNoticeKey(key) });
    } catch (e) {
      notifyApi?.clearKey(prNoticeKey(key));
      notify?.({ text: prSentence(prName(row.repo, row.number), item, errorText(e)), kind: 'error', key: prFailKey(key, item) });
    }
    await load();
  };
  /**
   * An action and a comment share one PR: picking one keeps the other.
   * @req FR:reactor/board-page/act.select
   * @req FR:reactor/board-page/act.comment
   * @req FR:reactor/board-page/act.comment.coexist
   * @req FR:reactor/board-page/act.mark
   */
  const pick = (row: QueueRow, v: ActionKind | 'comment' | '') => {
    const key = rowKey(row);
    // An AI action that nothing would run is never started, by menu or by key. @req FR:reactor/sweep-driver/ai.menu
    if (!aiGate.ready && (v === 'comment' || AI_KINDS.includes(v as ActionKind))) return;
    // A label action the repo has no label for is never sent. @req FR:reactor/board-page/act.select.labels
    if (v !== '' && v !== 'comment' && !rowChoices(row.labelActions).includes(v)) return;
    if (v === 'comment') { setCommentFocus(key); setDraft(key, drafts[key] ?? saved.comments[key]?.text ?? ''); return; }
    if (v === '') void clear(key); else void act(row, v);
  };

  // Puts a PR in focus in the list: its group opens, and the row takes focus after the render. @req FR:reactor/sweep-driver/gauge.popover.servers.open
  const focusPr = (key: string) => {
    const g = groups.find((x) => x.rows.some((r) => rowKey(r) === key));
    if (!ranked && g && !rowsShown(ps.open ?? {}, g.id, layout)) { const par = parentOf(g.id); patch({ open: { ...ps.open, [g.id]: true, ...(par ? { [par]: true } : {}) } }); }
    owe.current = { key };
    setFocusKey(key);
  };
  // Focus the page owes after a render: @req FR:reactor/board-page/keys.mod
  useLayoutEffect(() => {
    const o = owe.current;
    if (!o) return;
    const el = rowEl(o.key);
    if (!el) return;
    owe.current = null;
    // @req FR:reactor/focus/a11y.focus.return
    // @req FR:reactor/focus/enter.exit.row
    if (o.comment) el.querySelector<HTMLElement>('textarea')?.focus(); else { el.focus(); el.scrollIntoView?.({ block: 'nearest' }); }
  });
  useEffect(() => {
    const seen = (e: FocusEvent) => { const li = (e.target as Element | null)?.closest?.('li.rx-row[data-key]') as HTMLElement | null; if (li) setFocusKey(li.dataset.key ?? null); };
    document.addEventListener('focusin', seen);
    return () => document.removeEventListener('focusin', seen);
  }, []);

  /**
   * Asks the host to read, then says what happened: new, updated, and gone rows; a read too soon after the last; a rate limit; or the failure.
   * @req FR:reactor/board-page/state.refresh.result
   * @req FR:reactor/board-page/state.refresh.error
   */
  // `every` reads every PR, whatever the view shows. @req FR:reactor/board-page/look.header.refresh.every
  const refresh = async (every = false) => {
    setRefreshing(true); setNote(undefined);
    const clock = timeText;
    try {
      // A milestone filter refreshes the whole milestone, the PRs that other filters hide too. @req FR:reactor/board-page/state.refresh.scope
      const picked = ps.milestones ?? [];
      const milestones = [...new Set([...picked.filter((m) => m !== LATEST && m !== NONE), ...(picked.includes(LATEST) ? boardRows.flatMap((x) => (x.detail?.latest && x.detail.milestone ? [x.detail.milestone.name] : [])) : [])])];
      const r = await host.act(!every && (filtered || search.trim()) ? { type: 'refresh', view: shown.filter((x) => !isSuggestionRow(x)).map((x) => `${x.repo}#${x.number}`), ...(milestones.length ? { milestones } : {}) } : { type: 'refresh' });
      if (!r) return;
      if (r.state === 'limited') { setNote({ text: t('refreshLimited', { time: clock(r.limitedUntil ?? r.readAt) }), error: true }); return; }
      setReadAt(Date.parse(r.readAt));
      const age = r.state === 'capped' ? now() - Date.parse(r.readAt) : 0;
      if (r.state === 'capped' || r.state === 'current') { setNote({ text: t('refreshCurrent', { age: age < 3000 ? S.ageNow : ageText(age) }), error: false }); return; }
      const parts = [r.added && t('refreshNew', { n: r.added }), r.changed && t('refreshChanged', { n: r.changed }), r.removed && t('refreshGone', { n: r.removed })].filter(Boolean).join(', ');
      setNote({ text: parts ? t('refreshChanges', { time: clock(r.readAt), changes: parts }) : t('refreshUpdated', { time: clock(r.readAt) }), error: false });
    } catch (e) {
      const reset = (e as { resetAt?: unknown }).resetAt;
      setNote({ text: typeof reset === 'string' ? t('refreshLimited', { time: clock(reset) }) : t('refreshFailed', { message: errorText(e) }), error: true });
    } finally { setRefreshing(false); }
  };

  // After a failed read, Retry reads the list again. @req FR:reactor/board-page/state.error.keep
  retryRef.current = () => void (readFailed.current ? load() : refresh());
  // Start sweep reads first, then the PRs in view go to the front. @req FR:reactor/sweep-driver/sweep.now.front
  const startSweep = async () => { await refresh(); await driver?.sweepNow(shown.filter((x) => !isSuggestionRow(x)).map((x) => `${x.repo}#${x.number}`)); };
  const asked = useRef({ refresh, startSweep });
  asked.current = { refresh, startSweep };
  useEffect(() => {
    const again = (e: Event) => void asked.current.refresh((e as CustomEvent<{ every?: boolean }>).detail?.every);
    const sweep = () => void asked.current.startSweep();
    window.addEventListener('rx-refresh', again);
    window.addEventListener('rx-start-sweep', sweep);
    return () => { window.removeEventListener('rx-refresh', again); window.removeEventListener('rx-start-sweep', sweep); };
  }, []);
  // The menu commands of the shell, and Cmd+, or Ctrl+, for Settings: @req FR:reactor/board-page/keys.settings
  const cmd = useRef<(c: string) => void>(undefined);
  cmd.current = (c) => {
    if (c === 'settings') { if (settingsOpen) closeSettings(); else openSettings?.(); }
    else if (c === 'scope') document.querySelector<HTMLElement>('.rx-rail [data-tile]')?.focus();
    else if (c === 'shortcuts') setHelpOpen(true);
    else if (c === 'refresh') void refresh();
    else if (c === 'nav') rail.toggle();
    else if (c === 'nav-size') rail.resize();
  };
  useEffect(() => host.onCommand?.((c) => cmd.current?.(c)), [host]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); return; }
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyB' && !e.shiftKey) { e.preventDefault(); if (e.altKey) rail.resize(); else rail.toggle(); return; }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === ',' && openSettings) { e.preventDefault(); if (settingsOpen) closeSettings(); else openSettings(); } };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  });

  // The keys of the board: a focused row keeps its arrows, Enter, and Space; from the page only Cmd+/ acts. @req FR:reactor/board-page/keys.mod
  const keys = useRef<(e: KeyboardEvent) => void>(undefined);
  keys.current = (e) => {
    if (e.defaultPrevented || isTyping(e.target as Element)) return;
    // The Undo of the notice by key, where the notice is the page's own. @req FR:reactor/focus/undo.hold.keep.key
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && !(focus && !settingsOpen && !monitoringOpen) && holds.held().length) { e.preventDefault(); undoHeld(); return; }
    if (focus) return;
    const k = keyAction({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
    if (!k) return;
    const stop = () => e.preventDefault();
    if (k.type === 'help') { stop(); setHelpOpen(true); return; }
    const target = e.target as Element;
    const here = target.closest('li.rx-row[data-key]') as HTMLElement | null;
    if (!here || target !== here) return;
    const cur = view.find((v) => v.key === here.dataset.key);
    if (k.type === 'move') {
      if (!view.length) return;
      stop();
      const i = cur ? view.indexOf(cur) : -1;
      const next = view[Math.max(0, Math.min(view.length - 1, i < 0 ? 0 : i + k.by))]!;
      const el = rowEl(next.key);
      el?.focus(); el?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (!cur) return;
    const { row, key, group } = cur;
    const more = hasDetails(row.detail, group, savedFor(key, row), row.stale);
    if (k.type === 'open') { stop(); open(row.url); }
    else if (more && (k.type === 'toggle' || k.type === 'expand' || k.type === 'collapse')) {
      stop();
      const on = k.type === 'toggle' ? !ps.details?.[key] : k.type === 'expand';
      patch({ details: { ...ps.details, [key]: on } });
    }
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current?.(e);
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, []);

  const all = marked;
  /** @req FR:reactor/board-page/open.shown.total */
  const total = countOf(marked);
  /**
   * @req FR:reactor/board-page/open.shown.count
   * @req FR:reactor/board-page/open.none
   * @req FR:reactor/board-page/open.groups.none
   */
  const shownCount = countOf(counted(marked, sel));
  const clearAll = () => { setSearch(''); patch({ act: false, repos: [], milestones: [] }); };
  const ageMs = list ? now() - Math.max(Date.parse(list.at), readAt ?? 0) : 0;
  const refreshPanel = { lines: last ? [t('refreshLast', { time: timeText(last.at) }), last.text] : [t('refreshNone', { age: ageText(ageMs) })], error: !!last?.error, onOpenLog: host.openLog && (() => void host.openLog?.()), onRevealLog: host.revealLog && (() => void host.revealLog?.()) };
  const at = list ? dayTimeText(list.at) : '';
  const tiles = list ? collectionTiles(boardRows, sel, list.collections, list.firstRepos, icons) : [];
  const filtered = needsMe || sel.repos.length > 0 || sel.milestones.length > 0;

  /** The action menu props of a row, shared by the row and the pane strip. */
  const selectOf = (r: QueueRow, key: string): SelectProps => ({ held: heldKeys.has(key), bot: !!r.detail?.bot, kind: saved.actions[key]?.kind, labels: r.labelActions, flags: r.detail?.flags, busy: busy[key] ?? intents[key] ?? r.intents?.find((i) => i.status !== 'failed')?.kind as ActionKind | undefined, hasComment: saved.comments[key] !== undefined, open: menuKey === key, onOpen: (o) => setMenuKey(o ? key : null), onPick: (x) => pick(r, x), ...(host.chat ? { chat: () => requestChat(r) } : {}),
    ...(host.milestones && host.setMilestone ? { milestoneName: r.detail?.milestone?.name, loadMilestones: () => host.milestones!(r.repo), onMilestone: (p: MilestonePick) => pickMilestone(r, p), milestoneBusy: key in milestonesNow } : {}),
    ...(host.blockChoices && host.setBlocks ? { onBlocks: (way: BlockWay) => setBlocksFor({ row: r, way }) } : {}) });
  const stripOf = (r: QueueRow): StripData => ({ now: now(), saved: savedFor(rowKey(r), r), select: host.setAction ? selectOf(r, rowKey(r)) : undefined, open });

  /**
   * The top bar, then the rail and the body, in one frame with the pane. Every state keeps the bar, so the window stays draggable.
   * @req FR:reactor/board-page/look.native
   * @req FR:reactor/board-page/look.fill
   */
  /** The draft the owner sends in the chat, from the decision panel. @req FR:reactor/decisions/panel.discuss */
  const discuss = host.chat ? (key: string, draft: string) => { const r = all.find((x) => `${x.repo}#${x.number}`.toLowerCase() === key.toLowerCase()); if (r) { setChatDraft(draft); requestChat(r); } } : undefined;
  // Outside Focus, the page shows the Undo notice of the held actions; Focus shows its own. @req FR:reactor/focus/undo.hold.keep.notice
  const held = focus && !settingsOpen && !monitoringOpen ? null : <HeldNotice holds={holds} onUndo={undoHeld} />;
  const frame = (body: ReactNode, top: ReactNode, side?: ReactNode) => <AgentChat.Provider value={host.chat ? { open: openAgent, host: host.chat } : null}><DecisionsProvider act={actSet} post={(p, b) => host.post ? host.post(p, b) : Promise.resolve({})} {...(discuss ? { discuss } : {})} onChange={() => void load()}><InterviewContext.Provider value={{ start: startInterview, has: (k) => walkRows.some((r) => keyOf(r).toLowerCase() === k.toLowerCase() && askOpen(r)) }}><FollowupsContext.Provider value={followups}><ReportContext.Provider value={report}>{pane.wrap(
    <div className="rx-page" data-platform={platform} data-focusing={focus ? '' : undefined}>
      <BoardColumn.Provider value={column}><AiGateContext.Provider value={aiGate}><ParkedContext.Provider value={parked}>{settingsOpen || monitoringOpen ? <div className="rx-bd">{body}{held}</div> : <main className="rx-bd" aria-label={S.title}>{body}{held}</main>}</ParkedContext.Provider></AiGateContext.Provider></BoardColumn.Provider>
      {/* The prompt and Set up cloud open from the board too; Settings has its own Set up cloud. @req FR:reactor/sweep-driver/cloud.setup.prompt */}
      {hostUi.dialog}
      <ConfirmHost />
      <PrLinkMenu open={open} />
      {/* The panel mounts in the shell, not in the board, so it opens above Settings and Monitoring while the board is hidden. @req FR:reactor/chat/tori.dock */}
      {toriOpen && host.chat && inShell(
        <aside className="rx-tori" data-testid="tori-panel" data-docked={toriDock || undefined}><PanelBoundary><ChatPanel question={prOpen && prKey && !agentId ? marked.find((r) => `${r.repo}#${r.number}`.toLowerCase() === prKey.toLowerCase())?.detail?.question : undefined} activity={activityActions} aboutPr={(c) => toriPr(marked.find((r) => r.number === c.number && r.repo.toLowerCase() === c.repo.toLowerCase()), driver?.view, c, now())} key={prOpen ? prKey : agentId ?? (toriCtx ? `tori:${toriCtx.repo}#${toriCtx.number}` : 'tori')} dock={{ docked: toriDock, flip: flipDock }} {...sessionsProp} host={host.chat} target={prOpen && prKey && !agentId ? { kind: 'pr', repo: prKey.split('#')[0]!, prNumber: Number(prKey.split('#')[1]) } : agentId ? { kind: 'agent', id: agentId } : { kind: 'reactor', ...(toriCtx ? { context: toriCtx } : {}) }} title={prOpen && prKey && !agentId ? prKey : agentId ? S.chatKindAgent : S.chatTori} open={open} onClose={() => { setToriOpen(false); setToriDraft(undefined); setAgentId(null); setPrOpen(false); unread.refresh(); }} {...(toriDraft ? { draft: toriDraft } : {})} onTori={askTori} {...(openMonitoring ? { onMonitoring: () => { setToriOpen(false); openMonitoring(); } } : {})} /></PanelBoundary></aside>
      )}
      {loopAsk && <LoopCostDialog onStart={(skip) => { loopAsk.done(true); setLoopAsk(null); if (skip) void host.policy?.({ [LOOP_CONFIRM]: 'false' }).then(() => { loopOff.current = true; }, () => undefined); }} onCancel={() => { loopAsk.done(false); setLoopAsk(null); }} />}
      {handOff && host.collaborators && (
        <HandOffDialog title={refOf(handOff)} load={() => host.collaborators!(handOff.repo)} onCancel={() => setHandOff(null)}
          meCurrent={!handOff.detail?.handedOff && !handOff.detail?.assignee && (handOff.detail?.mine ?? !handOff.detail?.author ? true : !!handOff.detail?.assignedToMe)} current={handOff.detail?.assignee}
          onPick={async (p) => {
            const row = handOff;
            setHandOff(null);
            // Me takes the turn back, or takes it; any other person gets a confirm first. @req FR:reactor/board-page/act.assign
            if (!p) { if (row.detail?.handedOff || row.detail?.assignee) await act(row, row.detail?.handedOff ? 'assign-back' : 'assign-me'); else if (!(row.detail?.mine ?? !row.detail?.author) && !row.detail?.assignedToMe) await act(row, 'assign-me'); return; }
            const ask = { message: t('handOffAsk', { ref: refOf(row) }), detail: t('handOffDetail', { name: p.name ?? p.login }), confirm: S.handOffConfirm, cancel: S.approveCancel };
            const ok = await askConfirm(ask);
            if (ok) await act(row, 'hand-off', p.login);
          }} />
      )}
      {newMilestone && <NewMilestoneDialog title={refOf(newMilestone)} onCancel={() => setNewMilestone(null)}
        onCreate={(m) => { const row = newMilestone; setNewMilestone(null); void saveMilestone(row, m, { name: m.title, ...(m.dueOn ? { dueOn: m.dueOn } : {}) }); }} />}
      {blocksFor && host.blockChoices && <BlocksDialog way={blocksFor.way} title={refOf(blocksFor.row)} load={() => host.blockChoices!(rowKey(blocksFor.row), blocksFor.way)} onCancel={() => setBlocksFor(null)}
        onSave={(change) => { const { row, way } = blocksFor; setBlocksFor(null); void saveBlocks(row, way, change); }} />}
      {host.setup && <PanelBoundary><SetupDialog host={host} onSettings={openSettings} /></PanelBoundary>}
      {!settingsOpen && host.setupCloud && <CloudSetupDialog host={host} onDone={() => driver?.refresh()} />}
    </div>,
    setColumn, top, settingsOpen ? <PanelBoundary><SettingsView host={host} driver={driver} section={settingsSection} search={settingsSearch} onDone={closeSettings} onOpenPr={(url, o) => { closeSettings(); open(url, o); }} /></PanelBoundary> : monitoringOpen && driver ? <MonitoringView driver={driver} rows={list?.rows} onDone={closeMonitoring} onSettings={openSettings} /> : undefined, side, railOn && rail.shown ? rail.width : 0, stripOf,
  )}</ReportContext.Provider></FollowupsContext.Provider></InterviewContext.Provider></DecisionsProvider></AgentChat.Provider>;
  // The expanded rail holds Notifications, Sweep, Feedback, and Settings; any other nav state moves them to the top bar. @req FR:reactor/board-page/nav.tools.top
  const toolsInRail = railOn && rail.shown;
  const railState = { on: rail.fits ? rail.shown : rail.over, toggle: rail.toggle, narrow: !rail.fits, inNav: toolsInRail };
  const capacity = openMonitoring && driver ? { driver, monitoringOn: monitoringOpen, onMonitoring: openMonitoring, onCloseMonitoring: closeMonitoring, onSweepSettings: openSettings ? () => { setSettingsSection('sweep'); if (!settingsOpen) openSettings(); } : undefined, onFocusPr: focusPr } : undefined;
  const bar = (extra: Partial<Parameters<typeof TopBar>[0]> = {}) => (
    <TopBar title={focus && list ? t('focusTitleOf', { view: chrome?.ship ? chrome.ship.name : focus.all ? S.focusAllScope : focus.group ? groupTitle(focus.group) : focus.parent ? groupTitle(focus.parent as ParentId) : scopeName(tiles, sel, needsMe, milestoneChips(boardRows, sel)) }) : list ? scopeName(tiles, sel, needsMe, milestoneChips(boardRows, sel)) : S.title} subtitle={list ? (loading ? undefined : shownText(shownCount, total)) : undefined}
      filtered={filtered} onClear={clearAll} search={settingsOpen ? settingsSearch : search} onSearch={settingsOpen ? setSettingsSearch : (v: string) => { setScope(undefined); setLinked(null); setSearch(v); }} searchRef={searchRef}
      searchLabel={settingsOpen ? S.settingsSearchLabel : S.searchLabel} searchPlaceholder={settingsOpen ? S.settingsSearch : S.search}
      menu={openMenu} back={settingsOpen ? closeSettings : monitoringOpen ? closeMonitoring : undefined} heading={monitoringOpen && !settingsOpen ? S.monTitle : undefined} noSearch={monitoringOpen && !settingsOpen} filters={list && list.rows.length > 0 && !railOn && rail.fits ? () => rail.toggle({}) : undefined}
      rail={list && list.rows.length > 0 ? railState : undefined}
      list={list && list.rows.length > 0 && !settingsOpen && !monitoringOpen ? { value: listView, onPick: (v) => patch({ layout: v }), ...(guide ? { onGuide: () => guide() } : {}) } : undefined}
      focus={list && list.rows.length > 0 ? { count: focusCount, on: !!focus, onLeave: chrome?.exit ?? (() => leaveFocus()), items: [], onView: askFocus } : undefined}
      due={!focus && ship?.dueOn ? dueChip(ship.dueOn, now()) : undefined}
      focusBar={focus && chrome ? { ...(chrome.ship?.due ? { due: chrome.ship.due } : {}), sub: chrome.ship ? t('focusCleared', { n: chrome.ship.n, m: chrome.ship.m }) : chrome.m === 1 ? t('focusPos1', { n: chrome.n }) : t('focusPos', { n: chrome.n, m: chrome.m }), time: chrome.minutes > 0 && !chrome.ship ? timeLeft(chrome.minutes) : '', keys: chrome.keys, exit: chrome.exit, commands: <FocusCommands chrome={chrome} /> } : undefined}
      refresh={list ? { onClick: () => void refresh(), onAll: () => void refresh(true), onSweep: driver ? () => void startSweep() : undefined, busy: refreshing, tip: t('refreshTip', { age: ageText(ageMs), time: at }), panel: refreshPanel, stale: ageMs > STALE_MS ? t('staleAge', { age: ageText(ageMs) }) : undefined, age: t('staleAge', { age: ageText(ageMs) }) } : undefined}
      pane={host.pane ? { on: pane.isOpen, toggle: pane.toggle } : undefined} tray={toolsInRail ? undefined : <NotifyTray place="top" blocked={hostUi.blocked} />}
      tools={toolsInRail ? undefined : { sweep: capacity && <CapacityGauge place="top" driver={capacity.driver} rows={all} monitoringOn={capacity.monitoringOn} onMonitoring={capacity.onMonitoring} onCloseMonitoring={capacity.onCloseMonitoring} onSettings={openSettings} onSweepSettings={capacity.onSweepSettings} onFocusPr={capacity.onFocusPr} />, onChat: host.chat ? toggleTori : undefined, onFeedback: host.createIssue ? () => setFeedback(true) : undefined, onSettings: openSettings ? (settingsOpen ? closeSettings : openSettings) : undefined, settingsOn: settingsOpen }} {...extra} />
  );
  // The nav shows while the first queue loads and when it fails, so the window never looks half built. @req FR:reactor/board-page/nav.loading
  // A pick in the nav leaves Settings or Monitoring and shows the list. @req FR:reactor/board-page/look.header.line
  // Choosing any other nav item leaves the Pinned view. @req FR:reactor/board-page/filter.pinned
  const navPatch = (p: Parameters<typeof patch>[0]) => { if ('repos' in p || 'milestones' in p || 'act' in p || 'hidePinned' in p) setLinked(null); setScope(undefined); if (settingsOpen) closeSettings(); if (monitoringOpen) closeMonitoring(); patch(p); };
  // Each counted link opens the view of exactly its items; Open storage lights the disk tile. @req FR:reactor/followups/list.notice.focus @req FR:reactor/followups/list.notice.list
  stepRef.current = (step) => {
    if (step === 'storage') { openMonitoring?.('system'); requestHighlight(DISK_TILE); return; }
    // Each opens the view of exactly its items, and remembers Settings or Monitoring to return to.
    openScope(step === 'focus-decisions' ? 'decisions' : 'suggested', step !== 'suggested-list');
  };
  const side = railOn ? <PanelBoundary><Rail pinnedView={{ on: !ps.hidePinned, count: pinnedCount(boardRows), onChange: (on) => navPatch({ hidePinned: !on }) }} tray={toolsInRail ? <NotifyTray place="rail" blocked={hostUi.blocked} /> : undefined} settingsOn={settingsOpen} navToggle={toolsInRail && list && list.rows.length > 0 ? railState : undefined} capacity={toolsInRail ? capacity : undefined} lens={{ on: needsMe, count: needsCount(boardRows, sel), onChange: (on) => navPatch({ act: on }) }} focus={{ on: !!focus, count: focusCount, onStart: () => startFocus(), onToggle: () => (focus ? leaveFocus() : startFocus()) }} rows={boardRows} sel={sel} pins={ps.pins ?? []} onPins={(pins, milestones) => navPatch({ pins, ...(milestones ? { milestones } : {}) })} collections={list?.collections} firstRepos={list?.firstRepos} icons={icons} wide={rail.wide} over={rail.over}
    onRepos={(repos) => navPatch({ repos })} onMilestones={(milestones) => navPatch({ milestones })} onSettings={toolsInRail && openSettings ? (settingsOpen ? closeSettings : openSettings) : undefined} onChat={toolsInRail && host.chat ? toggleTori : undefined} chatOn={toriOpen} unread={unread.count > 0 ? { count: unread.count, needsYou: unread.needsYou } : undefined} onFeedback={toolsInRail && host.createIssue ? () => setFeedback(true) : undefined} onOpenRepo={(repo) => open(PULLS(repo))} /></PanelBoundary> : undefined;

  if (state.phase === 'error') return frame(<><ErrorNote message={state.message} onRetry={() => void load()} onSettings={openSettings} /><OwnNote status={status} onSettings={openSettings} /></>, bar(), side);
  if (state.phase === 'loading' || !psReady) return frame(<LoadingNote status={status} onSettings={openSettings} />, bar(), side);

  const first = !!status.ownOnly && !(state.list.repos ?? []).length;


  /** One group section; `sub` draws it under its parent. @req FR:reactor/board-page/open.groups.layered */
  let rowBudget = rowLimit;
  const rowsOf = (gid: GroupId | undefined, all: QueueRow[]) => <>{(() => { const own = all.filter((r) => !isFollowupRow(r) && !isSuggestionRow(r)); const take = own.slice(0, Math.max(0, rowBudget)); rowBudget -= take.length; return take; })().map((r) => {
          const key = rowKey(r);
          const v = ps.viewed?.[key];
          const upd = r.detail?.updatedAt;
          return (
            <BoardRow key={key} row={acked.has(key) && r.detail?.ack ? { ...r, detail: { ...r.detail, ack: undefined } } : r} group={gid ?? groupOfRow(r)} {...(ranked && r.detail?.rankWhy ? { why: r.detail.rankWhy } : {})} onAck={host.dismissAck ? () => { setAcked((s) => new Set(s).add(key)); void host.dismissAck!(r.repo, r.number).catch(() => setAcked((s) => { const n = new Set(s); n.delete(key); return n; })); } : undefined} now={now()} open={open} active={pane.active === key} tabbable={key === tabKey} expanded={!!ps.details?.[key]}
              viewed={v ? (upd && Date.parse(upd) > Date.parse(v) ? 'updated' : 'viewed') : undefined}
              onToggle={() => navPatch({ details: { ...ps.details, [key]: !ps.details?.[key] } })}
              saved={savedFor(key, r)}
              select={host.setAction ? selectOf(r, key) : undefined}
              comment={host.setComment ? { draft: drafts[key], saved: saved.comments[key]?.text, focus: commentFocus === key, onDraft: (text) => setDraft(key, text, true), onSave: (text) => setComment(key, text.trim() || null, r), onClear: () => setComment(key, null), onCancel: () => setDraft(key, undefined) } : undefined} />
          );
        })}{all.filter(isFollowupRow).map((r) => <FollowupRowItem key={r.followup.id} row={r} open={open} />)}{all.filter(isSuggestionRow).map((r) => <SuggestionRowItem key={r.suggestion.id} row={r} open={open} listed={marked.some((m) => m.repo.toLowerCase() === r.repo.toLowerCase() && m.number === r.suggestion.number)} onDismiss={suggestions.dismiss} />)}</>;
  // Queued for AI holds real subgroups, each collapsible like the others. @req FR:reactor/board-page/open.groups.pending.subs
  /** The Focus icon of a group header: the count of cards it walks, for the tooltip. @req FR:reactor/focus/enter.group.tip */
  // @req FR:reactor/focus/enter.group.other
  // @req FR:reactor/focus/enter.group.hover
  // @req FR:reactor/focus/enter.group.count
  // @req FR:reactor/focus/enter.group.click
  // @req FR:reactor/focus/enter.group.text
  const focusN = (rows: QueueRow[], f: NonNullable<typeof focus>) => served(rows, f).length;
  const queuedGroup = (g: { id: GroupId; rows: QueueRow[] }, title?: string, sub?: boolean) => QUEUED_SUBS.filter((s) => g.rows.some((r) => (r.detail?.queued?.sub ?? 'update') === s)).length < 2 ? (
    // One kind alone shows flat, with no sub-group header. @req FR:reactor/board-page/open.groups.sub.rule
    <GroupSection key={g.id} id={g.id} sub={sub} title={title} count={countOf(g.rows)} isOpen={isOpen(ps.open ?? {}, g.id, layout)}
      onToggle={() => navPatch({ open: { ...ps.open, [g.id]: !isOpen(ps.open ?? {}, g.id, layout) } })}>
      {rowsOf(g.id, g.rows)}
    </GroupSection>
  ) : (
    <GroupSection key={g.id} id={g.id} parent={!sub} sub={sub} title={title} count={countOf(g.rows)} isOpen={isOpen(ps.open ?? {}, g.id, layout)}
      onToggle={() => navPatch({ open: { ...ps.open, [g.id]: !isOpen(ps.open ?? {}, g.id, layout) } })}>
      {QUEUED_SUBS.map((s) => {
        const rows = g.rows.filter((r) => (r.detail?.queued?.sub ?? 'update') === s);
        if (rows.length === 0) return null;
        const id = `pending:${s}` as GroupId;
        const open = ps.open?.[id] ?? true;
        return <GroupSection key={id} id={id} sub noInfo={s === 'wip'} desc={s === 'wip' ? undefined : S[`qdesc_${s}` as 'qdesc_review']} title={S[`qsub_${s}` as 'qsub_review']} count={countOf(rows)} note={s === 'wip' ? staleNote({ id: 'my-wip', rows }) : undefined} quiet isOpen={open} onToggle={() => navPatch({ open: { ...ps.open, [id]: !open } })}>{rowsOf('pending', rows)}</GroupSection>;
      })}
    </GroupSection>
  );
  // The header counts the PRs in its list, like every other group: the work totals of the host count work items, not PRs. @req FR:reactor/board-page/open.groups.pending.counts
  const staleNote = (g: { id: GroupId; rows: QueueRow[] }) => { if (!isWipGroup(g.id)) return undefined; const n = g.rows.filter((r) => isWipStale(r.detail?.wipAt, now())).length; return n ? t('groupStale', { n }) : undefined; };
  // Needs decision splits by kind when two or more kinds have rows, else it stays flat. @req FR:reactor/board-page/open.groups.decision.subs
  const decisionGroup = (g: { id: GroupId; rows: QueueRow[] }, title: string | undefined, sub: boolean | undefined, subs: { id: string; rows: QueueRow[] }[]) => (
    <GroupSection key={g.id} id={g.id} parent={!sub} sub={sub} title={title} count={countOf(g.rows)} isOpen={isOpen(ps.open ?? {}, g.id, layout)}
      onFocus={() => startFocus({ group: g.id })} focusN={focusN(g.rows, { group: g.id })}
      onToggle={() => navPatch({ open: { ...ps.open, [g.id]: !isOpen(ps.open ?? {}, g.id, layout) } })}>
      {subs.map((s) => {
        const id = `decision-${s.id}` as GroupId;
        const on = ps.open?.[id] ?? true;
        return <GroupSection key={id} id={id} sub desc={S[`dsubd_${s.id}` as 'dsubd_questions']} title={S[`dsub_${s.id}` as 'dsub_questions']} count={countOf(s.rows)} isOpen={on} onToggle={() => navPatch({ open: { ...ps.open, [id]: !on } })}>{rowsOf(g.id, s.rows)}</GroupSection>;
      })}
    </GroupSection>
  );
  const group = (g: { id: GroupId; rows: QueueRow[] }, title?: string, sub?: boolean) => g.id === 'pending' ? queuedGroup(g, title, sub) : g.id === 'decision' && subgroups(g.rows, DECISION_SUBS, decisionKind) ? decisionGroup(g, title, sub, subgroups(g.rows, DECISION_SUBS, decisionKind)!) : (
    <GroupSection key={g.id} id={g.id} onFocus={isNeedsMe(g.id) ? () => startFocus({ group: g.id }) : undefined} focusN={focusN(g.rows, { group: g.id })} title={g.id === 'snoozed' ? snoozedTitle(g.rows.map((r) => r.detail?.snoozedUntil)) : title} sub={sub} count={countOf(g.rows)} note={staleNote(g)} isOpen={isOpen(ps.open ?? {}, g.id, layout)}
      onToggle={() => navPatch({ open: { ...ps.open, [g.id]: !isOpen(ps.open ?? {}, g.id, layout) } })}>
      {rowsOf(g.id, g.rows)}
    </GroupSection>
  );

  return frame(
    <>
      {feedback && host.createIssue && <FeedbackDialog host={host} prefill={prefill} onClose={() => { setFeedback(false); setPrefill(undefined); }} />}
      {state.list.limitedUntil && <LimitBanner until={state.list.limitedUntil} />}
      {cachedRows && <p className="rx-readline" role="status" data-testid="read-line">{S.readLast}{status.step?.step === 'detail' && status.step.n !== undefined ? ` · ${stepText(status.step)}` : ''}</p>}
      <QuitPin driver={driver} host={host} />
      <Banners banners={banners} open={open} />
      {pre && <PreFocus key={preBoxList.map((b) => `${b.id}:${b.rows.length}`).join('|')} boxes={preBoxList} cards={cardsOf} onClose={() => setPre(false)} onStart={(rows) => { setPre(false); startFocus({ keys: rows.map(keyOf), all: true }); }} />}
      {scope && <div className="rx-scope"><Button size="small" appearance="secondary" shape="circular" data-testid="scope-chip" title={S.scopeBack} onClick={closeScope} icon={<Dismiss16Regular aria-hidden />} iconPosition="after">{scope === 'decisions' ? (scoped.length === 1 ? S.scopeDecision1 : t('scopeDecisions', { n: scoped.length })) : (scoped.length === 1 ? S.scopeTask1 : t('scopeTasks', { n: scoped.length }))}</Button></div>}
      {focus ? <PanelBoundary><FocusView key={JSON.stringify(focus)} {...(host.tldr ? { tldr: (k: string) => host.tldr!(k) } : {})} onFix={runFix} onAgent={askLoop} {...(ship && !scope ? { ship } : {})} {...(host.chat ? { renderAgent: (row: QueueRow) => <AgentTalk host={host.chat} repo={row.repo} prNumber={row.number} onOpen={() => requestChat(row)} /> } : {})} rows={focusRows(focus)} now={now()} {...(focus.keys ? { scope: t('focusKeys', { n: focus.keys.length }) } : focus.all ? { scope: S.focusAllScope } : focus.group ? { scope: groupTitle(focus.group) } : focus.parent ? { scope: groupTitle(focus.parent as ParentId) } : {})} {...(Object.keys(focus).length ? { scopeOf: focus } : {})} {...(!scope && resumeFocus(ps.focus, focus, now()) ? { saved: resumeFocus(ps.focus, focus, now()) } : {})} {...(scope ? { mode: 'all' as const } : { mode: ps.focus?.mode, boxMinutes: ps.focus?.boxMinutes, onSave: (k: FocusSaved) => patch({ focus: k }) })} item={itemOf} open={open} act={(row, kind) => (isFollowupRow(row) ? undefined : act(row, kind, undefined, true))} onShow={(r) => { if (!r?.url || !host.pane) return; if (!focusPane.current) { focusPane.current = true; pane.openUrl(r.url); } else if (pane.isOpen) host.open(r.url); }} agent={host.focus} holds={holds} onChrome={setChrome} onExit={leaveFocus} all={marked} {...(ageMs > STALE_MS ? { stale: t('staleAge', { age: ageText(ageMs) }) } : {})} onClearScope={() => { if (scope) closeScope(); else setFocus({ all: true }); }} {...(host.setComment ? { onReply: (r: QueueRow, answer: string) => host.setComment!(rowKey(r), answer).then(() => setSaved((s) => ({ ...s, comments: { ...s.comments, [rowKey(r)]: { text: answer, at: new Date(now()).toISOString() } } }))) } : {})} onRestate={host.setComment ? (r) => { setComment(rowKey(r), S.restateComment, r); void act(r, 'assist'); } : undefined} /></PanelBoundary>
      : scope ? <section className="rx-groups" data-testid="scope-list" aria-label={S.fuCount.replace('{{n}} ', '')}><ul className="rx-rows">{scoped.filter(isFollowupRow).map((r) => <FollowupRowItem key={r.followup.id} row={r} open={open} />)}</ul></section>
      : all.length === 0 ? <><EmptyNote first={first} onRefresh={() => void refresh()} onSettings={openSettings} />{!first && <OwnNote status={status} onSettings={openSettings} />}</> : (
        <>
          <div className="rx-groups" data-release={oneRelease ? true : undefined}>
            {linkedHidden && (
              <div className="rx-linked" data-testid="linked-pr" role="group" aria-label={S.linkedPr}>
                <p className="rx-linkedbar"><span>{S.linkedPr}</span><Button size="small" appearance="subtle" aria-label={S.linkedPrClose} title={S.linkedPrClose} icon={<Dismiss16Regular />} onClick={() => setLinked(null)} /></p>
                <ul className="rx-rows">{rowsOf(undefined, [linkedHidden])}</ul>
              </div>
            )}
            {(ranked ? rankedList.length === 0 : groups.length === 0) && <NoMatch suggestions={shown.length ? [] : suggestFilters(boardRows, sel, needsMe, picked.current.last)} onPick={(x) => navPatch({ repos: x.repos, milestones: x.milestones, act: x.needs })} {...(outside.length || hiddenHits.length ? { note: S.noneInView } : {})} sel={sel} needsMe={needsMe} onNeedsMe={(on) => navPatch({ act: on })} onRepos={(repos) => navPatch({ repos })} onMilestones={(milestones) => navPatch({ milestones })} onSearch={setSearch} onClear={clearAll} />}
            {ranked ? <ul className="rx-rows" data-testid="ranked-list">{rowsOf(undefined, rankedList)}</ul> : layout === 'flat' ? groups.map((g) => group(g, flatTitle(g.id))) : layers(groups).map((l) => (l.parent
              ? (
                <GroupSection key={l.id} id={l.id} parent needs={l.needs} count={l.count} onFocus={l.needs ? () => startFocus({ parent: l.id }) : undefined} focusN={focusN(l.groups.flatMap((k) => k.rows), { parent: l.id })} isOpen={isOpen(ps.open ?? {}, l.id, layout)} onToggle={() => navPatch({ open: { ...ps.open, [l.id]: !isOpen(ps.open ?? {}, l.id, layout) } })}>
                  {l.groups.map((g) => group(g, undefined, true))}
                </GroupSection>
              ) : group(l)))}
            {/* The view spent its row budget; these rows have their own. */}
            {(rowBudget = outside.length, <OutsideMatches count={countOf(outside)} hidden={hiddenHits} open={open}>{rowsOf(undefined, outside)}</OutsideMatches>)}
          </div>
        </>
      )}
      <QueueFooter list={state.list} />
      <CheatSheet open={helpOpen} platform={platform} settings={!!openSettings} onClose={() => { setHelpOpen(false); owe.current = tabKey ? { key: tabKey } : null; }} />
    </>,
    bar(), side,
  );
}
