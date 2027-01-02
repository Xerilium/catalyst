/**
 * The reader of a session transcript for a big or damaged file: it reads the end of the file with async reads, skips what it cannot parse, and gives the loop back between slices.
 * It never throws. A file that is missing, cut, or not text answers no messages.
 * @req FR:reactor/chat/tail.robust
 */
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { SdkMessage } from './types';

/** A transcript over this size reads only its end. */
export const BIG_TRANSCRIPT_BYTES = 4 * 1024 * 1024;
/** The lines parsed before the loop gets a turn. */
const SLICE_LINES = 300;

/** The project folder name of a working folder, as Claude Code writes it. */
const projectOf = (dir: string): string => dir.replace(/[^A-Za-z0-9]/g, '-');

/** The file of a session, or none when the id is not an id. */
export const transcriptFile = (sessionId: string, cwd: string, root: string): string | undefined => (/^[\w-]{8,}$/.test(sessionId) && cwd ? join(root, projectOf(cwd), `${sessionId}.jsonl`) : undefined);

export interface TranscriptRead { messages: SdkMessage[]; /** True when the start of the file was left unread. */ truncated: boolean; /** The lines that were not messages or could not be read. */ skipped: number }

const NONE: TranscriptRead = { messages: [], truncated: false, skipped: 0 };
const yieldLoop = () => new Promise<void>((ok) => setImmediate(ok));

export async function readTranscript(file: string, maxBytes = BIG_TRANSCRIPT_BYTES): Promise<TranscriptRead> {
  let handle;
  try {
    handle = await open(file, 'r');
    const { size, isFile } = await handle.stat().then((s) => ({ size: s.size, isFile: s.isFile() }));
    if (!isFile || size === 0) return NONE;
    const from = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - from);
    // The read is in pieces of 1 MB, so no one call holds the thread pool for long.
    let got = 0;
    while (got < buf.length) {
      const { bytesRead } = await handle.read(buf, got, Math.min(1024 * 1024, buf.length - got), from + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    const text = buf.subarray(0, got).toString('utf8');
    const lines = text.split('\n');
    // The first line of a tail is cut at its start.
    if (from > 0) lines.shift();
    const messages: SdkMessage[] = [];
    let skipped = 0;
    for (let i = 0; i < lines.length; i++) {
      if (i && i % SLICE_LINES === 0) await yieldLoop();
      const l = lines[i]!.trim();
      if (!l) continue;
      try {
        const m = JSON.parse(l) as { type?: unknown; uuid?: unknown; sessionId?: unknown; session_id?: unknown; message?: unknown; isSidechain?: unknown };
        if ((m.type !== 'user' && m.type !== 'assistant') || !m.message || typeof m.message !== 'object' || m.isSidechain === true) { skipped++; continue; }
        messages.push({ type: m.type, uuid: typeof m.uuid === 'string' ? m.uuid : `line${i}`, session_id: String(m.session_id ?? m.sessionId ?? ''), message: m.message, parent_tool_use_id: null } as SdkMessage);
      } catch { skipped++; }
    }
    return { messages, truncated: from > 0, skipped };
  } catch {
    return NONE;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
