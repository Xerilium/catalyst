/**
 * The chat with an agent, as a tab of the pane or the panel of Tori. It matches the Code tab of Claude Desktop: a message at any time, streamed text with a live caret,
 * tool steps, permission prompts inline, slash commands, a model and an effort, plan mode, and files to attach. Each voice has its own lane.
 * @req FR:reactor/chat/parity
 * @req FR:reactor/chat/open.entry
 * @req FR:reactor/chat/tab.header
 * @req FR:reactor/chat/composer.box
 * @req FR:reactor/chat/read.look
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Add16Regular, ArrowDown12Regular, ArrowUp16Regular, Bot16Regular, Button, Chat16Regular, ChevronRight16Regular, Dismiss16Regular, ErrorCircle16Regular, LockClosed16Regular, Menu, MenuDivider, MenuItem, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, Open24Regular, Stop16Filled } from './genesis';
import { ChatFail, type ChatHost, type ChatMessage, type ChatNext, type ChatSender, type ChatView } from './chat';
import { Avatar, cardName, commandOf, ICONS, kindOf, stepLabel, verbOf } from './chatParts';
import { Markdown } from './markdown';
import { EFFORTS, MODELS, plain, wordsOf } from './models';
import { MARKS } from './senders';
import type { Open } from './links';
import { S, t } from './strings';
import { DecisionPanel, DecisionsProvider } from './decisionPanel';
import { permAnswer, permSet } from './actionSets';
import './chat.css';

const readFile = (f: File): Promise<{ mediaType: string; data: string }> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok({ mediaType: f.type, data: String(r.result).replace(/^data:[^,]*,/, '') });
  r.onerror = () => no(new Error(S.chatAttachFail));
  r.readAsDataURL(f);
});
const IMAGE = /^image\/(png|jpeg|gif|webp)$/;
/** More lines than this fold to the first few. @req FR:reactor/chat/read.collapse */
const LONG = 12;
const SHOWN = 8;
const CARD = 2;
/** Three steps or more in a row fold into one row. @req FR:reactor/chat/read.steps */
const GROUP = 3;

/** What a chat is about: a PR, Reactor itself, or a chat that is open already. */
export type ChatTarget = { kind: 'pr'; repo: string; prNumber: number } | { kind: 'reactor' } | { kind: 'chat'; chatId: string; title: string };
export interface ChatPanelProps { host: ChatHost; target: ChatTarget; title: string; open: Open; onClose: () => void; onMonitoring?: () => void; /** Opens Tori with a draft that names this chat. @req FR:reactor/chat/tori.about */ onAskTori?: (draft: string) => void; /** Text the composer starts with; the owner sends it. */ draft?: string }

type Msg = ChatMessage & { queued?: boolean };
type Row =
  | { id: string; kind: 'msg'; m: Msg; lane: 'me' | 'automation' | 'agent' }
  | { id: string; kind: 'step'; m: Msg; lane: 'agent' }
  | { id: string; kind: 'steps'; ms: Msg[]; lane: 'agent' }
  | { id: string; kind: 'sys'; text: string; icon: 'info' | 'error' | 'lock'; action?: { label: string; run: () => void }; lane: 'sys' };

const lineCount = (s: string) => s.split('\n').length;
/** The text of an automation card without its command tags. */
const promptOf = (s: string) => s.replace(/<command-[a-z]+>[\s\S]*?<\/command-[a-z]+>\s*/g, '').trim();
/** The first part of a long message: whole paragraphs, and never inside a code block. */
function headOf(s: string): string {
  const lines = s.split('\n');
  let cut = Math.min(SHOWN, lines.length);
  for (let i = cut; i > 2; i -= 1) if (lines[i - 1]!.trim() === '' && (lines.slice(0, i).join('\n').match(/^```/gm)?.length ?? 0) % 2 === 0) { cut = i; break; }
  return lines.slice(0, cut).join('\n');
}
const isAuto = (m: Msg) => m.role === 'owner' && !!m.from && m.from !== 'owner';
/** Whether a row folds. */
const foldable = (r: Row): boolean => r.kind === 'steps' ? true : r.kind === 'step' ? r.m.result !== undefined && r.m.result !== '' : r.kind === 'msg' ? (isAuto(r.m) ? lineCount(r.m.text) > CARD : r.m.role === 'agent' ? lineCount(r.m.text) > LONG && !r.m.streaming : false) : false;

/** The feed as rows: notes become system rows, and three steps or more in a row become one row. */
function rowsOf(msgs: Msg[]): Row[] {
  const rows: Row[] = [];
  let run: Msg[] = [];
  const flush = () => {
    if (run.length >= GROUP) rows.push({ id: run[0]!.id, kind: 'steps', ms: run, lane: 'agent' });
    else for (const m of run) rows.push({ id: m.id, kind: 'step', m, lane: 'agent' });
    run = [];
  };
  for (const m of msgs) {
    if (m.role === 'tool' && m.tool) { run.push(m); continue; }
    flush();
    if (m.role === 'tool') rows.push({ id: m.id, kind: 'sys', text: m.text, icon: m.failed ? 'error' : 'info', lane: 'sys' });
    else rows.push({ id: m.id, kind: 'msg', m, lane: m.role === 'agent' ? 'agent' : isAuto(m) ? 'automation' : 'me' });
  }
  flush();
  return rows;
}

function SysRow({ text, icon, action, alert }: { text: string; icon: 'info' | 'error' | 'lock'; action?: { label: string; run: () => void } | undefined; alert?: boolean }) {
  return (
    <div className="rx-sysrow" data-icon={icon} role={alert ? 'alert' : undefined}>
      <span className="rx-sysico" aria-hidden>{icon === 'error' ? <ErrorCircle16Regular /> : icon === 'lock' ? <LockClosed16Regular /> : <Chat16Regular />}</span>
      <span>{text}</span>
      {action && <Button size="small" appearance="transparent" onClick={action.run}>{action.label}</Button>}
    </div>
  );
}

function Step({ m, open, expanded, onToggle }: { m: Msg; open: boolean; expanded: boolean; onToggle: () => void }) {
  const k = kindOf(m);
  const running = m.result === undefined && !m.failed;
  return (
    <>
      <button type="button" className="rx-step" data-failed={m.failed || undefined} aria-expanded={m.result ? expanded : undefined} disabled={!m.result} onClick={onToggle}>
        <span className="rx-stepico" aria-hidden>{ICONS[k]}</span>
        <span className="rx-stepverb">{verbOf(m)}</span>{' '}
        <span className="rx-steptarget">{m.tool?.target ?? ''}</span>
        {m.failed && <span className="rx-stepfail">{S.chatFailed}</span>}
        {running && <span className="rx-steprun" aria-hidden />}
        {m.result ? <ChevronRight16Regular className="rx-stepchev" aria-hidden /> : null}
      </button>
      {expanded && m.result && <pre className="rx-stepout" tabIndex={-1}>{m.result}</pre>}
      {open && null}
    </>
  );
}

export function ChatPanel({ host, target, title: first, open, onClose, onMonitoring, onAskTori, draft }: ChatPanelProps) {
  // A chat opens from a PR or Reactor; a session it started opens on top, and Back returns. @req FR:reactor/chat/kinds.spawn.link
  const [stack, setStack] = useState<{ target: ChatTarget; title: string }[]>([{ target, title: first }]);
  const here = stack[stack.length - 1]!;
  const title = here.title;
  const opened = useRef(new Set<string>());
  const [view, setView] = useState<ChatView | null>(null);
  const [fail, setFail] = useState<{ text: string; next?: ChatNext } | null>(null);
  const [text, setText] = useState(draft ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const feed = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const dir = useRef<HTMLInputElement>(null);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [cur, setCur] = useState<string | undefined>(undefined);
  const [atEnd, setAtEnd] = useState(true);
  const [scrolled, setScrolled] = useState(false);
  const [slash, setSlash] = useState(0);
  const [said, setSaid] = useState('');

  useEffect(() => {
    let on = true;
    let off: (() => void) | undefined;
    setView(null); setFail(null);
    const tg = here.target;
    const get = tg.kind === 'pr' ? host.open(tg.repo, tg.prNumber) : tg.kind === 'reactor' ? host.openReactor() : host.attach(tg.chatId);
    get.then((v) => {
      if (!on) return;
      opened.current.add(v.chatId);
      setView(v);
      off = host.stream(v.chatId, (e) => {
        if (!on) return;
        if (e.type === 'view') setView(e.view);
        else setView((c) => {
          if (!c) return c;
          const has = c.messages.some((m) => m.id === e.id);
          return { ...c, messages: has ? c.messages.map((m) => (m.id === e.id ? { ...m, text: m.text + e.text } : m)) : [...c.messages, { id: e.id, role: 'agent', text: e.text, streaming: true }] };
        });
      });
    }).catch((e: unknown) => { if (on) setFail({ text: e instanceof Error ? e.message : S.chatFail, ...(e instanceof ChatFail && e.next ? { next: e.next } : {}) }); });
    return () => { on = false; off?.(); };
    // The chat opens once for each place on the stack.
  }, [host, here]);
  // Closing the panel frees every session it opened, and each session stays saved for the next chat. @req FR:reactor/chat/parity.close
  useEffect(() => { const ids = opened.current; return () => { for (const x of ids) void host.close(x).catch(() => undefined); }; }, [host]);

  const tori = view?.kind === 'reactor' || here.target.kind === 'reactor';
  const agent: ChatSender = tori ? 'reactor' : 'claude';
  const agentName = tori ? S.chatTori : 'Claude';
  const num = view?.prNumber ?? (here.target.kind === 'pr' ? here.target.prNumber : undefined);

  const msgs = useMemo<Msg[]>(() => [...(view?.messages ?? []), ...(view?.queued ?? []).map((q, i) => ({ id: `q${i}`, role: 'owner' as const, from: 'owner' as const, text: q, queued: true }))], [view?.messages, view?.queued]);
  const rows = useMemo(() => rowsOf(msgs), [msgs]);
  const last = rows.at(-1)?.id;
  const rove = rows.some((r) => r.id === cur) ? cur : last;
  const busy = view?.state === 'busy';
  const turn = view?.state === 'turn';
  const signedOut = view?.error?.next === 'Sign in to Claude Code';
  const streaming = !!view?.messages.at(-1)?.streaming;
  const liveStep = turn ? stepLabel([...(view?.messages ?? [])].reverse().find((m) => m.tool)) : S.chatThinking;

  // The feed keeps its bottom in view while text arrives, within 48px of it. @req FR:reactor/chat/read.layout
  const stick = useRef(true);
  useEffect(() => {
    const el = feed.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [rows.length, msgs.at(-1)?.text.length, turn]);
  const onScroll = () => {
    const el = feed.current;
    if (!el) return;
    const end = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    stick.current = end;
    setAtEnd(end);
    setScrolled(el.scrollTop > 4);
  };
  const jump = () => { const el = feed.current; if (el) { if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); else el.scrollTop = el.scrollHeight; } stick.current = true; setAtEnd(true); };

  // One polite status region says that the agent thinks, and what the finished message says; the feed is not a live region. @req FR:reactor/chat/think.status
  const wasTurn = useRef(false);
  useEffect(() => {
    if (turn && !wasTurn.current) setSaid(t('chatAnnounceThinking', { name: agentName }));
    if (!turn && wasTurn.current) { const l = [...(view?.messages ?? [])].reverse().find((m) => m.role === 'agent'); if (l) setSaid(t('chatAnnounceReplied', { name: agentName, text: l.text.slice(0, 120) })); }
    wasTurn.current = !!turn;
  }, [turn, view?.messages, agentName]);

  // Controls inside a message are not tab stops: the feed is one stop, and Right Arrow or Enter enters a message. @req FR:reactor/chat/tab.keys
  useLayoutEffect(() => {
    for (const el of feed.current?.querySelectorAll<HTMLElement>('article a, article button, article summary, article input, article pre') ?? []) el.tabIndex = -1;
  });
  const articles = () => [...(feed.current?.querySelectorAll<HTMLElement>(':scope > article') ?? [])];
  const focusArticle = (el?: HTMLElement) => { el?.focus(); el?.scrollIntoView?.({ block: 'nearest' }); };
  const flip = (id: string) => setFolded((f) => ({ ...f, [id]: !f[id] }));
  /** @req FR:reactor/chat/tab.keys.move @req FR:reactor/chat/tab.keys.enter */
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
    if (e.key === 'ArrowDown' || e.key === 'j') go(at + 1);
    else if (e.key === 'ArrowUp' || e.key === 'k') go(at - 1);
    else if (e.key === 'PageDown') go(at + 5);
    else if (e.key === 'PageUp') go(at - 5);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if ((e.key === 'Enter' || e.key === ' ') && r && foldable(r)) { e.preventDefault(); flip(r.id); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') {
      const inner = art.querySelector<HTMLElement>('a, button:not(:disabled)');
      if (inner) { e.preventDefault(); inner.focus(); }
    }
  };

  const hints = useMemo(() => (text.startsWith('/') && !text.includes(' ') ? (view?.commands ?? []).filter((c) => `/${c}`.startsWith(text)).slice(0, 6) : []), [text, view?.commands]);
  useEffect(() => { setSlash(0); }, [hints.length]);

  const send = async (interruptRun = false) => {
    if (!view || (!text.trim() && !files.length)) return;
    try {
      const attachments = await Promise.all(files.filter((f) => IMAGE.test(f.type)).map(readFile));
      await host.send(view.chatId, { text, ...(attachments.length ? { attachments } : {}), ...(interruptRun ? { interruptRun: true } : {}) });
      setText(''); setFiles([]); setFail(null);
      jump();
    } catch (e) { setFail({ text: e instanceof Error ? e.message : S.chatFail, ...(e instanceof ChatFail && e.next ? { next: e.next } : {}) }); }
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

  const heading = here.target.kind === 'reactor' ? S.chatReactor : t('chatTitle', { ref: title });
  const empty = !!view && rows.length === 0 && !signedOut;
  const offline = view?.presence === 'offline' && !turn;
  const presenceLabel = view ? (view.presence === 'working' ? t('chatPresWorkingStep', { step: liveStep }) : view.presence === 'available' ? S.chatPresAvailable : S.chatPresOfflineNo) : '';
  const chips = tori ? [S.chatChipStuck, S.chatChipNeedMe, S.chatChipProblems] : [S.chatChipCi, S.chatChipReview, S.chatChipLeft];
  const placeholder = offline ? t('chatPhOffline', { name: agentName }) : busy ? S.chatPhBusy : t('chatPhDefault', { name: agentName });
  const dock = [...rows].reverse().find((r) => r.kind === 'steps')?.id;

  const groupHead = (i: number, lane: Row['lane']) => lane === 'agent' && rows[i - 1]?.lane !== 'agent';
  const body = (r: Row, i: number) => {
    const open_ = !!folded[r.id];
    if (r.kind === 'sys') return <SysRow text={r.text} icon={r.icon} action={r.action} />;
    if (r.kind === 'step') return <Step m={r.m} open expanded={open_} onToggle={() => flip(r.id)} />;
    if (r.kind === 'steps') {
      const live = !!turn && r.id === dock;
      const exp = live || open_;
      return (
        <>
          <button type="button" className="rx-step rx-stepgroup" aria-expanded={exp} onClick={() => flip(r.id)}>
            <span className="rx-stepico" aria-hidden>{ICONS[kindOf(r.ms.at(-1)!)]}</span>
            <span className="rx-stepverb">{t('chatStepsN', { n: r.ms.length })}</span>{' '}
            <span className="rx-steptarget">{r.ms.at(-1)?.tool?.target ?? ''}</span>
            <ChevronRight16Regular className="rx-stepchev" aria-hidden />
          </button>
          {exp && <div className="rx-steplist">{r.ms.map((m) => <div key={m.id}><Step m={m} open expanded={!!folded[m.id]} onToggle={() => flip(m.id)} /></div>)}</div>}
        </>
      );
    }
    const m = r.m;
    if (r.lane === 'automation') {
      const cmd = commandOf(m.text);
      const prompt = promptOf(m.text);
      const long = lineCount(prompt) > CARD;
      const txt = long && !open_ ? prompt.split('\n').slice(0, CARD).join('\n') : prompt;
      return (
        <>
          <div className="rx-cardhead"><span className="rx-cardmark" aria-hidden>{MARKS[m.from!]}</span><span className="rx-cardname">{cardName(m.from!)}</span>{cmd && <span className="rx-cardcmd"> · {cmd}</span>}</div>
          <p className="rx-cardbody">{txt}</p>
          {long && <Button size="small" appearance="transparent" className="rx-chatmore" onClick={() => flip(r.id)}>{open_ ? S.chatHidePrompt : S.chatShowPrompt}</Button>}
        </>
      );
    }
    if (r.lane === 'me') return <><p>{m.text}</p>{m.queued && <span className="rx-queuednote">{t('chatQueuedNote', { name: agentName })}</span>}</>;
    const long = lineCount(m.text) > LONG && !m.streaming;
    const txt = long && !open_ ? headOf(m.text) : m.text;
    return (
      <>
        {groupHead(i, 'agent') && <div className="rx-agenthead"><span className="rx-agentname">{agentName}</span></div>}
        <div className="rx-fade" data-folded={long && !open_ ? '' : undefined}><Markdown text={txt} open={open} rich /></div>
        {long && <Button size="small" appearance="transparent" className="rx-chatmore" aria-label={open_ ? S.chatShowLess : S.chatShowMore} onClick={() => flip(r.id)}>{open_ ? S.chatShowLess : t('chatShowMoreN', { n: lineCount(m.text) - SHOWN })}</Button>}
      </>
    );
  };

  return (
    <section className="rx-chat" data-agent={tori ? 'tori' : undefined} data-scrolled={scrolled || undefined} aria-label={heading}>
      <div className="rx-chathead">
        {stack.length > 1 && <Button size="small" appearance="subtle" icon={<ChevronRight16Regular style={{ transform: 'rotate(180deg)' }} />} aria-label={t('chatBackTo', { title: stack[stack.length - 2]!.title })} title={S.chatBack} onClick={() => setStack((x) => x.slice(0, -1))} />}
        <Avatar from={agent} size={28} presence={view?.presence} />
        <div className="rx-chatwho">
          <h2 className="rx-chattitle">{agentName}{num !== undefined && <span className="rx-chatnum"> · #{num}</span>}</h2>
          <span className="rx-chatpres" role="status" data-state={view?.presence}>{presenceLabel}</span>
        </div>
        {onAskTori && view && view.kind !== 'reactor' && <Button size="small" appearance="subtle" icon={<Chat16Regular />} aria-label={S.chatAskTori} title={S.chatAskTori} onClick={() => onAskTori(t('chatAskToriDraft', { ref: title }))} />}
        <Button size="small" appearance="subtle" icon={<Open24Regular />} aria-label={S.chatDesktop} title={S.chatDesktop} disabled={!view?.canDesktop}
          onClick={() => { if (view) host.desktop(view.chatId).catch((e: unknown) => setFail({ text: e instanceof Error ? e.message : S.chatDesktopFail })); }} />
        <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label={S.chatClose} title={S.chatClose} onClick={onClose} />
      </div>
      <div className="rx-chatsr" role="status" aria-live="polite">{said}</div>
      <div className="rx-chatlogw">
        {!view && !fail && <div className="rx-skel" data-testid="chat-skeleton" aria-busy="true" aria-label={S.chatSkeleton}><span /><span /><span /><span /></div>}
        {!view && fail && <div className="rx-chatempty"><SysRow text={fail.text} icon="error" alert action={fail.next ? { label: fail.next, run: () => next(fail.next!) } : undefined} /></div>}
        {signedOut && (
          <div className="rx-chatempty">
            <span className="rx-emptyico" aria-hidden><LockClosed16Regular /></span>
            <h3 className="rx-emptytitle">{S.chatSignedOut}</h3>
            <Button appearance="primary" onClick={() => next('Sign in to Claude Code')}>Sign in to Claude Code</Button>
          </div>
        )}
        {view && !signedOut && (
          <div className="rx-chatlog" role="feed" aria-label={S.chatLog} aria-busy={turn || undefined} ref={feed} onScroll={onScroll} onKeyDown={onFeedKey}>
            {view.notice && <SysRow text={view.notice} icon="info" />}
            {empty && !shown && (
              <div className="rx-chatempty" data-state={offline ? 'offline' : 'ready'}>
                <Avatar from={agent} size={48} presence={view.presence} />
                <h3 className="rx-emptytitle">{tori ? S.chatToriTitle : offline ? t('chatNoSession', { n: num ?? '' }) : t('chatReady', { name: agentName, n: num ?? '' })}</h3>
                <p className="rx-emptysub">{tori ? S.chatToriSub : offline ? S.chatNoSessionSub : t('chatReadySub', { name: agentName })}</p>
                <ul className="rx-chips">{chips.map((c) => <li key={c}><button type="button" className="rx-chip" onClick={() => { setText(c); box.current?.focus(); }}>{c}</button></li>)}</ul>
              </div>
            )}
            {rows.map((r, i) => (
              <article key={r.id} className="rx-chatmsg" data-id={r.id} data-look={r.lane === 'sys' ? 'system' : r.lane} data-role={r.kind === 'msg' ? r.m.role : r.kind} data-from={r.kind === 'msg' ? r.m.from ?? 'owner' : undefined}
                data-streaming={r.kind === 'msg' && r.m.streaming ? '' : undefined} data-queued={r.kind === 'msg' && r.m.queued ? '' : undefined} data-head={groupHead(i, r.lane) || undefined}
                tabIndex={r.id === rove ? 0 : -1} aria-posinset={i + 1} aria-setsize={rows.length} aria-expanded={foldable(r) ? r.kind === 'steps' ? (!!turn && r.id === dock) || !!folded[r.id] : !!folded[r.id] : undefined} onFocus={() => setCur(r.id)}>
                {r.lane === 'agent' && groupHead(i, 'agent') && <span className="rx-avslot"><Avatar from={agent} size={24} /></span>}
                {body(r, i)}
              </article>
            ))}
            {spawnedRows(view, (id, repo) => setStack((st) => [...st, { target: { kind: 'chat', chatId: id, title: repo }, title: repo }]))}
            {turn && !view.pending.length && !streaming && (
              <div className="rx-think" data-testid="thinking" aria-hidden>
                {rows.at(-1)?.lane !== 'agent' && <span className="rx-avslot"><Avatar from={agent} size={24} /></span>}
                <span className="rx-thinkspark" aria-hidden><svg viewBox="0 0 16 16" width="12" height="12"><path d="M8 1.5C8.6 5.2 10.8 7.4 14.5 8 10.8 8.6 8.6 10.8 8 14.5 7.4 10.8 5.2 8.6 1.5 8 5.2 7.4 7.4 5.2 8 1.5z" fill="currentColor" /></svg></span>
                <span className="rx-thinklabel">{liveStep}</span>
              </div>
            )}
            {view.pending.map((p) => (
              // A permission prompt is a question of the one decision panel. @req FR:reactor/decisions/structured.actions.chat
              <div key={p.id} className="rx-chatperm" role="group" aria-label={t('chatPermAria', { tool: p.tool })}>
                <DecisionsProvider post={async () => ({})} act={async (set, answers) => { try { await host.answer(view.chatId, p.id, permAnswer(set, answers)); return undefined; } catch (e) { return e instanceof Error ? e.message : String(e); } }}>
                  <DecisionPanel set={permSet(p)} open={open} prKey={view.chatId} idPrefix={`chat-${p.id}`} />
                </DecisionsProvider>
              </div>
            ))}
            {shown && <SysRow text={shown.text} icon="error" alert action={shown.next ? { label: shown.next, run: () => next(shown.next!) } : undefined} />}
          </div>
        )}
        {view && !atEnd && <Button size="small" appearance="outline" className="rx-chatjump" icon={<ArrowDown12Regular />} onClick={jump}>{S.chatJump}</Button>}
      </div>
      <div className="rx-composer" data-busy={busy || undefined}>
        {busy && <div className="rx-strip" data-tone="warn">{t('chatRunningStrip', { action: view?.busyBy?.action ?? '' })}</div>}
        {!busy && offline && empty && <div className="rx-strip" data-tone="quiet">{S.chatOfflineStrip}</div>}
        {files.length > 0 && <ul className="rx-chatfiles">{files.map((f, i) => <li key={`${f.name}${i}`} className="rx-filechip">{f.name}<button type="button" aria-label={`${S.chatRemove} ${f.name}`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><Dismiss16Regular /></button></li>)}</ul>}
        {hints.length > 0 && (
          <ul className="rx-slash" role="listbox" id="rx-slash" aria-label={S.chatSlashList}>
            {hints.map((c, i) => <li key={c} id={`rx-slash-${i}`} role="option" aria-selected={i === slash} className="rx-slashopt" onMouseDown={(e) => { e.preventDefault(); setText(`/${c} `); }}>{`/${c}`}</li>)}
          </ul>
        )}
        <textarea ref={box} className="rx-composerbox" aria-label={S.chatMessage} placeholder={placeholder} value={text} disabled={!view || signedOut} rows={1}
          {...(hints.length ? { 'aria-controls': 'rx-slash', 'aria-activedescendant': `rx-slash-${slash}` } : {})}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (hints.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setSlash((i) => (i + (e.key === 'ArrowDown' ? 1 : hints.length - 1)) % hints.length); return; }
            if (hints.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) { e.preventDefault(); setText(`/${hints[slash]!} `); return; }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(false); }
            else if (e.key === 'ArrowUp' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); focusArticle(articles().at(-1)); }
          }} />
        <div className="rx-composerrow">
          <Menu checkedValues={{ mode: view?.plan ? ['plan'] : [] }} onCheckedValueChange={(_, d) => setting({ plan: d.checkedItems.includes('plan') })}>
            <MenuTrigger disableButtonEnhancement><Button size="small" shape="circular" appearance="subtle" icon={<Add16Regular />} aria-label={S.chatAdd} title={S.chatAdd} disabled={!view || signedOut} /></MenuTrigger>
            <MenuPopover><MenuList>
              <MenuItem onClick={() => pick.current?.click()}>{S.chatAddFiles}</MenuItem>
              <MenuItem onClick={() => dir.current?.click()}>{S.chatAddFolder}</MenuItem>
              <MenuItem onClick={() => { setText((x) => (x.startsWith('/') ? x : `/${x}`)); box.current?.focus(); }}>{S.chatSlash}</MenuItem>
              <MenuItem onClick={() => { setText('/plugin '); box.current?.focus(); }}>{S.chatPlugins}</MenuItem>
              <MenuDivider />
              <MenuItemCheckbox name="mode" value="plan">{S.chatPermMode}</MenuItemCheckbox>
            </MenuList></MenuPopover>
          </Menu>
          <input ref={pick} type="file" multiple hidden aria-label={S.chatAddFiles} onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          <input ref={dir} type="file" hidden aria-label={S.chatAddFolder} {...{ webkitdirectory: '' }} onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          {view?.plan && <button type="button" className="rx-planchip" aria-label={S.chatPlanOff} onClick={() => setting({ plan: false })}>{S.chatPlanChip}<Dismiss16Regular /></button>}
          <span className="rx-composerfill" />
          <select className="rx-composersel" aria-label={S.chatModel} value={view?.model ?? ''} disabled={!view} onChange={(e) => setting({ model: e.target.value })}>
            <option value="">{view?.defaultModel ? t('chatDefaultOf', { value: wordsOf(MODELS, view.defaultModel) }) : S.chatModelDefault}</option>
            {MODELS.map(([v, k]) => <option key={v} value={v}>{plain(S[k])}</option>)}
          </select>
          <select className="rx-composersel" aria-label={S.chatEffort} value={view?.effort ?? ''} disabled={!view} onChange={(e) => setting({ effort: e.target.value })}>
            <option value="">{view?.defaultEffort ? t('chatDefaultOf', { value: wordsOf(EFFORTS, view.defaultEffort) }) : S.chatEffortDefault}</option>
            {EFFORTS.map(([v, k]) => <option key={v} value={v}>{plain(S[k])}</option>)}
          </select>
          {stop
            ? <Button size="small" shape="circular" appearance="primary" className="rx-composersend" data-stop="" icon={<Stop16Filled aria-hidden />} aria-label={S.chatStop} title={S.chatStop} onClick={() => view && void host.interrupt(view.chatId)} />
            : <Button size="small" shape="circular" appearance="primary" className="rx-composersend" icon={<ArrowUp16Regular />} aria-label={busy ? S.chatStopRunSend : S.chatSend} title={busy ? S.chatStopRunSend : S.chatSend} disabled={!can || (busy && !text.trim())} onClick={() => void send(busy)} />}
        </div>
      </div>
    </section>
  );
}

/** Each session the chat started is one row in the feed, where it started, with a way to open it. @req FR:reactor/chat/kinds.spawn.link */
function spawnedRows(view: ChatView, openChat: (id: string, repo: string) => void) {
  return view.spawned.map((x) => (
    <div key={x.chatId} className="rx-sysrow" data-icon="info">
      <span className="rx-sysico" aria-hidden><Bot16Regular /></span>
      <span>{t('chatSessionStarted', { repo: x.repo })}</span>
      <Button size="small" appearance="transparent" aria-label={t('chatOpenSpawned', { repo: x.repo })} onClick={() => openChat(x.chatId, x.repo)}>{S.chatOpenShort}</Button>
    </div>
  ));
}
