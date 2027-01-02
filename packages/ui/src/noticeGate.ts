/**
 * The one gate of the notices that follow an action of the owner.
 * Inside Focus a success is already on the page (the step resolves, the Undo line, the count), so it raises no notice.
 * Outside it, notices of one kind of action within 10 seconds of each other become one notice with the count.
 * A failure always stays a notice of its own, so the tray can group it by cause and show its details.
 * @req FR:reactor/board-page/notify.burst
 */
import { prNoticeKey } from './actionNotice';
import type { NoticeInput } from './notify';
import { t } from './strings';

/** The gap between two actions that still counts as one burst. */
export const BURST_MS = 10_000;

export function createNoticeGate(o: { inFocus: () => boolean; notify: (n: NoticeInput) => void; clear: (key: string) => void; now?: () => number }) {
  const now = o.now ?? Date.now;
  const bursts = new Map<string, { last: number; keys: Set<string> }>();
  /** The rows each burst notice still waits on, by action. */
  const waiting = new Map<string, Set<string>>();
  /** A row whose action ends or fails leaves no progress notice. @req FR:reactor/board-page/notify.pr.replace.settle */
  const settle = (action: string, rowKey: string) => {
    o.clear(prNoticeKey(rowKey));
    const rows = waiting.get(action);
    if (rows?.delete(rowKey) && rows.size === 0) { waiting.delete(action); o.clear(`batch:${action}\ninfo`); }
  };
  return {
    speak({ action, rowKey, input }: { action: string; rowKey: string; input: NoticeInput }): void {
      const failed = input.kind === 'error' || input.kind === 'warning';
      const done = input.kind === 'done';
      if (failed) { settle(action, rowKey); o.notify(input); return; }
      if (o.inFocus()) { if (done) settle(action, rowKey); return; }
      if (done) settle(action, rowKey);
      const id = `${action}\n${done ? 'done' : 'info'}`;
      const at = now();
      const b = bursts.get(id);
      const burst = b && at - b.last <= BURST_MS ? b : { last: at, keys: new Set<string>() };
      burst.last = at;
      burst.keys.add(rowKey);
      bursts.set(id, burst);
      if (burst.keys.size < 2) { o.notify(input); return; }
      for (const k of burst.keys) o.clear(prNoticeKey(k));
      const key = `batch:${id}`;
      if (done) o.clear(`batch:${action}\ninfo`);
      else waiting.set(action, new Set([...(waiting.get(action) ?? []), ...burst.keys]));
      o.notify({ text: t(done ? 'actBatchDone' : 'actBatchInfo', { action, n: burst.keys.size }), kind: done ? 'done' : 'info', key });
    },
  };
}
