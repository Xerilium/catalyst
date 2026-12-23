/**
 * Turns SDK messages, live or from a saved transcript, into the lines of a chat.
 * @req FR:reactor/chat/parity.history
 * @req FR:reactor/chat/parity.stream
 */
import type { ChatMessage, SdkMessage } from './types';

const MAX_RESULT = 2000;

/** The target of a tool call in a few words: its file, pattern, address, or first command line. */
export function targetOf(input: unknown): string | undefined {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const v = [i.file_path, i.notebook_path, i.path, i.pattern, i.url, i.command, i.description].find((x) => typeof x === 'string') as string | undefined;
  return v ? v.split('\n')[0]!.slice(0, 160) : undefined;
}

const flat = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('') : '');

/**
 * Adds the lines of one SDK message to a list. A tool result joins the tool line it answers.
 * `at` makes the ids; a live agent message replaces `drop` first.
 */
export function absorb(list: ChatMessage[], m: SdkMessage): void {
  const msg = m.message as { content?: unknown } | undefined;
  const uuid = typeof m.uuid === 'string' ? m.uuid : `m${list.length}`;
  const content = msg?.content;
  if (m.type === 'user') {
    if (typeof content === 'string') { if (content.trim()) list.push({ id: uuid, role: 'owner', text: content }); return; }
    if (!Array.isArray(content)) return;
    const texts: string[] = [];
    for (const b of content as Record<string, unknown>[]) {
      if (b.type === 'tool_result') {
        const tool = list.find((x) => x.tool?.id === b.tool_use_id);
        if (tool) { tool.result = flat(b.content).slice(0, MAX_RESULT); if (b.is_error === true) tool.failed = true; }
      } else if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
    }
    if (texts.join('').trim()) list.push({ id: uuid, role: 'owner', text: texts.join('\n') });
    return;
  }
  if (m.type === 'assistant' && Array.isArray(content)) {
    (content as Record<string, unknown>[]).forEach((b, i) => {
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) list.push({ id: `${uuid}:${i}`, role: 'agent', text: b.text });
      else if (b.type === 'tool_use' && typeof b.name === 'string') {
        const target = targetOf(b.input);
        list.push({ id: `${uuid}:${i}`, role: 'tool', text: [b.name, target].filter(Boolean).join(' '), tool: { name: b.name, ...(target ? { target } : {}), ...(typeof b.id === 'string' ? { id: b.id } : {}) } });
      }
    });
  }
}

/** The lines of a saved transcript, oldest first. */
export function fromTranscript(msgs: SdkMessage[]): ChatMessage[] {
  const list: ChatMessage[] = [];
  for (const m of msgs) absorb(list, m);
  return list;
}
