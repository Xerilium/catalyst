/**
 * The history of a PR thread: the saved messages of every local session of the PR as one list in time order, each message once.
 * A resumed or forked session repeats the earlier messages, so a message is known by its id.
 * @req FR:reactor/chat/parity.history.all
 */
import type { SdkMessage } from './types';

export interface SessionMessages { sessionId: string; /** When the session first worked on the PR. */ at: number; messages: SdkMessage[] }

/** The most messages of one thread, so a PR with a very long life stays usable. */
export const MAX_THREAD_MESSAGES = 20_000;

export function mergeSessions(sessions: SessionMessages[]): SdkMessage[] {
  const seen = new Set<string>();
  const all: { m: SdkMessage; t: number; n: number }[] = [];
  for (const s of sessions) {
    // A message with no time of its own stays after the one before it in its session.
    let t = s.at;
    s.messages.forEach((m, i) => {
      const x = m as { uuid?: unknown; timestamp?: unknown; message?: { id?: unknown; content?: unknown } };
      // A line with no id of its own is named by its session, so two sessions never share it.
      const own = typeof x.uuid === 'string' && !/^line\d+$/.test(x.uuid) ? x.uuid : undefined;
      const uuid = own ?? `${s.sessionId}-${i}`;
      // A fork may give an answer a new id of its own; the id of the answer itself stays.
      const answer = typeof x.message?.id === 'string' ? `${x.message.id}\u0000${JSON.stringify(x.message.content)}` : undefined;
      const stamp = typeof x.timestamp === 'string' ? Date.parse(x.timestamp) : NaN;
      if (Number.isFinite(stamp)) t = stamp;
      if (seen.has(uuid) || (answer && seen.has(answer))) return;
      seen.add(uuid);
      if (answer) seen.add(answer);
      all.push({ m: own ? m : { ...m, uuid }, t, n: all.length });
    });
  }
  return all.sort((a, b) => a.t - b.t || a.n - b.n).slice(-MAX_THREAD_MESSAGES).map((x) => x.m);
}
