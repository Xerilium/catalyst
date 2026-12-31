/**
 * Turns SDK messages, live or from a saved transcript, into the lines of a chat.
 * @req FR:reactor/chat/parity.history
 * @req FR:reactor/chat/parity.stream
 */
import type { ChatMessage, ChatSender, SdkMessage } from './types';

const MAX_RESULT = 2000;

/** The target of a tool call in a few words: its file, pattern, address, or first command line. */
export function targetOf(input: unknown): string | undefined {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const v = [i.file_path, i.notebook_path, i.path, i.pattern, i.url, i.command, i.to, i.description].find((x) => typeof x === 'string') as string | undefined;
  return v ? v.split('\n')[0]!.slice(0, 160) : undefined;
}

const AI = /^\s*(?:\[(gemini|copilot|codex|claude)\b[^\]]*\]|<(gemini|copilot|codex|claude)[\s>-])/i;
const OTHER = /^\s*\[([A-Za-z][\w .-]{0,30})\]/;

/**
 * Who wrote a user-side message: the owner, or a sender found in the text (command and skill prompts, sweep prompts, a named AI). Text with no marker is the owner's.
 * @req FR:reactor/chat/who.owner
 * @req FR:reactor/chat/who.automation
 * @req FR:reactor/chat/who.agents
 */
export function senderOf(text: string, m?: Record<string, unknown>): ChatSender {
  const ai = AI.exec(text);
  if (ai) return (ai[1] ?? ai[2])!.toLowerCase() as ChatSender;
  if (/^\s*(\[Reactor\]|Reactor holds )/i.test(text)) return 'reactor';
  if (/^\s*<command-(name|message|args)>/.test(text) || /^\s*\/catalyst:/.test(text) || /^Base directory for this skill:/.test(text)) {
    return /catalyst/i.test(text.slice(0, 400)) || /^Base directory/.test(text) ? 'catalyst' : 'reactor';
  }
  if (OTHER.test(text)) return 'agent';
  if (m?.isMeta === true) return 'catalyst';
  const kind = (m?.origin as { kind?: unknown } | undefined)?.kind;
  if (typeof kind === 'string' && kind !== 'human') return 'agent';
  return 'owner';
}

/** The note Claude Code writes when a step is interrupted; it is noise in the feed. */
// @req FR:reactor/chat/read.noise
const NOISE = /^\s*\[Request interrupted by user[^\]]*\]\s*$/;

const flat = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('') : '');

/**
 * Adds the lines of one SDK message to a list. A tool result joins the tool line it answers.
 * `at` makes the ids; a live agent message replaces `drop` first.
 */
export function absorb(list: ChatMessage[], m: SdkMessage, o: { reactor?: boolean } = {}): void {
  const msg = m.message as { content?: unknown } | undefined;
  const uuid = typeof m.uuid === 'string' ? m.uuid : `m${list.length}`;
  const content = msg?.content;
  const stamp = typeof (m as unknown as { timestamp?: unknown }).timestamp === 'string' ? Date.parse((m as unknown as { timestamp: string }).timestamp) : NaN;
  const at = Number.isFinite(stamp) ? { at: stamp } : {};
  /** A user-side line of text: a command invocation, its skill prompt, or a plain message. A line with no text is dropped. */
  const line = (text: string): void => {
    if (!text.trim() || NOISE.test(text) || /^\s*<(system-reminder|local-command-(stdout|stderr|caveat))>/.test(text)) return;
    // A helper of the run reported back: a step of the run, not a message. @req FR:reactor/chat/who.automation.source
    if (/^\s*<task-notification>/.test(text)) {
      const part = (k: string) => new RegExp(`<${k}>([\\s\\S]*?)</${k}>`).exec(text)?.[1]?.trim() ?? '';
      const summary = part('summary');
      const done = /^Agent "(.*)" (\w+)$/.exec(summary);
      const name = `Helper ${done?.[2] ?? 'finished'}`;
      const target = done?.[1] ?? summary;
      list.push({ id: uuid, role: 'tool', text: [name, target].filter(Boolean).join(': '), tool: { name, target }, result: part('result').slice(0, MAX_RESULT), ...at });
      return;
    }
    const tag = /<command-name>\s*(\/[^<\s]+)\s*<\/command-name>/.exec(text);
    if (tag) {
      let args = (/<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? '').trim();
      let name = tag[1]!;
      // A Catalyst action Reactor ran shows as the exact command it sends: the full name and the PR number, never the alias of the repo. @req FR:reactor/chat/who.command
      const act = o.reactor ? /^\/(?:catalyst:)?(pr-(?:review|sweep|update|loop))$/.exec(name) : null;
      if (act) {
        name = `/catalyst:${act[1]}`;
        const words = args.split(/\s+/).filter(Boolean);
        const n = words.findIndex((w) => /^\d+$/.test(w));
        if (n > 0) args = words.slice(n).join(' ');
      }
      // Reactor launched the run, so the command is its own line; one typed in Claude Desktop is the owner's. @req FR:reactor/chat/who.automation
      list.push({ id: uuid, role: 'owner', from: o.reactor ? 'reactor' : 'owner', text: [name, args].filter(Boolean).join(' '), command: { name, args }, ...at });
      return;
    }
    // The skill prompt that follows a command folds into the line of the command. @req FR:reactor/chat/who.agents
    if (/^Base directory for this skill:/.test(text.trim())) {
      const prev = [...list].reverse().find((x) => x.role !== 'tool');
      if (prev?.command && !prev.expansion) { prev.expansion = text.trim(); return; }
    }
    list.push({ id: uuid, role: 'owner', text, from: senderOf(text, m), ...at });
  };
  if (m.type === 'user') {
    if (typeof content === 'string') { line(content); return; }
    if (!Array.isArray(content)) return;
    const texts: string[] = [];
    for (const b of content as Record<string, unknown>[]) {
      if (b.type === 'tool_result') {
        const tool = list.find((x) => x.tool?.id === b.tool_use_id);
        if (tool) { tool.result = flat(b.content).slice(0, MAX_RESULT); if (b.is_error === true) tool.failed = true; }
      } else if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
    }
    line(texts.join('\n'));
    return;
  }
  if (m.type === 'assistant' && Array.isArray(content)) {
    (content as Record<string, unknown>[]).forEach((b, i) => {
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) list.push({ id: `${uuid}:${i}`, role: 'agent', text: b.text, ...at });
      else if (b.type === 'tool_use' && typeof b.name === 'string') {
        const target = targetOf(b.input);
        list.push({ id: `${uuid}:${i}`, role: 'tool', text: [b.name, target].filter(Boolean).join(' '), tool: { name: b.name, ...(target ? { target } : {}), ...(typeof b.id === 'string' ? { id: b.id } : {}) } });
      }
    });
  }
}

/** The lines of a saved transcript, oldest first. */
export function fromTranscript(msgs: SdkMessage[], o: { reactor?: boolean } = {}): ChatMessage[] {
  const list: ChatMessage[] = [];
  for (const m of msgs) absorb(list, m, o);
  return list;
}
