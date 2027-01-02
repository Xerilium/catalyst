/**
 * One session that stays on for the chats: it sends their messages to the sessions of the owner, and it takes the replies.
 * A chat process ends with its turn, so a reply has nowhere to go without it. Claude Code holds a message between a session
 * that bypasses prompts and one that does not, so the relay sets its mode for each send. It takes every reply, and it has no
 * tool but the send, so a message that reaches it can do nothing else.
 * @req FR:reactor/chat/relay
 */
import { RELAY_CALL_WAIT_MS, RELAY_HOLD_WAIT_MS } from '../limits';
import type { AgentSdk, SdkQuery } from './types';

type Mode = 'bypassPermissions' | 'default';
export interface RelayReply { chatId: string; from: string; body: string }
export interface Relay {
  send(chatId: string, to: string, text: string): Promise<{ ok: boolean; message: string }>;
  stop(): void;
}
export interface RelayDeps {
  sdk: AgentSdk;
  cwd: () => string | Promise<string>;
  env?: () => NodeJS.ProcessEnv;
  deliver: (reply: RelayReply) => void;
  log?: (event: string, data: Record<string, unknown>) => void;
}

const attr = (head: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(head)?.[1];

/** A message of another session, as the relay reads it; undefined for any other prompt. */
export function readMessage(prompt: string): { names: string[]; from: string; body: string } | undefined {
  const m = /<cross-session-message\b([^>]*)>\n?([\s\S]*?)<\/cross-session-message>/.exec(prompt);
  if (!m) return undefined;
  const names = ['from-session', 'from-name', 'from'].map((n) => attr(m[1]!, n)).filter((x): x is string => !!x);
  const body = m[2]!.replace(/<artifact-content-authored-by-others\/>[\s\S]*$/, '').trim();
  return { names, from: attr(m[1]!, 'from-name') ?? names[0] ?? 'another session', body };
}

export function createRelay(d: RelayDeps): Relay {
  /** The chat that last wrote to a session, by each name the session goes by. */
  const owners = new Map<string, string>();
  /** The mode that a session took a message in, so the next one goes the same way. */
  const modes = new Map<string, Mode>();
  let query: SdkQuery | undefined;
  let abort: AbortController | undefined;
  let push: ((text: string) => void) | undefined;
  /** The one send that runs. */
  let now: { to: string; text: string; used: boolean; /** The send was made, so the wait for a hold notice starts. */ made: () => void; done: (r: 'sent' | 'held' | 'failed', why?: string) => void } | undefined;
  let last: Promise<unknown> = Promise.resolve();

  const drop = () => { query = undefined; push = undefined; now?.done('failed', 'The relay stopped.'); };

  const heard = (prompt: string): void => {
    const msg = readMessage(prompt);
    if (!msg) {
      if (now?.used && /delivery notice|held (it|the message)|is holding/i.test(prompt)) now.done('held');
      return;
    }
    const chatId = msg.names.map((n) => owners.get(n)).find(Boolean);
    d.log?.('relay.reply', { from: msg.from, chat: chatId ?? 'none' });
    if (chatId) d.deliver({ chatId, from: msg.from, body: msg.body });
  };

  const start = async (mode: Mode): Promise<void> => {
    if (query) return;
    if (!d.sdk.relay) throw new Error('This version of Reactor cannot send to other sessions.');
    const waiting: string[] = [];
    let wake: (() => void) | undefined;
    push = (text) => { waiting.push(text); wake?.(); };
    const ac = (abort = new AbortController());
    async function* input() {
      while (!ac.signal.aborted) {
        const text = waiting.shift();
        if (text === undefined) { await new Promise<void>((r) => { wake = r; ac.signal.addEventListener('abort', () => r(), { once: true }); }); continue; }
        yield { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' };
      }
    }
    const q = d.sdk.relay(input(), {
      mode, cwd: await d.cwd(), abort: ac, ...(d.env ? { env: d.env() } : {}), heard,
      // Only the message that waits goes, word for word, whatever the model asks for.
      gate: (tool) => {
        if (tool !== 'SendMessage' || !now || now.used) return undefined;
        now.used = true;
        now.made();
        return { to: now.to, summary: 'A message from Reactor', message: now.text };
      },
      answered: (result) => { if (/"success"\s*:\s*false/.test(result)) now?.done('failed', /"message"\s*:\s*"([^"]{0,300})/.exec(result)?.[1]); },
    });
    query = q;
    void (async () => { for await (const _ of q) { /* the hooks read it */ } })().catch((e: unknown) => d.log?.('relay.failure', { error: e instanceof Error ? e.message : String(e) })).finally(() => { if (query === q) drop(); });
  };

  const attempt = async (to: string, text: string, mode: Mode): Promise<{ state: 'sent' | 'held' | 'failed'; why?: string }> => {
    await start(mode);
    await query!.setPermissionMode?.(mode);
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (state: 'sent' | 'held' | 'failed', why?: string) => { clearTimeout(timer); now = undefined; resolve({ state, ...(why ? { why } : {}) }); };
      // No hold notice in this time after the send means that the message went.
      const made = () => { clearTimeout(timer); timer = setTimeout(() => done('sent'), RELAY_HOLD_WAIT_MS); };
      now = { to, text, used: false, made, done };
      timer = setTimeout(() => done('failed', 'The relay did not send it.'), RELAY_CALL_WAIT_MS);
      // The gate puts the real words in, so the model never reads them.
      push!(`Call SendMessage now, once, with to=${JSON.stringify(to)} and message="queued". Then reply with one word.`);
    });
  };

  return {
    send(chatId, to, text) {
      const next = last.then(async () => {
        owners.set(to, chatId);
        const first = modes.get(to) ?? 'bypassPermissions';
        let mode: Mode = first;
        let r = await attempt(to, text, mode);
        if (r.state === 'held') { mode = first === 'default' ? 'bypassPermissions' : 'default'; r = await attempt(to, text, mode); }
        d.log?.('relay.send', { to, state: r.state, mode });
        if (r.state === 'sent') { modes.set(to, mode); return { ok: true, message: `Sent to ${to}. Its reply arrives in this chat.` }; }
        return { ok: false, message: r.state === 'held' ? `${to} holds the message until it is approved there.` : `Not sent: ${r.why ?? 'no reason given'}` };
      }).catch((e: unknown) => ({ ok: false, message: `Not sent: ${e instanceof Error ? e.message : String(e)}` }));
      last = next;
      return next;
    },
    stop() { abort?.abort(); drop(); },
  };
}
