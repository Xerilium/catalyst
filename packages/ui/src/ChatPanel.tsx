/**
 * The chat with the agent of a PR, as a tab of the pane. It matches the Code tab of Claude Desktop: a message at any time, streamed text, tool steps with their results,
 * permission prompts inline, slash commands, a model and an effort, plan mode, and files to attach.
 * @req FR:reactor/chat/parity
 * @req FR:reactor/chat/open.entry
 * @req FR:reactor/chat/tab.header
 * @req FR:reactor/chat/composer.box
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Add16Regular, ArrowUp16Regular, Button, Chat16Regular, Dismiss16Regular, Menu, MenuDivider, MenuItem, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, Open24Regular, Spinner, Stop16Filled } from './genesis';
import { Callout, CalloutAction } from './callout';
import { ChatFail, type ChatHost, type ChatMessage, type ChatNext, type ChatSender, type ChatView } from './chat';
import { Markdown } from './markdown';
import { EFFORTS, MODELS, plain, wordsOf } from './models';
import type { Open } from './links';
import { AgentPresence } from './AgentPresence';
import { Sender, Thinking } from './senders';
import { S, t } from './strings';
import { DecisionPanel, DecisionsProvider } from './decisionPanel';
import { permAnswer, permSet } from './actionSets';

const readFile = (f: File): Promise<{ mediaType: string; data: string }> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok({ mediaType: f.type, data: String(r.result).replace(/^data:[^,]*,/, '') });
  r.onerror = () => no(new Error(S.chatAttachFail));
  r.readAsDataURL(f);
});
const IMAGE = /^image\/(png|jpeg|gif|webp)$/;
/** More lines than this fold; a folded message shows its first lines. @req FR:reactor/chat/read.collapse */
const LONG = 12;
const SHOWN = 4;

/** What a chat is about: a PR, Reactor itself, or a chat that is open already. */
export type ChatTarget = { kind: 'pr'; repo: string; prNumber: number } | { kind: 'reactor' } | { kind: 'chat'; chatId: string; title: string };
export interface ChatPanelProps { host: ChatHost; target: ChatTarget; title: string; open: Open; onClose: () => void; onMonitoring?: () => void; /** Opens Tori with a draft that names this chat. @req FR:reactor/chat/tori.about */ onAskTori?: (draft: string) => void; /** Text the composer starts with; the owner sends it. */ draft?: string }

const lineCount = (s: string) => s.split('\n').length;
/** Whether a message folds, and the text its folded state shows. */
const folds = (m: ChatMessage): boolean => m.role === 'tool' ? !!m.result : (m.role === 'owner' && !!m.from && m.from !== 'owner' ? lineCount(m.text) > SHOWN : lineCount(m.text) > LONG);

/** One message of the feed. @req FR:reactor/chat/read.collapse @req FR:reactor/chat/who.automation */
function Message({ m, open, index, size, tab, expanded, onToggle, onFocus, agent }: { /** Who the agent is: Tori in the Reactor chat, Claude in a chat of a PR. */ agent: ChatSender; m: ChatMessage & { queued?: boolean }; open: Open; index: number; size: number; tab: boolean; expanded: boolean; onToggle: () => void; onFocus: () => void }) {
  const canFold = folds(m);
  const from: ChatSender = m.role === 'owner' ? m.from ?? 'owner' : 'agent';
  const text = canFold && !expanded && m.role !== 'tool' ? m.text.split('\n').slice(0, SHOWN).join('\n') : m.text;
  return (
    <article className="rx-chatmsg" data-role={m.role} data-from={from} data-look={m.role === 'owner' ? (from === 'owner' ? 'me' : 'automation') : m.role === 'agent' ? 'agent' : 'tool'} data-streaming={m.streaming || undefined} data-queued={m.queued || undefined} tabIndex={tab ? 0 : -1}
      aria-posinset={index + 1} aria-setsize={size} aria-expanded={canFold ? expanded : undefined} data-id={m.id} onFocus={onFocus}>
      {m.role === 'tool' ? (
        <>
          <button type="button" className="rx-toolline" data-failed={m.failed || undefined} aria-expanded={expanded} disabled={!m.result} onClick={onToggle}>{m.text}</button>
          {expanded && m.result && <pre>{m.result}</pre>}
        </>
      ) : (
        <>
          {m.role === 'owner' ? <Sender from={from} /> : <Sender from={agent} name={agent === 'reactor' ? S.chatTori : undefined} />}
          {m.queued && <span className="rx-m"> {S.chatQueued}</span>}
          {m.role === 'agent' ? <Markdown text={text} open={open} rich /> : <p>{text}</p>}
          {canFold && <Button size="small" appearance="transparent" className="rx-chatmore" onClick={onToggle}>{expanded ? S.chatShowLess : S.chatShowMore}</Button>}
        </>
      )}
    </article>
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
  const id = useRef<string | undefined>(undefined);
  const feed = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const dir = useRef<HTMLInputElement>(null);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [cur, setCur] = useState<string | undefined>(undefined);
  const [atEnd, setAtEnd] = useState(true);

  useEffect(() => {
    let on = true;
    let off: (() => void) | undefined;
    setView(null); setFail(null);
    const t = here.target;
    const get = t.kind === 'pr' ? host.open(t.repo, t.prNumber) : t.kind === 'reactor' ? host.openReactor() : host.attach(t.chatId);
    get.then((v) => {
      if (!on) return;
      id.current = v.chatId;
      opened.current.add(v.chatId);
      setView(v);
      off = host.stream(v.chatId, (e) => {
        if (!on) return;
        if (e.type === 'view') setView(e.view);
        else setView((cur) => {
          if (!cur) return cur;
          const has = cur.messages.some((m) => m.id === e.id);
          return { ...cur, messages: has ? cur.messages.map((m) => (m.id === e.id ? { ...m, text: m.text + e.text } : m)) : [...cur.messages, { id: e.id, role: 'agent', text: e.text, streaming: true }] };
        });
      });
    }).catch((e: unknown) => { if (on) setFail({ text: e instanceof Error ? e.message : S.chatFail, ...(e instanceof ChatFail && e.next ? { next: e.next } : {}) }); });
    return () => { on = false; off?.(); };
    // The chat opens once for each place on the stack.
  }, [host, here]);
  // Closing the panel frees every session it opened, and each session stays saved for the next chat. @req FR:reactor/chat/parity.close
  useEffect(() => { const ids = opened.current; return () => { for (const x of ids) void host.close(x).catch(() => undefined); }; }, [host]);

  const items = useMemo<(ChatMessage & { queued?: boolean })[]>(() => [...(view?.messages ?? []), ...(view?.queued ?? []).map((q, i) => ({ id: `q${i}`, role: 'owner' as const, from: 'owner' as const, text: q, queued: true }))], [view?.messages, view?.queued]);
  const last = items.at(-1)?.id;
  const rove = items.some((m) => m.id === cur) ? cur : last;

  // The list keeps its bottom in view while text arrives, unless the owner scrolled up. @req FR:reactor/chat/read.layout
  const stick = useRef(true);
  useEffect(() => {
    const el = feed.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items.length, items.at(-1)?.text.length]);
  const onScroll = () => {
    const el = feed.current;
    if (!el) return;
    const end = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    stick.current = end;
    setAtEnd(end);
  };
  const jump = () => { const el = feed.current; if (el) el.scrollTop = el.scrollHeight; stick.current = true; setAtEnd(true); };

  // Controls inside a message are not tab stops: the list is one stop, and Right Arrow or Enter enters a message. @req FR:reactor/chat/tab.keys
  useLayoutEffect(() => {
    for (const el of feed.current?.querySelectorAll<HTMLElement>('article a, article button, article summary, article input') ?? []) el.tabIndex = -1;
  });
  const articles = () => [...(feed.current?.querySelectorAll<HTMLElement>(':scope > article') ?? [])];
  const focusArticle = (el?: HTMLElement) => { el?.focus(); el?.scrollIntoView?.({ block: 'nearest' }); };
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
    const m = items.find((x) => x.id === art.dataset.id);
    if (e.key === 'ArrowDown' || e.key === 'j') go(at + 1);
    else if (e.key === 'ArrowUp' || e.key === 'k') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if ((e.key === 'Enter' || e.key === ' ') && m && folds(m)) { e.preventDefault(); setFolded((f) => ({ ...f, [m.id]: !f[m.id] })); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') {
      const inner = art.querySelector<HTMLElement>('a, button:not(:disabled)');
      if (inner) { e.preventDefault(); inner.focus(); }
    }
  };

  const busy = view?.state === 'busy';
  const turn = view?.state === 'turn';
  const hints = useMemo(() => (text.startsWith('/') && !text.includes(' ') ? (view?.commands ?? []).filter((c) => `/${c}`.startsWith(text)).slice(0, 6) : []), [text, view?.commands]);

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
  const shown = fail ?? view?.error;
  const can = !!view && (!!text.trim() || files.length > 0);
  const addFiles = (list: FileList | null) => {
    const picked = [...(list ?? [])];
    // The host takes images; any other file or folder joins the message as a mention of its name.
    setFiles((x) => [...x, ...picked.filter((f) => IMAGE.test(f.type))]);
    const names = picked.filter((f) => !IMAGE.test(f.type)).map((f) => `@${f.webkitRelativePath ? f.webkitRelativePath.split('/')[0] + '/' : f.name}`);
    if (names.length) setText((x) => `${x}${x && !x.endsWith(' ') ? ' ' : ''}${[...new Set(names)].join(' ')} `);
  };
  const setting = (p: { model?: string; effort?: string; plan?: boolean }) => view && void host.settings(view.chatId, p).then((v) => setView((c) => (c ? { ...c, ...v, messages: c.messages } : v))).catch(() => undefined);

  const heading = here.target.kind === 'reactor' ? S.chatReactor : t('chatTitle', { ref: title });
  return (
    <section className="rx-chat" data-agent={view?.kind === 'reactor' ? 'tori' : undefined} aria-label={heading}>
      <div className="rx-chathead">
        {stack.length > 1 && <Button size="small" appearance="subtle" onClick={() => setStack((x) => x.slice(0, -1))}>{S.chatBack}</Button>}
        <h2 className="rx-chattitle">{heading}</h2>
        {view?.presence && <AgentPresence state={view.presence} />}
        {onAskTori && view && view.kind !== 'reactor' && <Button size="small" appearance="subtle" icon={<Chat16Regular />} aria-label={S.chatAskTori} title={S.chatAskTori} onClick={() => onAskTori(t('chatAskToriDraft', { ref: title }))} />}
        <Button size="small" appearance="subtle" icon={<Open24Regular />} aria-label={S.chatDesktop} title={S.chatDesktop} disabled={!view?.canDesktop}
          onClick={() => { if (view) host.desktop(view.chatId).catch((e: unknown) => setFail({ text: e instanceof Error ? e.message : S.chatDesktopFail })); }} />
        <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label={S.chatClose} title={S.chatClose} onClick={onClose} />
      </div>
      {!view && !fail && <Spinner size="tiny" label={S.chatOpening} />}
      {view && view.spawned.length > 0 && (
        <ul className="rx-chathints" aria-label={S.chatSpawned}>{view.spawned.map((x) => <li key={x.chatId}><Button size="small" appearance="outline" onClick={() => setStack((st) => [...st, { target: { kind: 'chat', chatId: x.chatId, title: x.repo }, title: x.repo }])}>{t('chatOpenSpawned', { repo: x.repo })}</Button></li>)}</ul>
      )}
      {view?.notice && <Callout tone="info"><span className="rx-sbt">{view.notice}</span></Callout>}
      <div className="rx-chatlogw">
        <div className="rx-chatlog" role="feed" aria-label={S.chatLog} aria-live="polite" aria-busy={turn || undefined} ref={feed} onScroll={onScroll} onKeyDown={onFeedKey}>
          {items.map((m, i) => (
            <Message key={m.id} agent={view?.kind === 'reactor' ? 'reactor' : 'claude'} m={m} open={open} index={i} size={items.length} tab={m.id === rove} expanded={!!folded[m.id]} onToggle={() => setFolded((f) => ({ ...f, [m.id]: !f[m.id] }))} onFocus={() => setCur(m.id)} />
          ))}
        </div>
        {!atEnd && <Button size="small" appearance="primary" className="rx-chatjump" icon={<ArrowUp16Regular style={{ transform: 'rotate(180deg)' }} />} onClick={jump}>{S.chatJump}</Button>}
      </div>
      {view?.pending.map((p) => (
        // A permission prompt is a question of the one decision panel. @req FR:reactor/decisions/structured.actions.chat
        <div key={p.id} className="rx-chatperm" role="group" aria-label={t('chatPermAria', { tool: p.tool })}>
          <DecisionsProvider post={async () => ({})} act={async (set, answers) => { try { await host.answer(view.chatId, p.id, permAnswer(set, answers)); return undefined; } catch (e) { return e instanceof Error ? e.message : String(e); } }}>
            <DecisionPanel set={permSet(p)} open={open} prKey={view.chatId} idPrefix={`chat-${p.id}`} />
          </DecisionsProvider>
        </div>
      ))}
      {turn && !view?.pending.length && <Thinking />}
      {busy && <Callout tone="warn"><span className="rx-sbt">{t('chatRunning', { action: view?.busyBy?.action ?? '' })}</span></Callout>}
      {shown && <Callout tone="critical"><span className="rx-sbt">{shown.text}</span>{shown.next && <CalloutAction onClick={() => next(shown.next!)}>{shown.next}</CalloutAction>}</Callout>}
      {hints.length > 0 && <ul className="rx-chathints" aria-label={S.chatCommands}>{hints.map((c) => <li key={c}><Button size="small" appearance="subtle" onClick={() => setText(`/${c} `)}>{`/${c}`}</Button></li>)}</ul>}
      {files.length > 0 && <ul className="rx-chatfiles">{files.map((f, i) => <li key={`${f.name}${i}`}>{f.name} <Button size="small" appearance="transparent" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>{S.chatRemove}</Button></li>)}</ul>}
      <div className="rx-composer">
        <textarea ref={box} className="rx-composerbox" aria-label={S.chatMessage} placeholder={S.chatPlaceholder} value={text} disabled={!view} rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(false); }
            else if (e.key === 'ArrowUp' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); focusArticle(articles().at(-1)); }
          }} />
        <div className="rx-composerrow">
          <Menu checkedValues={{ mode: view?.plan ? ["plan"] : [] }} onCheckedValueChange={(_, d) => setting({ plan: d.checkedItems.includes("plan") })}>
            <MenuTrigger disableButtonEnhancement><Button size="small" shape="circular" appearance="subtle" icon={<Add16Regular />} aria-label={S.chatAdd} title={S.chatAdd} disabled={!view} /></MenuTrigger>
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
          <span className="rx-composerfill" />
          <select className="rx-composersel" aria-label={S.chatModel} value={view?.model ?? ''} disabled={!view} onChange={(e) => setting({ model: e.target.value })}>
            <option value="">{view?.defaultModel ? t('chatDefaultOf', { value: wordsOf(MODELS, view.defaultModel) }) : S.chatModelDefault}</option>
            {MODELS.map(([v, k]) => <option key={v} value={v}>{plain(S[k])}</option>)}
          </select>
          <select className="rx-composersel" aria-label={S.chatEffort} value={view?.effort ?? ''} disabled={!view} onChange={(e) => setting({ effort: e.target.value })}>
            <option value="">{view?.defaultEffort ? t('chatDefaultOf', { value: wordsOf(EFFORTS, view.defaultEffort) }) : S.chatEffortDefault}</option>
            {EFFORTS.map(([v, k]) => <option key={v} value={v}>{plain(S[k])}</option>)}
          </select>
          {turn && <Button size="small" shape="circular" appearance="subtle" icon={<Stop16Filled aria-hidden />} aria-label={S.chatStop} title={S.chatStop} onClick={() => view && void host.interrupt(view.chatId)} />}
          <Button size="small" shape="circular" appearance="primary" className="rx-composersend" icon={<ArrowUp16Regular />} aria-label={busy ? S.chatStopRunSend : S.chatSend} title={busy ? S.chatStopRunSend : S.chatSend} disabled={!can || (busy && !text.trim())} onClick={() => void send(busy)} />
        </div>
      </div>
    </section>
  );
}
