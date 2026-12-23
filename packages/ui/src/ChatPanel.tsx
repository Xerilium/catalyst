/**
 * The chat with the agent of a PR. It matches the Code tab of Claude Desktop: a message at any time, streamed text, tool steps with their results,
 * permission prompts inline, slash commands, a model and an effort, plan mode, and an image to attach.
 * @req FR:reactor/chat/parity
 * @req FR:reactor/chat/open.entry
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, DialogBody, DialogContent, DialogSurface, DialogTitle, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, MoreHorizontal24Regular, Select, Spinner, Stop16Filled, Switch, Textarea } from './genesis';
import { ChatFail, type ChatHost, type ChatNext, type ChatView } from './chat';
import { Markdown } from './markdown';
import type { Open } from './links';
import { S, t } from './strings';
import { DecisionPanel, DecisionsProvider } from './decisionPanel';
import { permAnswer, permSet } from './actionSets';

const MODELS: readonly [string, string][] = [['', 'chatModelDefault'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

const readFile = (f: File): Promise<{ mediaType: string; data: string }> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok({ mediaType: f.type, data: String(r.result).replace(/^data:[^,]*,/, '') });
  r.onerror = () => no(new Error(S.chatAttachFail));
  r.readAsDataURL(f);
});

/** What a chat is about: a PR, Reactor itself, or a chat that is open already. */
export type ChatTarget = { kind: 'pr'; repo: string; prNumber: number } | { kind: 'reactor' } | { kind: 'chat'; chatId: string; title: string };
export interface ChatPanelProps { host: ChatHost; target: ChatTarget; title: string; open: Open; onClose: () => void; onMonitoring?: () => void; /** Text the composer starts with; the owner sends it. */ draft?: string }

export function ChatPanel({ host, target, title: first, open, onClose, onMonitoring, draft }: ChatPanelProps) {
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
  const end = useRef<HTMLDivElement>(null);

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

  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [view?.messages.length, view?.messages.at(-1)?.text.length]);

  const busy = view?.state === 'busy';
  const turn = view?.state === 'turn';
  const hints = useMemo(() => (text.startsWith('/') && !text.includes(' ') ? (view?.commands ?? []).filter((c) => `/${c}`.startsWith(text)).slice(0, 6) : []), [text, view?.commands]);

  const send = async (interruptRun = false) => {
    if (!view || (!text.trim() && !files.length)) return;
    try {
      const attachments = await Promise.all(files.map(readFile));
      await host.send(view.chatId, { text, ...(attachments.length ? { attachments } : {}), ...(interruptRun ? { interruptRun: true } : {}) });
      setText(''); setFiles([]); setFail(null);
    } catch (e) { setFail({ text: e instanceof Error ? e.message : S.chatFail, ...(e instanceof ChatFail && e.next ? { next: e.next } : {}) }); }
  };
  const next = (n: ChatNext) => {
    if (n === 'Sign in to Claude Code') void host.signIn?.().catch(() => undefined);
    else if (n === 'Open monitoring') onMonitoring?.();
    else if (n === 'Try again' && view?.error) { setFail(null); void host.send(view.chatId, { text: [...view.messages].reverse().find((m) => m.role === 'owner')?.text ?? '' }).catch(() => undefined); }
    else setFail(null);
  };
  const shown = fail ?? view?.error;

  return (
    <Dialog open modalType="non-modal" onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="rx-chat" aria-label={t('chatTitle', { ref: title })}>
        <DialogBody>
          <DialogTitle action={<>
            {stack.length > 1 && <Button appearance="subtle" onClick={() => setStack((x) => x.slice(0, -1))}>{S.chatBack}</Button>}
            <Menu><MenuTrigger disableButtonEnhancement><Button appearance="subtle" icon={<MoreHorizontal24Regular />} aria-label={S.chatMenu} /></MenuTrigger>
              <MenuPopover><MenuList>
                <MenuItem disabled={!view?.canDesktop} onClick={() => { if (view) host.desktop(view.chatId).catch((e: unknown) => setFail({ text: e instanceof Error ? e.message : S.chatDesktopFail })); }}>{S.chatDesktop}</MenuItem>
              </MenuList></MenuPopover></Menu>
            <Button appearance="subtle" onClick={onClose}>{S.chatClose}</Button></>}>{t('chatTitle', { ref: title })}</DialogTitle>
          <DialogContent className="rx-chatbody">
            {!view && !fail && <Spinner size="tiny" label={S.chatOpening} />}
            {view && (
              <div className="rx-chatset">
                <Select aria-label={S.chatModel} value={view.model ?? ''} onChange={(_, d) => void host.settings(view.chatId, { model: d.value }).catch(() => undefined)}>
                  {MODELS.map(([v, l]) => <option key={v} value={v}>{l === 'chatModelDefault' ? S.chatModelDefault : l}</option>)}
                </Select>
                <Select aria-label={S.chatEffort} value={view.effort ?? ''} onChange={(_, d) => void host.settings(view.chatId, { effort: d.value }).catch(() => undefined)}>
                  <option value="">{S.chatEffortDefault}</option>
                  {EFFORTS.map((e) => <option key={e} value={e}>{e}</option>)}
                </Select>
                <Switch label={S.chatPlan} checked={view.plan} onChange={(_, d) => void host.settings(view.chatId, { plan: d.checked }).catch(() => undefined)} />
              </div>
            )}
            {view && view.spawned.length > 0 && (
              <ul className="rx-chathints" aria-label={S.chatSpawned}>{view.spawned.map((x) => <li key={x.chatId}><Button size="small" appearance="outline" onClick={() => setStack((st) => [...st, { target: { kind: 'chat', chatId: x.chatId, title: x.repo }, title: x.repo }])}>{t('chatOpenSpawned', { repo: x.repo })}</Button></li>)}</ul>
            )}
            {view?.notice && <MessageBar intent="info"><MessageBarBody>{view.notice}</MessageBarBody></MessageBar>}
            <div className="rx-chatlog" role="log" aria-label={S.chatLog}>
              {view?.messages.map((m) => m.role === 'tool' ? (
                <details key={m.id} className="rx-chattool" data-failed={m.failed || undefined}>
                  <summary>{m.text}</summary>
                  {m.result && <pre>{m.result}</pre>}
                </details>
              ) : (
                <div key={m.id} className="rx-chatmsg" data-role={m.role} data-streaming={m.streaming || undefined}>
                  <span className="rx-m">{m.role === 'owner' ? S.chatYou : S.chatAgent}</span>
                  {m.role === 'agent' ? <Markdown text={m.text} open={open} /> : <p>{m.text}</p>}
                </div>
              ))}
              {view?.pending.map((p) => (
                // A permission prompt is a question of the one decision panel. @req FR:reactor/decisions/structured.actions.chat
                <div key={p.id} className="rx-chatperm" role="group" aria-label={t('chatPermAria', { tool: p.tool })}>
                  <DecisionsProvider post={async () => ({})} act={async (set, answers) => { try { await host.answer(view.chatId, p.id, permAnswer(set, answers)); return undefined; } catch (e) { return e instanceof Error ? e.message : String(e); } }}>
                    <DecisionPanel set={permSet(p)} open={open} prKey={view.chatId} idPrefix={`chat-${p.id}`} />
                  </DecisionsProvider>
                </div>
              ))}
              {view?.queued.map((q, i) => <div key={`q${i}`} className="rx-chatmsg" data-role="owner" data-queued><span className="rx-m">{S.chatQueued}</span><p>{q}</p></div>)}
              {turn && !view?.pending.length && <Spinner size="tiny" label={S.chatWorking} />}
              <div ref={end} />
            </div>
            {busy && <MessageBar intent="warning"><MessageBarBody>{t('chatRunning', { action: view?.busyBy?.action ?? '' })}</MessageBarBody></MessageBar>}
            {shown && (
              <MessageBar intent="error" role="alert"><MessageBarBody>{shown.text}{shown.next && <> <Button size="small" appearance="transparent" onClick={() => next(shown.next!)}>{shown.next}</Button></>}</MessageBarBody></MessageBar>
            )}
            {hints.length > 0 && <ul className="rx-chathints" aria-label={S.chatCommands}>{hints.map((c) => <li key={c}><Button size="small" appearance="subtle" onClick={() => setText(`/${c} `)}>{`/${c}`}</Button></li>)}</ul>}
            {files.length > 0 && <ul className="rx-chatfiles">{files.map((f, i) => <li key={`${f.name}${i}`}>{f.name} <Button size="small" appearance="transparent" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>{S.chatRemove}</Button></li>)}</ul>}
            <div className="rx-chatbar">
              <Textarea aria-label={S.chatMessage} placeholder={S.chatPlaceholder} value={text} disabled={!view} resize="vertical"
                onChange={(_, d) => setText(d.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(false); } }} />
              <label className="rx-chatattach">
                <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden aria-label={S.chatAttach} onChange={(e) => { const f = e.target.files?.[0]; if (f) setFiles((x) => [...x, f]); e.target.value = ''; }} />
                <span className="rx-chatattachbtn">{S.chatAttach}</span>
              </label>
              {turn && <Button icon={<Stop16Filled aria-hidden />} onClick={() => view && void host.interrupt(view.chatId)}>{S.chatStop}</Button>}
              {busy
                ? <Button appearance="primary" disabled={!text.trim()} onClick={() => void send(true)}>{S.chatStopRunSend}</Button>
                : <Button appearance="primary" disabled={!view || (!text.trim() && !files.length)} onClick={() => void send(false)}>{S.chatSend}</Button>}
            </div>
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
