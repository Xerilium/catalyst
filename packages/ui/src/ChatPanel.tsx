/**
 * The chat with an agent, as a tab of the pane or the panel of Tori. It matches the Code tab of Claude Desktop: a message at any time, streamed text with a live caret,
 * tool steps, permission prompts inline, slash commands, a model and an effort, plan mode, and files to attach. Each voice has its own lane.
 * @req FR:reactor/chat/parity
 * @req FR:reactor/chat/open.entry
 * @req FR:reactor/chat/tab.header
 * @req FR:reactor/chat/composer.box
 * @req FR:reactor/chat/read.look
 */
import { ConfirmPopover } from './confirmPopover';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { presenceShown } from './presence';
import { createPortal } from 'react-dom';
import { Flyout } from './flyout';
import { Folder16Regular, Flash16Regular, Tooltip, Link, Checkmark16Regular, Copy16Regular, PanelLeft24Regular, Add16Regular, ArrowDown12Regular, ArrowUp16Regular, Bot16Regular, Button, Chat16Regular, ChevronRight16Regular, Delete16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dismiss16Regular, Dismiss24Regular, ErrorCircle16Regular, LockClosed16Regular, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MoreHorizontal24Regular, Open24Regular, Stop16Filled } from './genesis';
import { roleLabel } from './agentsUi';
import { ToriContextBar, type ToriPr } from './toriContext';
import { commandsOf, localCommand, modelOf, slashMatches } from './slash';
import { MODELS, wordsOf } from './models';
import type { AgentInfo } from './agents';
import { ModelMenu, SessionSwitcher, type SwitchItem } from './chatBits';
import { ToriLive } from './toriLive';
import { AskCard } from './askCard';
import { DecisionSet } from './decisionSet';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { StatusIcon } from './statusIcon';
import { ChatFail, type ActivityEvent, type ChatHost, type ChatMessage, type ChatNext, type ChatSender, type ChatView, type ToriContext } from './chat';
import { loadChatDraft, saveChatDraft } from './chatDrafts';
import { foldReport } from './reportFold';
import { ActivityBody, visibleActivity } from './chatActivity';
import { fixRows, type NoteFix } from './noteFix';
import { JumpToLatest, ToolRow, groupLabel, runningLabel, refName, Avatar, cardName, commandOf, ICONS, kindOf, stepLabel, verbOf, CopyMessage } from './chatParts';
import { Markdown } from './markdown';
import { repoName } from './board';
import { prRef } from '@xerilium/catalyst-queue/prRef';
import type { Open } from './links';
import { S, t } from './strings';
import { errorText } from './errorText';
import { sameDay, dayLabelText, fullTimeText, timeText } from './format';
import './chat.css';

const readFile = (f: File): Promise<{ mediaType: string; data: string }> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok({ mediaType: f.type, data: String(r.result).replace(/^data:[^,]*,/, '') });
  r.onerror = () => no(new Error(S.chatAttachFail));
  r.readAsDataURL(f);
});
const IMAGE = /^image\/(png|jpeg|gif|webp)$/;
/** More lines than this fold to the first few. @req FR:reactor/chat/read.collapse */
/** A click on the composer focuses the box, except on a real control, which handles its own click. @req FR:reactor/chat/composer.focus */
const INTERACTIVE = 'button, a, input, select, textarea, label, summary, [role=button], [role=menu], [role=menuitem], [role=option], [role=listbox], [role=switch], [contenteditable]';
/** A gap this long, or a new day, starts a new run of one sender, with its avatar, name, and time. @req FR:reactor/chat/read.look.group */
export const RUN_GAP_MS = 5 * 60 * 1000;
const LONG = 25;
const SHOWN = 8;
const CARD = 2;
/** Three steps or more in a row fold into one row. @req FR:reactor/chat/read.steps */
const GROUP = 1;

/** What a chat is about: a PR, Reactor itself, or a chat that is open already. */
export type ChatTarget = { kind: 'pr'; repo: string; prNumber: number } | { kind: 'reactor'; context?: ToriContext } | { kind: 'agent'; id: string } | { kind: 'chat'; chatId: string; title: string };
export interface ChatPanelProps { /** The question of the PR that waits, as the row and Focus show it. @req FR:reactor/decisions/card.where */ question?: QuestionSet | undefined; /** The state of the PR in the context of Tori. @req FR:reactor/chat/tori.context.prompts */ aboutPr?: (c: ToriContext) => ToriPr; /** What the owner can do from an activity row. @req FR:reactor/chat/read.activity */ activity?: { retry: (e: ActivityEvent) => void; startAnyway: () => void; log?: () => void; /** A route of the host, through the client of the app. */ post?: (path: string) => Promise<unknown>; /** Resolves false when the owner declines what a Loop costs. */ askLoop?: () => Promise<boolean>; /** Rows of actions the owner just took, shown at once until the host row of the same action replaces them. */ pending?: ActivityEvent[]; /** Counts each action the owner takes, so the feed is read at once. */ version?: number; /** The row of this kind that a link of the bell points at; a new `n` opens it again. */ focus?: { kind: string; n: number } }; host: ChatHost; target: ChatTarget; title: string; open: Open; onClose: () => void; onMonitoring?: () => void; /** Tori only: whether she docks beside the list, and the switch. @req FR:reactor/chat/tori.dock */ dock?: { docked: boolean; flip: () => void }; /** Where the header goes, as the address bar of the pane does; without it the header shows above the feed. @req FR:reactor/chat/tab.pr.top */ /** The active and recent PR agent sessions, and the pick that opens one on its Chat tab. @req FR:reactor/chat/switch.list */ sessions?: { items: SwitchItem[]; onPick: (key: string) => void; /** The agents of the owner, listed with the PR sessions. @req FR:reactor/releases/engage.open */ agents?: AgentInfo[]; onAgent?: (id: string) => void }; headerHost?: HTMLElement | null; /** Text the composer starts with; the owner sends it. */ draft?: string; /** A PR agent chat: opens Tori with this PR as her context. @req FR:reactor/chat/tori.context.slash */ onTori?: (context: ToriContext) => void }

const FIXES = new WeakMap<ChatHost, Record<string, 'busy' | 'done'>>();
const fixesOf = (host: ChatHost): Record<string, 'busy' | 'done'> => { let x = FIXES.get(host); if (!x) FIXES.set(host, (x = {})); return x; };

type Msg = ChatMessage & { queued?: boolean };
type Row =
  | { id: string; kind: 'msg'; m: Msg; lane: 'me' | 'automation' | 'agent' }
  | { id: string; kind: 'step'; m: Msg; lane: 'agent' }
  | { id: string; kind: 'steps'; ms: Msg[]; lane: 'agent' }
  | { id: string; kind: 'act'; ev: ActivityEvent; lane: 'activity' }
  | { id: string; kind: 'sys'; text: string; icon: 'info' | 'error' | 'lock'; action?: { label: string; run: () => void }; lane: 'sys' };

const lineCount = (s: string) => s.split('\n').length;
/** The text of an automation card without its command tags. */
const promptOf = (s: string) => s.replace(/<command-[a-z]+>[\s\S]*?<\/command-[a-z]+>\s*/g, '').trim();
/** The first part of a long message: whole paragraphs, and never inside a code block. */
function headOf(s: string): string {
  const lines = s.split('\n');
  let cut = Math.min(SHOWN, lines.length);
  let found = false;
  for (let i = cut; i > 2; i -= 1) if (lines[i - 1]!.trim() === '' && (lines.slice(0, i).join('\n').match(/^```/gm)?.length ?? 0) % 2 === 0) { cut = i; found = true; break; }
  // No clean break above the line: go on to the next blank line outside a code block, so a table or a list is never cut.
  if (!found) for (let i = cut; i < lines.length; i += 1) if (lines[i - 1]!.trim() === '' && (lines.slice(0, i).join('\n').match(/^```/gm)?.length ?? 0) % 2 === 0) { cut = i; break; }
  return lines.slice(0, cut).join('\n');
}
const isAuto = (m: Msg) => m.role === 'owner' && !!m.from && m.from !== 'owner';
/** Whether a row folds. */
const foldable = (r: Row, old: boolean): boolean => r.kind === 'steps' ? true : r.kind === 'step' ? r.m.result !== undefined && r.m.result !== '' : r.kind === 'msg' ? (isAuto(r.m) ? lineCount(r.m.text) > CARD : r.m.role === 'agent' ? old && lineCount(r.m.text) > LONG && !r.m.streaming : false) : false;

/** The feed as rows: notes become system rows, and three steps or more in a row become one row. */
function rowsOf(msgs: Msg[]): Row[] {
  const rows: Row[] = [];
  let run: Msg[] = [];
  const said = new Set<string>();
  const flush = () => {
    if (run.length >= GROUP) rows.push({ id: `g:${run[0]!.id}`, kind: 'steps', ms: run, lane: 'agent' });
    else for (const m of run) rows.push({ id: m.id, kind: 'step', m, lane: 'agent' });
    run = [];
  };
  for (const m of msgs) {
    if (m.role === 'tool' && m.tool) { run.push(m); continue; }
    // A message with no text and no content is not drawn, and does not split a group of tool calls. @req FR:reactor/chat/read.empty.none
    if (m.role !== 'tool' && !m.text.trim() && !m.command && !m.streaming) continue;
    flush();
    if (m.role === 'owner' && !m.from) said.clear();
    // A blocked tool call is a calm message from Reactor, one for each turn. @req FR:reactor/chat/states.blocked
    if (m.role === 'tool' && /^(Blocked|Refused):/.test(m.text)) {
      const text = m.text.replace(/^Refused:/, 'Blocked:');
      if (!said.has(text)) { said.add(text); rows.push({ id: m.id, kind: 'msg', m: { ...m, role: 'owner', from: 'reactor', text, failed: false }, lane: 'automation' }); }
      continue;
    }
    // A skill the agent loads with a tool shows in its tool line, so its prompt is not a message of its own. @req FR:reactor/chat/who.automation
    if (isAuto(m) && !m.command && m.text.startsWith('Base directory for this skill:') && rows.at(-1)?.lane === 'agent') continue;
    if (m.role === 'tool') rows.push({ id: m.id, kind: 'sys', text: m.text, icon: m.failed ? 'error' : 'info', lane: 'sys' });
    else rows.push({ id: m.id, kind: 'msg', m, lane: m.role === 'agent' ? 'agent' : isAuto(m) ? 'automation' : 'me' });
  }
  flush();
  return rows;
}

/** Who an activity row speaks as: Tori for her own, Reactor for the rest. */
const senderOf = (e: ActivityEvent): 'tori' | 'reactor' => (e.actor === 'tori' ? 'tori' : 'reactor');
/** When a row was written, in ms. */
const rowAt = (r: Row | undefined): number | undefined => (r?.kind === 'msg' || r?.kind === 'step' ? r.m.at : r?.kind === 'steps' ? r.ms[0]?.at : r?.kind === 'act' ? Date.parse(r.ev.ts) : undefined);
/** The rows of the thread with the activity rows between them, by time; a row with no time keeps its place. */
function withActivity(rows: Row[], events: ActivityEvent[]): Row[] {
  if (!events.length) return rows;
  const acts: Row[] = events.map((ev) => ({ id: `act:${ev.id}`, kind: 'act', ev, lane: 'activity' }));
  acts.sort((a, b) => (rowAt(a) ?? 0) - (rowAt(b) ?? 0));
  const out: Row[] = [];
  let k = 0;
  for (const r of rows) {
    const at = rowAt(r);
    while (k < acts.length && at !== undefined && rowAt(acts[k]) !== undefined && rowAt(acts[k])! <= at) out.push(acts[k++]!);
    out.push(r);
  }
  return [...out, ...acts.slice(k)];
}

function SysRow({ text, icon, action, alert }: { text: string; icon: 'info' | 'error' | 'lock'; action?: { label: string; run: () => void } | undefined; alert?: boolean }) {
  return (
    <div className="rx-sysrow" data-icon={icon} role={alert ? 'alert' : undefined}>
      <span className="rx-sysico" aria-hidden>{icon === 'error' ? <ErrorCircle16Regular /> : icon === 'lock' ? <LockClosed16Regular /> : <Chat16Regular />}</span>
      {/* The button says it, so the words do not. @req FR:reactor/chat/read.retry.once */}
      <span>{action?.label === S.retryNow ? text.replace(/, then try again\.$/, '.').replace(/ Try again\.$/, '') : text}</span>
      {action && <Button size="small" appearance="transparent" onClick={action.run}>{action.label}</Button>}
    </div>
  );
}

/** How many rows one page of history draws. */
const HISTORY_PAGE = 80;
/** An older page is smaller than the first, so the frame that draws it stays short. */
// @req FR:reactor/chat/read.history.step
const HISTORY_STEP = 40;

/** How far from its bottom the feed may be before Jump to latest shows. */
const JUMP_AFTER = 96;

/** The most lines of the output that show in the row; the rest opens in the flyout. */
const OUT_LINES = 200;

/** The details of a step: a box that caps at 320 px with its own scroll, a Copy button, and the full output in the flyout of the error details when it is long. @req FR:reactor/chat/read.stick */
function StepOutput({ text, title }: { text: string; title: string }) {
  const [full, setFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const lines = text.split('\n');
  const big = lines.length > OUT_LINES;
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => undefined); };
  return (
    <div className="rx-stepbox">
      <Button size="small" appearance="subtle" className="rx-tbb rx-stepcopy" icon={copied ? <Checkmark16Regular /> : <Copy16Regular />} aria-label={S.stepCopy} title={S.stepCopy} onClick={copy} />
      <pre className="rx-stepout" tabIndex={0}>{big ? lines.slice(0, OUT_LINES).join('\n') : text}</pre>
      {big && <Link as="button" className="rx-stepfull" onClick={() => setFull(true)}>{S.stepFull}</Link>}
      {big && <Flyout open={full} onClose={() => setFull(false)} title={title} label={title} width="lg"><pre className="rx-stepout rx-stepall">{text}</pre></Flyout>}
    </div>
  );
}

function Step({ m, open, expanded, onToggle }: { m: Msg; open: boolean; expanded: boolean; onToggle: () => void }) {
  const k = kindOf(m);
  const running = m.result === undefined && !m.failed;
  return (
    <ToolRow icon={ICONS[k]} verb={verbOf(m)} target={m.tool?.target} failed={m.failed} running={running} expandable={!!m.result} expanded={expanded} onToggle={onToggle}>
      <StepOutput text={`${k === 'bash' && m.tool?.target ? `$ ${m.tool.target}\n` : ''}${m.result ?? ''}`} title={verbOf(m)} />
    </ToolRow>
  );
}

/** The window in which the same text is not sent twice, so a held key or a double click sends once. @req FR:reactor/chat/composer.dupe */
export const SEND_AGAIN_MS = 3000;

/** The rows of actions just taken on the PR of the thread. Each goes when the host row of that action shows. @req FR:reactor/chat/read.activity.live */
export const waitingRows = (pending: readonly ActivityEvent[], base: readonly ActivityEvent[], mine: string): ActivityEvent[] =>
  pending.filter((q) => (!mine || q.key.toLowerCase() === mine) && !base.some((e) => e.kind === q.kind && Date.parse(e.ts) >= Date.parse(q.ts) - 2000));

export function ChatPanel({ question, aboutPr, activity, host, target, title: first, open, onClose, onMonitoring, headerHost, draft, dock, sessions, onTori }: ChatPanelProps) {
  // A chat opens from a PR or Reactor; a session it started opens on top, and Back returns. @req FR:reactor/chat/kinds.spawn.link
  const [stack, setStack] = useState<{ target: ChatTarget; title: string }[]>([{ target, title: first }]);
  const here = stack[stack.length - 1]!;
  const title = here.title;
  const [view, setView] = useState<ChatView | null>(null);
  const [fail, setFail] = useState<{ text: string; next?: ChatNext } | null>(null);
  // Kept for each host, so a panel that opens again does not offer a fix twice. @req FR:reactor/chat/read.activity.fix
  const [fixStates, setFixStates] = useState<Record<string, 'busy' | 'done'>>(() => ({ ...fixesOf(host) }));
  const [text, setText] = useState(draft ?? '');
  // The text of the box is kept by chat, so it comes back after the pane closes. @req FR:reactor/chat/composer.draft
  const restored = useRef<string | undefined>(undefined);
  const chatKey = view?.chatId;
  useEffect(() => {
    if (!chatKey || restored.current === chatKey) return;
    restored.current = chatKey;
    if (!draft) { const kept = loadChatDraft(chatKey); if (kept) setText((x) => x || kept); }
  }, [chatKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (chatKey && restored.current === chatKey) saveChatDraft(chatKey, text); }, [chatKey, text]);
  const [files, setFiles] = useState<File[]>([]);
  const feed = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [cur, setCur] = useState<string | undefined>(undefined);
  const [atEnd, setAtEnd] = useState(true);
  const [scrolled, setScrolled] = useState(false);
  const [slash, setSlash] = useState(0);
  const [said, setSaid] = useState('');
  const [resetting, setResetting] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let on = true;
    let off: (() => void) | undefined;
    setView(null); setFail(null);
    // A new feed has no last position.
    seenTop.current = 0;
    const tg = here.target;
    const get = tg.kind === 'pr' ? host.open(tg.repo, tg.prNumber) : tg.kind === 'reactor' ? host.openReactor(tg.context) : tg.kind === 'agent' ? (host.agents ? host.agents.open(tg.id) : Promise.reject(new ChatFail(S.chatAgentNone))) : host.attach(tg.chatId);
    get.then((v) => {
      if (!on) return;
      setView(v);
      if (tg.kind === 'agent') void host.agents?.read(tg.id).catch(() => undefined);
      off = host.stream(v.chatId, (e) => {
        if (!on) return;
        if (e.type === 'view') setView(e.view);
        else if (e.type === 'activity') setLive(e.events);
        else setView((c) => {
          if (!c) return c;
          const has = c.messages.some((m) => m.id === e.id);
          return { ...c, messages: has ? c.messages.map((m) => (m.id === e.id ? { ...m, text: m.text + e.text } : m)) : [...c.messages, { id: e.id, role: 'agent', text: e.text, streaming: true }] };
        });
      });
    }).catch((e: unknown) => { if (on) setFail({ text: errorText(e, S.chatFail), ...(e instanceof ChatFail && e.next ? { next: e.next } : {}) }); });
    return () => { on = false; off?.(); };
    // The chat opens once for each place on the stack.
  }, [host, here, tries]);
  // Leaving the panel, or its tab, keeps the chat on the host: a working agent, its history, and the sent and queued messages stay for the next visit. @req FR:reactor/chat/parity.close

  const tori = view?.kind === 'reactor' || here.target.kind === 'reactor';
  const agent: ChatSender = tori ? 'reactor' : 'catalyst';
  // The agent of an agent chat is a session of its own; it keeps its role as its name. @req FR:reactor/releases/engage.direct
  const other = view?.kind === 'agent' ? view.agent : undefined;
  // The agent of a PR is named by its repo and number, as the chip of the toolbar names it. @req FR:reactor/chat/head.name
  const alias = repoName(view?.repo ?? (here.target.kind === 'pr' ? here.target.repo : '')) || undefined;
  // @req FR:reactor/chat/tori.agent
  const agentName = tori ? S.chatTori : other ? roleLabel(other.role, view!.title) : S.chatFromCatalyst;
  const num = view?.prNumber ?? (here.target.kind === 'pr' ? here.target.prNumber : undefined);

  const msgs = useMemo<Msg[]>(() => [...(view?.messages ?? []), ...(view?.queued ?? []).map((q, i) => ({ id: `q${i}`, role: 'owner' as const, from: 'owner' as const, text: q, queued: true }))], [view?.messages, view?.queued]);
  // Only the newest rows are drawn; older pages load when the owner scrolls to the top. @req FR:reactor/chat/read.history
  const [pages, setPages] = useState(1);
  // The activity rows join the thread by time. @req FR:reactor/chat/read.activity
  // The feed is read again every second while the chat is open, and at once when an action is taken. @req FR:reactor/chat/read.activity.live
  const [live, setLive] = useState<ActivityEvent[] | null>(null);
  const pr = view?.kind === 'pr' && view.prNumber !== undefined ? { repo: view.repo, n: view.prNumber } : undefined;
  useEffect(() => {
    if (!pr || !host.activity) return undefined;
    let alive = true;
    const read = () => { if (document.visibilityState === 'hidden') return; void host.activity!(pr.repo, pr.n).then((e) => { if (alive) setLive(e); }).catch(() => undefined); };
    read();
    const id = setInterval(read, 1000);
    return () => { alive = false; clearInterval(id); };
  }, [host, pr?.repo, pr?.n, activity?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const actFeed = useMemo(() => {
    const mine = pr ? `${pr.repo}#${pr.n}`.toLowerCase() : '';
    const base = (live ?? view?.activity ?? []).filter((e) => !mine || e.key.toLowerCase() === mine);
    return [...base, ...waitingRows(activity?.pending ?? [], base, mine)];
  }, [live, view?.activity, activity?.pending, pr?.repo, pr?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // A link of the bell opens the newest row of its action and scrolls to it. @req FR:reactor/chat/read.activity
  const focusId = useMemo(() => (activity?.focus ? [...actFeed].filter((e) => e.kind === activity.focus!.kind).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0]?.id : undefined), [activity?.focus, view?.activity]);
  useEffect(() => { if (!focusId) return; const el = [...document.querySelectorAll<HTMLElement>('.rx-chatmsg')].find((x) => x.dataset.id === `act:${focusId}`); el?.scrollIntoView?.({ block: 'center' }); }, [focusId, activity?.focus?.n, actFeed]);
  const allRows = useMemo(() => withActivity(rowsOf(msgs), visibleActivity(actFeed, new Set(msgs.map((m) => m.id)))), [msgs, actFeed]);
  const fixes = useMemo(() => fixRows(visibleActivity(actFeed, new Set(msgs.map((m) => m.id)))), [msgs, actFeed]);
  const rows = useMemo(() => allRows.slice(Math.max(0, allRows.length - (HISTORY_PAGE + (pages - 1) * HISTORY_STEP))), [allRows, pages]);
  const hiddenRows = allRows.length - rows.length;
  const last = rows.at(-1)?.id;
  const rove = rows.some((r) => r.id === cur) ? cur : last;
  const busy = view?.state === 'busy';
  const turn = view?.state === 'turn';
  const reset = async () => { if (!view) return; setResetting(false); try { await host.reset(view.chatId); setFail(null); } catch (e) { setFail({ text: errorText(e, S.chatResetFail) }); } };
  const signedOut = view?.error?.next === 'Sign in to Claude Code';
  const streaming = !!view?.messages.at(-1)?.streaming;
  const liveStep = turn ? stepLabel([...(view?.messages ?? [])].reverse().find((m) => m.tool)) : S.chatThinking;

  // The feed keeps its bottom in view while text arrives, within 48px of it. @req FR:reactor/chat/read.layout
  const stick = useRef(true);
  /** Where the feed was at its last scroll or pin. */
  const seenTop = useRef(0);
  /** True when the feed is above where it last was and off its bottom; a feed that shrinks stays at its bottom. */
  const movedUp = (el: HTMLElement) => el.scrollTop < seenTop.current && el.scrollHeight - el.scrollTop - el.clientHeight >= 1;
  const lastDown = useRef<Element | null>(null);
  // Any expand or collapse, a text selection, or the focus in a row freezes the follow until the owner scrolls back to the bottom or jumps. @req FR:reactor/chat/read.stick
  const frozen = useRef(false);
  const [froze, setFroze] = useState(false);
  const userMove = useRef(false);
  const keep = useRef<{ el: HTMLElement; top: number } | null>(null);
  const setFreeze = (on: boolean) => { frozen.current = on; setFroze(on); if (on) stick.current = false; };
  // A message of the owner always lands at the bottom, and so does any message while the feed is at its bottom. @req FR:reactor/chat/read.jump
  const lastOwner = msgs.at(-1)?.role === 'owner' ? msgs.length : 0;
  /** A chat that opens takes the focus in its box, so the keyboard can type at once. @req FR:reactor/chat/composer.open */
  useEffect(() => { const a = document.activeElement; if (!a || a === document.body || a.tagName === 'BUTTON') box.current?.focus({ preventScroll: true }); }, [view?.chatId]);
  useEffect(() => { if (lastOwner) { setFreeze(false); stick.current = true; } }, [lastOwner]);
  useEffect(() => {
    const el = feed.current;
    if (el && stick.current && !movedUp(el)) { el.scrollTop = el.scrollHeight; seenTop.current = el.scrollTop; }
    if (el) setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight <= JUMP_AFTER);
  }, [rows.length, msgs.at(-1)?.text.length, turn]);
  // The feed follows its bottom whenever its content changes size: a reply that streams, a table or code that renders, a row that folds, a row that comes or goes, an image, the composer. @req FR:reactor/chat/read.pin
  const ready = !!view && !signedOut;
  useEffect(() => {
    const el = feed.current;
    if (!el) return undefined;
    // The jump control follows the geometry of the feed, so it never shows at the bottom, whatever moved the content.
    const pin = () => {
      // The scroll event of the owner can come after this change, so a move up shows here first.
      if (stick.current && movedUp(el)) stick.current = false;
      if (stick.current) { el.scrollTop = el.scrollHeight; seenTop.current = el.scrollTop; }
      setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight <= JUMP_AFTER);
    };
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(pin) : undefined;
    const watch = () => { ro?.observe(el); for (const k of Array.from(el.children)) ro?.observe(k); };
    watch();
    const mo = new MutationObserver(() => { watch(); pin(); });
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { ro?.disconnect(); mo.disconnect(); };
  }, [ready]);
  // A message folds only when it is history: it sits above what the viewport shows when the feed is pinned to its bottom. Once history, it stays history. @req FR:reactor/chat/read.collapse.recent
  const hist = useRef(new Set<string>());
  const [, bump] = useState(0);
  useLayoutEffect(() => {
    const el = feed.current;
    if (!el || !el.clientHeight) return;
    const kids = Array.from(el.querySelectorAll<HTMLElement>(':scope > article'));
    let h = 0;
    let first = -1;
    for (let i = kids.length - 1; i >= 0; i -= 1) { h += kids[i]!.offsetHeight + 4; if (h > el.clientHeight) { first = i; break; } }
    let grew = false;
    for (let i = 0; i < first; i += 1) { const id = kids[i]!.dataset.id; if (id && !hist.current.has(id)) { hist.current.add(id); grew = true; } }
    if (grew) bump((n) => n + 1);
  }, [rows.length, msgs.at(-1)?.text.length, ready]);
  // The first row that came while the owner read above: a New divider marks it until the feed is at its bottom again. @req FR:reactor/chat/read.new
  const seenCount = useRef(0);
  const [firstNew, setFirstNew] = useState<string | null>(null);
  useEffect(() => {
    if (stick.current) { seenCount.current = rows.length; setFirstNew(null); return; }
    // A streamed row changes its id when it ends, so the count of rows seen marks the line, not an id.
    setFirstNew((cur) => cur ?? rows[seenCount.current]?.id ?? null);
  }, [rows]);
  const newN = !stick.current ? Math.max(0, rows.length - seenCount.current) : 0;
  const lastTop = useRef(Infinity);
  // An older page is added above the viewport, so the scroll position moves by the height it adds and the message the owner reads stays put. @req FR:reactor/chat/read.history.anchor
  const anchor = useRef<{ h: number; top: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const el = feed.current;
    const a = anchor.current;
    if (!el || !a) return;
    anchor.current = undefined;
    el.scrollTop = a.top + (el.scrollHeight - a.h);
    lastTop.current = el.scrollTop;
  }, [pages]);
  const onScroll = () => {
    const el = feed.current;
    if (!el) return;
    const end = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (end && userMove.current && frozen.current && !movedUp(el)) setFreeze(false);
    // Any move up stops the follow, also one that stays within 48px of the bottom. @req FR:reactor/chat/read.stick
    const up = movedUp(el);
    stick.current = end && !frozen.current && !up;
    if (stick.current) { seenCount.current = rows.length; setFirstNew(null); }
    setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight <= JUMP_AFTER);
    setScrolled(el.scrollTop > 4);
    if (el.scrollTop < 120 && el.scrollTop < lastTop.current && hiddenRows > 0) { anchor.current = { h: el.scrollHeight, top: el.scrollTop }; setPages((p) => p + 1); }
    lastTop.current = el.scrollTop;
    seenTop.current = el.scrollTop;
  };
  const jump = () => { const el = feed.current; if (el) { if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); else el.scrollTop = el.scrollHeight; } stick.current = true; setFreeze(false); setAtEnd(true); };

  // One polite status region says that the agent thinks, and what the finished message says; the feed is not a live region. @req FR:reactor/chat/think.status
  const wasTurn = useRef(false);
  useEffect(() => {
    if (turn && !wasTurn.current) setSaid(t('chatAnnounceThinking', { name: agentName }));
    if (!turn && wasTurn.current) { const l = [...(view?.messages ?? [])].reverse().find((m) => m.role === 'agent'); if (l) setSaid(t('chatAnnounceReplied', { name: agentName, text: l.text.slice(0, 120) })); }
    wasTurn.current = !!turn;
  }, [turn, view?.messages, agentName]);
  const askId = view?.ask?.id;
  useEffect(() => { if (askId) setSaid(t('chatAnnounceAsk', { name: agentName })); }, [askId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Controls inside a message are not tab stops: the feed is one stop, and Right Arrow or Enter enters a message. @req FR:reactor/chat/tab.keys
  useLayoutEffect(() => {
    for (const el of feed.current?.querySelectorAll<HTMLElement>('article a, article button, article summary, article input, article pre, article [role=region]') ?? []) el.tabIndex = -1;
  });
  const articles = () => [...(feed.current?.querySelectorAll<HTMLElement>(':scope > article') ?? [])];
  const focusArticle = (el?: HTMLElement) => { el?.focus(); el?.scrollIntoView?.({ block: 'nearest' }); };
  // An expand keeps the top of its row where it was: the feed moves by what the row moved. @req FR:reactor/chat/read.stick
  const flip = (id: string) => {
    const f = feed.current;
    const at = document.activeElement;
    const art = (at && f?.contains(at) ? at : lastDown.current)?.closest?.('article') as HTMLElement | null | undefined;
    if (f && art) keep.current = { el: art, top: art.getBoundingClientRect().top - f.getBoundingClientRect().top };
    seenCount.current = rows.length;
    setFreeze(true);
    setFolded((x) => ({ ...x, [id]: !x[id] }));
  };
  useLayoutEffect(() => {
    const k = keep.current; const f = feed.current;
    if (!k || !f) return;
    keep.current = null;
    const now = k.el.getBoundingClientRect().top - f.getBoundingClientRect().top;
    if (now !== k.top) f.scrollTop += now - k.top;
  }, [folded]);
  /** @req FR:reactor/chat/tab.keys.move @req FR:reactor/chat/tab.keys.enter */
  /** A queued message can be taken back, @req FR:reactor/chat/queue.cancel */
  const canCancel = !!host.cancel;
  const cancelQueued = async (i: number) => {
    const q = view?.queued[i];
    if (q === undefined || !view) return;
    try { await host.cancel?.(view.chatId, i, q); if (!text.trim()) setText(q); } catch { /* the queue moved on: the message went already */ }
  };
  /** The plain reason the host gave when Send now failed, shown on that queued row. */
  const [queueErr, setQueueErr] = useState<Record<number, string>>({});
  const sendNowQueued = async (i: number) => {
    const q = view?.queued[i];
    if (q === undefined || !view) return;
    setQueueErr((e) => { const { [i]: _drop, ...rest } = e; return rest; });
    try { await host.sendNow?.(view.chatId, i, q); } catch (e) { setQueueErr((x) => ({ ...x, [i]: errorText(e, S.chatFail) })); }
  };
  const onFeedKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const art = (e.target as HTMLElement).closest('article') as HTMLElement | null;
    if (!art) return;
    const all = articles();
    const at = all.indexOf(art);
    const onArt = e.target === art;
    if (e.key === 'Escape') { e.preventDefault(); if (onArt) box.current?.focus(); else art.focus(); return; }
    if (!onArt) return;
    const go = (n: number) => { e.preventDefault(); focusArticle(all[Math.max(0, Math.min(all.length - 1, n))]); };
    const r = rows.find((x) => x.id === art.dataset.id);
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'PageDown') go(at + 5);
    else if (e.key === 'PageUp') go(at - 5);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if ((e.key === 'Enter' || e.key === ' ') && r && foldable(r, hist.current.has(r.id))) { e.preventDefault(); flip(r.id); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') {
      const inner = art.querySelector<HTMLElement>('a, button:not(:disabled), [role=region]');
      if (inner) { e.preventDefault(); inner.focus(); }
    }
  };

  // The commands: the ones the chat runs itself, and the ones the agent reports. Esc closes the list until the owner types again. @req FR:reactor/chat/composer.slash.list
  const allCmds = useMemo(() => commandsOf(view?.commands ?? [], view?.kind === 'agent', view?.kind === 'pr' && !!onTori), [view?.commands, view?.kind, onTori]);
  const [slashOff, setSlashOff] = useState(false);
  const hints = useMemo(() => (slashOff ? [] : slashMatches(text, allCmds)), [text, allCmds, slashOff]);
  useEffect(() => { setSlash(0); }, [hints.length]);
  useEffect(() => { setSlashOff(false); }, [text]);
  const [says, setSays] = useState<string | null>(null);
  /** Runs a command of the chat itself, and says what it did. @req FR:reactor/chat/composer.slash.local */
  const runLocal = (c: { name: string; arg: string }) => {
    const mode = view?.plan ? 'plan' : S.chatSlashModeDefault;
    if (c.name === 'clear') setResetting(true);
    else if (c.name === 'model') {
      const m = modelOf(c.arg);
      if (m) { setting({ model: m }); setSays(t('chatSlashSet', { what: wordsOf(MODELS, m) })); } else setSays(t('chatSlashBadModel', { models: MODELS.map(([v]) => v).join(', ') }));
    } else if (c.name === 'mode') {
      if (c.arg === 'plan' || c.arg === 'auto') { setting({ plan: c.arg === 'plan' }); setSays(t('chatSlashSet', { what: c.arg })); } else setSays(S.chatSlashBadMode);
    } else if (c.name === 'tori') {
      if (view?.prNumber) onTori?.({ repo: view.repo, number: view.prNumber, chatId: view.chatId });
    } else if (c.name === 'status') setSays(t('chatSlashStatusLine', { presence: presenceLabel, model: view?.model ?? view?.defaultModel ?? S.chatSlashModeDefault, mode: view?.agent?.mode ?? mode }));
    else setSays(allCmds.map((x) => `/${x.name}${x.desc ? ` - ${x.desc}` : ''}`).join('\n'));
    setText('');
  };

  const sent = useRef<{ text: string; at: number } | undefined>(undefined);
  /** An ignored send is dropped with no note or banner. @req FR:reactor/chat/composer.dupe */
  const ignore = () => undefined;
  const send = async (now = false) => {
    // Send now interrupts only the step that runs; no send stops a run. @req FR:reactor/chat/queue.now @req FR:reactor/chat/own.busy.send
    const busy = view?.state === 'busy';
    const stepOnly = now && !!host.sendNow && (!!turn || busy);
    // A host that cannot stop one step stops the turn of the chat; a run is never stopped by a send.
    const interruptRun = now && !host.sendNow && !busy;
    const place = view?.queued.length ?? 0;
    if (!view || (!text.trim() && !files.length)) return;
    const local = localCommand(text, allCmds);
    if (local) { runLocal(local); return; }
    // The same text twice in a row, or a message that is queued already, is not sent again; the box keeps its text. @req FR:reactor/chat/composer.dupe
    if ((text === sent.current?.text && Date.now() - sent.current.at < SEND_AGAIN_MS) || view.queued.at(-1) === text) { ignore(); return; }
    sent.current = { text, at: Date.now() };
    setSays(null);
    // The box clears at once, so a slow host never leaves the text there to be sent again; a failure puts it back. @req FR:reactor/chat/composer.dupe.clear
    const [body, held] = [text, files];
    setText(''); setFiles([]); setFail(null); jump();
    try {
      const attachments = await Promise.all(held.filter((f) => IMAGE.test(f.type)).map(readFile));
      await host.send(view.chatId, { text: body, ...(attachments.length ? { attachments } : {}), ...(interruptRun ? { interruptRun: true } : {}), ...(now && busy ? { now: true } : {}) });
      if (stepOnly) await host.sendNow!(view.chatId, place, body).catch((e: unknown) => { setQueueErr((x) => ({ ...x, [place]: errorText(e, S.chatFail) })); });
    } catch (e) { sent.current = undefined; setText((x) => x || body); setFiles((x) => (x.length ? x : held)); setFail({ text: errorText(e, S.chatFail), ...(e instanceof ChatFail && e.next ? { next: e.next } : {}) }); }
  };
  /** The fix of a note: a prompt goes to the agent of this chat; a host action goes to the host. The button stays off while it runs and after it worked. @req FR:reactor/chat/read.activity.fix */
  const applyFix = async (id: string, f: NoteFix) => {
    const kept = fixesOf(host);
    if (kept[id]) return;
    const mark = (state?: 'busy' | 'done') => { if (state) kept[id] = state; else delete kept[id]; setFixStates({ ...kept }); };
    mark('busy');
    try {
      // @req FR:reactor/actions/loop.cost
      if (f.loop && activity?.askLoop && !(await activity.askLoop())) { mark(); return; }
      if (f.post) await activity!.post!(f.post); else await host.send(view!.chatId, { text: f.prompt! });
      mark('done');
    } catch (e) { mark(); setFail({ text: errorText(e, S.fixFail) }); }
  };
  const next = (n: ChatNext) => {
    if (n === 'Sign in to Claude Code') void host.signIn?.().catch(() => undefined);
    else if (n === 'Open monitoring') onMonitoring?.();
    else if (n === 'Try again' && view?.error) { setFail(null); void host.send(view.chatId, { text: [...view.messages].reverse().find((m) => m.role === 'owner')?.text ?? '' }).catch(() => undefined); }
    else setFail(null);
  };
  const shown = fail ?? (signedOut ? undefined : view?.error);
  const can = !!view && !signedOut && (!!text.trim() || files.length > 0);
  const stop = !!turn && !text.trim() && files.length === 0;
  const addFiles = (list: FileList | null) => {
    const picked = [...(list ?? [])];
    // The host takes images; any other file or folder joins the message as a mention of its name.
    setFiles((x) => [...x, ...picked.filter((f) => IMAGE.test(f.type))]);
    const names = picked.filter((f) => !IMAGE.test(f.type)).map((f) => `@${f.webkitRelativePath ? f.webkitRelativePath.split('/')[0] + '/' : f.name}`);
    if (names.length) setText((x) => `${x}${x && !x.endsWith(' ') ? ' ' : ''}${[...new Set(names)].join(' ')} `);
  };
  const setting = (p: { model?: string; effort?: string; plan?: boolean }) => view && void host.settings(view.chatId, p).then((v) => setView((c) => (c ? { ...c, ...v, messages: c.messages } : v))).catch(() => undefined);

  const heading = here.target.kind === 'reactor' ? S.chatTori : t('chatTitle', { ref: refName(title) });
  const empty = !!view && rows.length === 0 && !signedOut;
  const offline = view?.presence === 'offline' && !turn;
  const shownPresence = view ? presenceShown(view.presence, !!view.ask) : 'available';
  const presenceLabel = view ? (view.ask ? S.chatPresWaiting : view.presence === 'working' ? t('chatPresWorkingStep', { step: liveStep }) : view.presence === 'available' ? S.chatPresAvailable : S.chatPresOfflineNo) : '';
  const chips = tori ? [S.chatChipStuck, S.chatChipNeedMe, S.chatChipProblems] : other ? [S.chatChipAgentDoing, S.chatChipAgentBlocked] : [S.chatChipCi, S.chatChipReview, S.chatChipLeft];
  const placeholder = offline ? t('chatPhOffline', { name: agentName }) : busy ? S.chatPhBusy : t('chatPhDefault', { name: agentName });

  const stamp = rowAt;
  /** The name a row is shown under; a system row has none. */
  const who = (r: Row): string | undefined => (r.lane === 'sys' ? undefined : r.lane === 'me' ? 'me' : r.lane === 'agent' ? agentName : r.lane === 'activity' ? (senderOf(r.ev) === 'tori' ? S.chatTori : cardName('reactor')) : cardName(r.m.from!));
  // Only the first row of a run shows the avatar, name, and time, whatever kind of row the same sender posts next. @req FR:reactor/chat/read.who
  // @req FR:reactor/chat/read.look.group
  const groupHead = (i: number): boolean => {
    let j = i - 1;
    // A system row (a tool error, a notice line) does not split a run of one sender.
    while (j >= 0 && rows[j]!.lane === 'sys') j -= 1;
    if (j < 0 || who(rows[i]!) !== who(rows[j]!)) return true;
    const [at, before] = [stamp(rows[i]), stamp(rows[j])];
    return !!at && !!before && (at - before > RUN_GAP_MS || !sameDay(at, before));
  };
  // A centered line names the day above the first post of each day. @req FR:reactor/chat/read.day
  const dayLine = (i: number): string | null => {
    const at = stamp(rows[i]);
    if (!at) return null;
    const prev = rows.slice(0, i).map(stamp).filter(Boolean).at(-1);
    if (prev && sameDay(prev, at)) return null;
    const now = Date.now();
    if (sameDay(at, now)) return S.chatToday;
    if (sameDay(at, now - 86400000)) return S.chatYesterday;
    return dayLabelText(at);
  };
  const clock = (at: number | undefined) => at ? <time className="rx-posttime" dateTime={new Date(at).toISOString()} title={fullTimeText(at)}>{timeText(at)}</time> : null;
  const body = (r: Row, i: number) => {
    const open_ = !!folded[r.id];
    if (r.kind === 'act') return <ActivityBody ev={r.ev} fix={fixes.get(r.ev.id)} fixState={fixStates[r.ev.id]} fixOff={fixes.get(r.ev.id)?.post ? !activity?.post : !view} onFix={(f) => void applyFix(r.ev.id, f)} retry={activity?.retry} startAnyway={activity?.startAnyway} log={activity?.log} expand={focusId === r.ev.id} />;
    if (r.kind === 'sys') return <SysRow text={r.text} icon={r.icon} action={r.action} />;
    if (r.kind === 'step') return <Step m={r.m} open expanded={open_} onToggle={() => flip(r.id)} />;
    if (r.kind === 'steps') {
      // The group is collapsed always; while it runs it shows one Running line with the name of the latest tool. @req FR:reactor/chat/read.steps.group
      const live = turn && r.id === rows.at(-1)?.id && r.ms.some((x) => x.result === undefined && !x.failed);
      const exp = open_;
      return (
        <>
          <button type="button" className="rx-step rx-stepgroup" aria-expanded={exp} data-running={live || undefined} onClick={() => flip(r.id)}>
            <span className="rx-stepverb">{live ? runningLabel(r.ms) : groupLabel(r.ms)}</span>
            <ChevronRight16Regular className="rx-stepchev" aria-hidden />
            {live && <span className="rx-steprun" aria-hidden />}
          </button>
          {exp && <div className="rx-steplist rx-stepcard">{r.ms.map((m) => <div key={m.id}><Step m={m} open expanded={!!folded[m.id]} onToggle={() => flip(m.id)} /></div>)}</div>}
        </>
      );
    }
    const m = r.m;
    if (r.lane === 'automation') {
      // A command that Reactor sent is one compact line with its arguments; the skill prompt it expanded to folds under it. @req FR:reactor/chat/who.automation
      const cmd = m.command ? m.command.name : commandOf(m.text);
      const args = m.command ? (m.command.args || (view?.kind === 'pr' && alias && num !== undefined ? `${alias} ${num}` : '')) : '';
      const prompt = m.command ? m.expansion ?? '' : promptOf(m.text);
      const folded = !!m.command && !!prompt;
      const long = folded || lineCount(prompt) > CARD;
      const line = m.command ? `${cmd}${args ? ` ${args}` : ''}` : '';
      const txt = m.command ? (folded && open_ ? `${line}\n\n${prompt}` : line) : long && !open_ ? prompt.split('\n').slice(0, CARD).join('\n') : prompt;
      return (
        <>
          {/* The name sits above the card, like the name of any other sender. @req FR:reactor/chat/read.who */}
          {(groupHead(i) || (cmd && !m.command)) && <><span className="rx-avslot"><Avatar from={m.from!} size={24} /></span>
          <div className="rx-cardhead"><span className="rx-cardname">{cardName(m.from!)}</span>{cmd && !m.command && <span className="rx-cardcmd"> · {cmd}</span>}{clock(stamp(r))}</div></>}
          {(txt || long) && <div className="rx-cardbox">
            {txt && <p className="rx-cardbody">{txt}</p>}
            {long && <Button size="small" appearance="transparent" className="rx-chatmore" onClick={() => flip(r.id)}>{open_ ? S.chatHidePrompt : S.chatShowPrompt}</Button>}
          </div>}
        </>
      );
    }
    if (r.lane === 'me') return <>{groupHead(i) && stamp(r) && <div className="rx-agenthead rx-mehead">{clock(stamp(r))}</div>}<div className="rx-mebubble"><p>{m.text}</p></div>{m.delivery && <span className="rx-delivery" data-state={m.delivery}>{m.delivery === 'saved' ? S.chatDeliverySaved : m.delivery === 'delivered' ? S.chatDeliveryDelivered : S.chatDeliverySeen}</span>}{m.queued && <span className="rx-queuednote">{S.chatQueuedNote}{host.sendNow && <Button size="small" appearance="subtle" className="rx-qnow" onClick={() => void sendNowQueued(Number(m.id.slice(1)))}>{S.chatSendNow}</Button>}{canCancel && <Button size="small" appearance="subtle" className="rx-tbb rx-qcancel" icon={<Dismiss16Regular />} aria-label={S.chatCancelMsg} title={S.chatCancelMsg} onClick={() => void cancelQueued(Number(m.id.slice(1)))} />}</span>}{m.queued && queueErr[Number(m.id.slice(1))] && <span className="rx-delivery" role="status" data-state="failed" data-testid="queue-error">{queueErr[Number(m.id.slice(1))]}</span>}</>;
    const long = hist.current.has(r.id) && lineCount(m.text) > LONG && !m.streaming;
    // Decisions, Open threads and Suggested tasks fold into one line; Reactor shows them elsewhere. @req FR:reactor/chat/read.report
    const rep = m.streaming ? { kept: m.text, sections: [] } : foldReport(m.text);
    const repOpen = !!folded[`${r.id}~rep`];
    const txt = long && !open_ ? headOf(rep.kept) : rep.kept;
    return (
      <>
        {/* The name and the time sit above the bubble, the avatar beside them. @req FR:reactor/chat/read.who */}
        <div className="rx-bubble">
          <div className="rx-fade" data-folded={long && !open_ ? '' : undefined}><Markdown text={txt} open={open} rich /></div>
          {rep.sections.length > 0 && (
            <>
              <button type="button" className="rx-repsum" aria-expanded={repOpen} onClick={() => flip(`${r.id}~rep`)}>{rep.sections.map((s) => `${s.title} (${s.count})`).join(' · ')}</button>
              {repOpen && rep.sections.map((s) => <Markdown key={s.title} text={s.text} open={open} rich />)}
            </>
          )}
          {long && <Button size="small" appearance="transparent" className="rx-chatmore" aria-label={open_ ? S.chatShowLess : S.chatShowMore} onClick={() => flip(r.id)}>{open_ ? S.chatShowLess : t('chatShowMoreN', { n: lineCount(m.text) - SHOWN })}</Button>}
          {!m.streaming && m.text.trim() && <CopyMessage text={m.text} />}
        </div>
      </>
    );
  };

  // @req FR:reactor/chat/tab.header.click
  const head = (
    <div className="rx-chathead" data-in={headerHost ? 'pane' : undefined}>
      {stack.length > 1 && <Button size="small" appearance="subtle" className="rx-tbb" icon={<ChevronRight16Regular style={{ transform: 'rotate(180deg)' }} />} aria-label={t('chatBackTo', { title: stack[stack.length - 2]!.title })} title={t('chatBackTo', { title: stack[stack.length - 2]!.title })} onClick={() => setStack((x) => x.slice(0, -1))} />}
      {/* The agent icon carries the presence badge, left of the name. @req FR:reactor/chat/head.presence @req FR:reactor/chat/head.icon */}
      {view && <Tooltip relationship="label" content={presenceLabel} positioning="below" withArrow><span className="rx-hdav" data-testid="presence-icon" data-presence={shownPresence} role="img" aria-label={t('chatPresAria', { state: presenceLabel })} tabIndex={0}><Avatar from={agent} size={24} presence={shownPresence} /></span></Tooltip>}
      <h2 className="rx-chattitle" title={presenceLabel || undefined}>{tori ? S.chatTori : other ? view!.title : alias && num !== undefined ? t('chatPrAgent', { repo: alias, n: num }) : t('chatTitle', { ref: refName(title) })}</h2>
      {view && <span className="rx-kindpill">{view.kind === 'reactor' ? S.chatKindReactor : view.kind === 'repo' ? S.chatKindRepo : view.kind === 'agent' ? S.chatKindAgent : S.chatKindPr}</span>}
      <span className="rx-chatfill" />
      {/* Only the global chat switches chats; a PR chat is one conversation. @req FR:reactor/chat/switch.list */}
      {sessions && here.target.kind !== 'pr' && <SessionSwitcher items={sessions.items} onPick={sessions.onPick} {...(sessions.agents ? { agents: sessions.agents } : {})} {...(sessions.onAgent ? { onAgent: sessions.onAgent } : {})} currentAgent={here.target.kind === 'agent' ? here.target.id : undefined} />}
      {dock && <Button size="small" appearance="subtle" className="rx-tbb" icon={<PanelLeft24Regular />} aria-label={dock.docked ? S.chatUndock : S.chatDock} title={dock.docked ? S.chatUndock : S.chatDock} aria-pressed={dock.docked} onClick={dock.flip} />}
      {/* The tip sits on a wrapper, since a disabled button gets no pointer events. An open that fails says nothing. @req FR:reactor/chat/tab.header.desktop @req FR:reactor/chat/open.replace */}
      <span className="rx-desktopw" title={view?.canDesktop ? S.chatDesktop : S.chatDesktopOff}>
        <Button size="small" appearance="subtle" className="rx-tbb" icon={<Open24Regular />} aria-label={S.chatDesktop} disabled={!view?.canDesktop}
          onClick={() => { if (view) host.desktop(view.chatId).catch(() => undefined); }} />
      </span>
      {/* @req FR:reactor/chat/tab.header.menu */}
      <Menu positioning={{ position: 'below', align: 'end' }}>
        <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-tbb" icon={<MoreHorizontal24Regular />} aria-label={S.chatMenu} title={S.chatMenu} aria-haspopup="menu" disabled={!view} /></MenuTrigger>
        <MenuPopover><MenuList>{!other && <MenuItem icon={<Delete16Regular />} onClick={() => setResetting(true)}>{S.chatReset}</MenuItem>}</MenuList></MenuPopover>
      </Menu>
      <Button size="small" appearance="subtle" className="rx-tbb" icon={<Dismiss24Regular />} aria-label={S.chatClose} title={S.chatClose} onClick={onClose} />
    </div>
  );
  return (
    <section className="rx-chat" data-agent={tori ? 'tori' : undefined} data-scrolled={scrolled || undefined} aria-label={heading}>
      {headerHost === undefined ? head : headerHost ? createPortal(head, headerHost) : null}
      {/* @req FR:reactor/chat/tab.keys.live */}
      <div className="rx-chatsr" role="status" aria-live="polite">{said}</div>
      {/* The permission mode of the session, read only, and its latest report. @req FR:reactor/releases/engage.mode @req FR:reactor/releases/engage.status */}
      {other?.noAsk && <div className="rx-agentbar rx-asknone" data-testid="agent-noask"><StatusIcon tone="info" />{S.chatAskNone}</div>}
      {other && (other.mode || other.status) && (
        <div className="rx-agentbar" data-testid="agent-bar">
          {other.mode && <span className="rx-modepill" data-testid="agent-mode" {...(other.mode === 'unknown' ? { title: S.chatAgentModeUnknownTip } : {})}>{t('chatAgentMode', { mode: other.mode === 'unknown' ? S.chatAgentModeUnknown : other.mode })}</span>}
          {other.status && <span className="rx-agentstatus">{t('chatAgentLatest', { text: other.status })}</span>}
        </div>
      )}
      <div className="rx-chatlogw">
        {/* @req FR:reactor/chat/states.loading */}
        {!view && !fail && <div className="rx-skel" data-testid="chat-skeleton" aria-busy="true" aria-label={S.chatSkeleton}><span /><span /><span /><span /></div>}
        {/* @req FR:reactor/chat/read.retry */}
        {/* @req FR:reactor/chat/open.entry.none */}
        {!view && fail && <div className="rx-chatempty"><SysRow text={fail.text} icon="error" alert action={fail.next ? { label: fail.next, run: () => next(fail.next!) } : { label: S.retryNow, run: () => setTries((n) => n + 1) }} /></div>}
        {/* @req FR:reactor/chat/states.signedout */}
        {signedOut && (
          <div className="rx-chatempty">
            <span className="rx-emptyico" aria-hidden><LockClosed16Regular /></span>
            <h3 className="rx-emptytitle">{S.chatSignedOut}</h3>
            <Button appearance="primary" onClick={() => next('Sign in to Claude Code')}>Sign in to Claude Code</Button>
          </div>
        )}
        {view && !signedOut && (
          // @req FR:reactor/chat/tab.keys.feed
          <div className="rx-chatlog" role="feed" aria-label={S.chatLog} aria-busy={turn || undefined} ref={feed} onScroll={onScroll} onKeyDown={(e) => { userMove.current = true; setTimeout(() => { userMove.current = false; }, 300); onFeedKey(e); }} onWheel={() => { userMove.current = true; setTimeout(() => { userMove.current = false; }, 300); }} onTouchMove={() => { userMove.current = true; setTimeout(() => { userMove.current = false; }, 300); }} onPointerDownCapture={(e) => { lastDown.current = e.target as Element; }} onMouseUp={() => { const sel = window.getSelection?.(); if (sel && !sel.isCollapsed && feed.current?.contains(sel.anchorNode)) setFreeze(true); }} onFocusCapture={(e) => { if ((e.target as HTMLElement).closest('article') && e.target !== feed.current) { seenCount.current = rows.length; setFreeze(true); } }}>
            {allRows.length > HISTORY_PAGE && hiddenRows === 0 && <div className="rx-dateline" role="separator" data-testid="history-end"><span>{S.chatHistoryAll}</span></div>}
            {view.notice && <SysRow text={view.notice} icon="info" />}
            {/* @req FR:reactor/chat/states.empty */}
            {empty && !shown && (
              <div className="rx-chatempty" data-state={offline ? 'offline' : 'ready'}>
                {tori ? (
                  // A fresh Tori chat opens with her own greeting. @req FR:reactor/chat/tori.intro
                  // Placeholder content, not a message: no bubble, no name line, gone with the first message.
                  <div className="rx-intro" data-testid="tori-intro"><Avatar from={agent} size={48} presence={view.presence} /><h3 className="rx-emptytitle">{S.chatToriIntro1}</h3><p className="rx-emptysub">{S.chatToriIntro2}</p></div>
                ) : <>
                  <Avatar from={agent} size={48} presence={view.presence} />
                  <h3 className="rx-emptytitle">{other ? t('chatAgentReady', { name: agentName }) : offline ? t('chatNoSession', { pr: alias && num !== undefined ? prRef(alias, num) : '' }) : t('chatReady', { name: agentName, pr: alias && num !== undefined ? prRef(alias, num) : '' })}</h3>
                  <p className="rx-emptysub">{other ? S.chatAgentReadySub : offline ? S.chatNoSessionSub : t('chatReadySub', { name: agentName })}</p>
                </>}
                <ul className="rx-chips">{chips.map((c) => <li key={c}><button type="button" className="rx-chip" onClick={() => { setText(c); box.current?.focus(); }}>{c}</button></li>)}</ul>
              </div>
            )}
            {tori && host.tori && <ToriLive tori={host.tori} />}
            {rows.map((r, i) => (
              <Fragment key={r.id}>
              {/* @req FR:reactor/chat/read.dateline */}
              {dayLine(i) && <div className="rx-dateline" role="separator" data-testid="day-line"><span>{dayLine(i)}</span></div>}
              {firstNew === r.id && <div className="rx-newdiv" role="separator" data-testid="new-divider"><span>{S.chatNew}</span></div>}
              {/* @req FR:reactor/chat/read.side */}
              {/* @req FR:reactor/chat/read.look.align */}
              {/* @req FR:reactor/chat/read.look.gutter */}
              <article className="rx-chatmsg" data-id={r.id} data-look={r.lane === 'sys' ? 'system' : r.lane} data-role={r.kind === 'msg' ? r.m.role : r.kind} data-from={r.kind === 'msg' ? r.m.from ?? 'owner' : undefined}
                data-streaming={r.kind === 'msg' && r.m.streaming ? '' : undefined} data-queued={r.kind === 'msg' && r.m.queued ? '' : undefined} data-tone={r.kind === 'msg' && r.lane === 'automation' && /^Blocked:/.test(r.m.text) ? 'warn' : undefined} data-head={(r.lane !== 'sys' && groupHead(i)) || undefined}
                tabIndex={r.id === rove ? 0 : -1} aria-posinset={i + 1} aria-setsize={rows.length} aria-expanded={foldable(r, hist.current.has(r.id)) ? !!folded[r.id] : undefined} onFocus={() => setCur(r.id)}>
                {r.kind === 'act' && groupHead(i) && <><span className="rx-avslot"><Avatar from="reactor" size={24} /></span><div className="rx-agenthead"><span className="rx-agentname">{senderOf(r.ev) === 'tori' ? S.chatTori : cardName('reactor')}</span>{clock(stamp(r))}</div></>}
                {r.lane === 'agent' && groupHead(i) && <><span className="rx-avslot"><Avatar from={agent} size={24} presence={view.presence} /></span><div className="rx-agenthead"><span className="rx-agentname">{agentName}</span>{clock(stamp(r))}</div></>}
                {body(r, i)}
              </article>
              </Fragment>
            ))}
            {/* A message the agent holds for approval shows in the thread. @req FR:reactor/releases/engage.held.say */}
            {other?.held && <SysRow text={t('chatAgentHeld', { role: roleLabel(other.role, view!.title) })} icon="lock" {...(view.canDesktop ? { action: { label: S.chatDesktop, run: () => { host.desktop(view.chatId).catch(() => undefined); } } } : {})} />}
            {spawnedRows(view, (id, repo) => setStack((st) => [...st, { target: { kind: 'chat', chatId: id, title: repoName(repo) }, title: repoName(repo) }]))}
            {/* A question of the agent waits for the owner. @req FR:reactor/chat/ask.question */}
            {view.ask && <AskCard key={view.ask.id} ask={view.ask} who={agentName} from={agent} open={open} send={(r) => { void host.answer?.(view.chatId, view.ask!.id, r); }} />}
            {/* The question of the PR, unless the agent asks its own here. @req FR:reactor/decisions/card.where */}
            {!view.ask && here.target.kind === 'pr' && stack.length === 1 && question && question.source !== 'chat' && (question.state === 'open' || question.state === 'stale') && <DecisionSet set={question} prKey={`${here.target.repo}#${here.target.prNumber}`} open={open} />}
            {/* @req FR:reactor/chat/think */}
            {turn && !streaming && !view.ask && liveStep !== S.chatRunningOne && (
              <>
              {(!rows.length || who(rows.at(-1)!) !== agentName) && <div className="rx-thinkhead" data-testid="think-head"><span className="rx-avslot"><Avatar from={agent} size={24} /></span><div className="rx-agenthead"><span className="rx-agentname">{agentName}</span></div></div>}
              <div className="rx-think" data-testid="thinking" aria-hidden>
                <span className="rx-thinkspark" aria-hidden><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" /><g transform="rotate(0 8 8)"><ellipse className="rx-orbit" cx="8" cy="8" rx="7" ry="2.7" /><ellipse className="rx-electron" cx="8" cy="8" rx="7" ry="2.7" pathLength="100" style={{ animationDuration: '1.1s' }} /></g><g transform="rotate(60 8 8)"><ellipse className="rx-orbit" cx="8" cy="8" rx="7" ry="2.7" /><ellipse className="rx-electron" cx="8" cy="8" rx="7" ry="2.7" pathLength="100" style={{ animationDuration: '1.5s' }} /></g><g transform="rotate(120 8 8)"><ellipse className="rx-orbit" cx="8" cy="8" rx="7" ry="2.7" /><ellipse className="rx-electron" cx="8" cy="8" rx="7" ry="2.7" pathLength="100" style={{ animationDuration: '1.9s' }} /></g></svg></span>
                <span className="rx-thinklabel">{liveStep}</span>
              </div>
              </>
            )}
            {says && <div className="rx-says" role="status" data-testid="slash-says"><SysRow text={says} icon="info" /></div>}
            {/* @req FR:reactor/chat/states.errors */}
            {shown && <SysRow text={shown.text} icon="error" alert action={shown.next ? { label: shown.next, run: () => next(shown.next!) } : undefined} />}
          </div>
        )}
        <JumpToLatest show={!!view && (!atEnd || (froze && newN > 0))} count={newN} onClick={jump} />
      </div>
      <div className="rx-composer" data-busy={busy || undefined} onClick={(e) => { if (!(e.target as HTMLElement).closest(INTERACTIVE)) box.current?.focus(); }}>
        {/* @req FR:reactor/chat/composer.strip */}
        {busy && <div className="rx-strip" data-tone="warn">{t('chatRunningStrip', { action: view?.busyBy?.action ?? '' })}</div>}
        {!busy && offline && empty && <div className="rx-strip" data-tone="quiet">{S.chatOfflineStrip}</div>}
        {view?.kind === 'reactor' && view.context && <ToriContextBar context={view.context} {...(aboutPr ? { about: aboutPr(view.context) } : {})} onRemove={() => { void host.context?.(view.chatId, null).catch(() => undefined); setView((c) => { if (!c) return c; const { context: _x, ...rest } = c; return rest; }); }} onPrompt={(p) => { void host.send(view.chatId, { text: p }).catch((e: unknown) => setFail({ text: errorText(e, S.chatFail) })); }} />}
        {files.length > 0 && <ul className="rx-chatfiles">{files.map((f, i) => <li key={`${f.name}${i}`} className="rx-filechip">{f.name}<button type="button" aria-label={`${S.chatRemove} ${f.name}`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><Dismiss16Regular /></button></li>)}</ul>}
        {/* @req FR:reactor/chat/composer.slash */}
        {hints.length > 0 && (
          <ul className="rx-slash" role="listbox" id="rx-slash" aria-label={S.chatSlashList}>
            {hints.map((c, i) => <li key={c.name} id={`rx-slash-${i}`} role="option" aria-selected={i === slash} className="rx-slashopt" onMouseDown={(e) => { e.preventDefault(); setText(`/${c.name} `); }}><span className="rx-slashname">{`/${c.name}`}</span>{c.desc && <span className="rx-slashdesc">{c.desc}</span>}</li>)}
          </ul>
        )}
        <textarea ref={box} className="rx-composerbox" aria-label={S.chatMessage} placeholder={placeholder} value={text} disabled={!view || signedOut} rows={1}
          {...(hints.length ? { 'aria-controls': 'rx-slash', 'aria-activedescendant': `rx-slash-${slash}` } : {})}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // @req FR:reactor/chat/composer.slash.keys
            if (hints.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setSlash((i) => (i + (e.key === 'ArrowDown' ? 1 : hints.length - 1)) % hints.length); return; }
            if (hints.length && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSlashOff(true); return; }
            // Enter on a command typed in full runs it; on a part of one, it completes it.
            if (hints.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && text !== `/${hints[slash]!.name}`))) { e.preventDefault(); setText(`/${hints[slash]!.name} `); return; }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (e.repeat) ignore(); else void send(e.metaKey || e.ctrlKey); }
            else if (e.key === 'ArrowUp' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); focusArticle(articles().at(-1)); }
          }} />
        <div className="rx-composerrow">
          {/* @req FR:reactor/chat/composer.menu.anchor */}
          {/* @req FR:reactor/chat/composer.menu.no-plugin */}
          <Menu positioning={{ position: 'above', align: 'start' }} checkedValues={{ mode: [view?.plan ? 'plan' : 'auto'] }} onCheckedValueChange={(_, d) => setting({ plan: d.checkedItems[0] === 'plan' })}>
            <MenuTrigger disableButtonEnhancement><Button size="small" shape="circular" appearance="subtle" icon={<Add16Regular />} aria-label={S.chatAdd} title={S.chatAdd} disabled={!view || signedOut} /></MenuTrigger>
            <MenuPopover><MenuList>
              <MenuItem icon={<Folder16Regular />} onClick={() => pick.current?.click()}>{S.chatAddFiles}</MenuItem>
              <MenuItem icon={<Flash16Regular />} onClick={() => { setText((x) => (x.startsWith('/') ? x : `/${x}`)); box.current?.focus(); }}>{S.chatSlash}</MenuItem>
              {!other && <><MenuDivider />
              <MenuItemRadio name="mode" value="auto">{S.chatModeAuto}</MenuItemRadio>
              <MenuItemRadio name="mode" value="plan">{S.chatModePlan}</MenuItemRadio></>}
            </MenuList></MenuPopover>
          </Menu>
          <input ref={pick} type="file" multiple hidden aria-label={S.chatAddFiles} onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          {view?.plan && <button type="button" className="rx-planchip" aria-label={S.chatPlanOff} onClick={() => setting({ plan: false })}>{S.chatPlanChip}<Dismiss16Regular /></button>}
          <span className="rx-composerfill" />
          {!other && <ModelMenu model={view?.model} effort={view?.effort} defaultModel={view?.defaultModel} defaultEffort={view?.defaultEffort} disabled={!view || signedOut} onPick={setting} />}
          {/* @req FR:reactor/chat/composer.stop */}
          {stop
            ? <Button size="small" shape="circular" appearance="primary" className="rx-composersend" data-stop="" icon={<Stop16Filled aria-hidden />} aria-label={S.chatStop} title={S.chatStop} onClick={() => view && void host.interrupt(view.chatId)} />
            : <Button size="small" shape="circular" appearance="primary" className="rx-composersend" icon={<ArrowUp16Regular />} aria-label={S.chatSend} title={S.chatSend} disabled={!can || (busy && !text.trim())} onClick={() => void send()} />}
        </div>
      </div>
      {resetting && <ConfirmPopover title={S.chatResetTitle} onCancel={() => setResetting(false)} testId="chat-reset" actions={<><Button appearance="primary" onClick={() => void reset()}>{S.chatResetOk}</Button><Button appearance="secondary" onClick={() => setResetting(false)}>{S.chatResetNo}</Button></>}>{S.chatResetBody}</ConfirmPopover>}
    </section>
  );
}

/** Each session the chat started is one row in the feed, where it started, with a way to open it. @req FR:reactor/chat/kinds.spawn.link */
function spawnedRows(view: ChatView, openChat: (id: string, repo: string) => void) {
  return view.spawned.map((x) => (
    <div key={x.chatId} className="rx-sysrow" data-icon="info">
      <span className="rx-sysico" aria-hidden><Bot16Regular /></span>
      <span>{t('chatSessionStarted', { repo: repoName(x.repo) })}</span>
      <Button size="small" appearance="transparent" aria-label={t('chatOpenSpawned', { repo: repoName(x.repo) })} onClick={() => openChat(x.chatId, x.repo)}>{S.chatOpenShort}</Button>
    </div>
  ));
}
