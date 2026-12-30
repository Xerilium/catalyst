import type { Actions } from './actions';
import type { HistoryEntry } from './driver/types';
import type { BlockWay } from '@xerilium/catalyst-queue/schema';

/**
 * Where a click or a check with no AI reports to History. Entries wait until the driver binds its sink.
 * @req FR:reactor/sweep-driver/context.history.complete
 */
export interface History {
  record(e: HistoryEntry): void;
  /** Marks a click that takes time as running until the returned function is called. @req FR:reactor/sweep-driver/flyout.quick */
  begin(): () => void;
  /** Sets the sink and sends the entries that waited; `quick` counts the clicks that run. */
  bind(sink: (e: HistoryEntry) => void, quick?: () => () => void): void;
}

const WAIT_MAX = 50;

export function createHistory(): History {
  let sink: ((e: HistoryEntry) => void) | undefined;
  let quick: (() => () => void) | undefined;
  const waiting: HistoryEntry[] = [];
  return {
    record(e) { if (sink) sink(e); else { waiting.push(e); if (waiting.length > WAIT_MAX) waiting.shift(); } },
    begin() { return quick ? quick() : () => undefined; },
    bind(fn, q) { sink = fn; quick = q; for (const e of waiting.splice(0)) fn(e); },
  };
}

/** What each saved action reads as in History. */
const WHAT: Record<string, string> = {
  done: 'Mark done', review: 'Review request', snooze: 'Snooze', approve: 'Approve', ready: 'Take out of draft', autopilot: 'Autopilot label', 'assign-me': 'Assign to me', 'hand-off': 'Hand off', 'assign-back': 'Assign back to me', sweep: 'Sweep request', live: 'Live test flag',
  pin: 'Pin', 'run-now': 'Run now', 're-request-review': 'Review asked again', 'request-changes': 'Request changes',
  refresh: 'Refresh', blocker: 'Blocker flag', priority: 'Priority flag', stretch: 'Stretch flag', assist: 'Assist request', loop: 'Loop request', 'loop-autopilot': 'Loop then Autopilot request',
};

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The same actions, with each click written to History as done or failed with its cause.
 * @req FR:reactor/sweep-driver/context.history.complete
 */
export function withHistory(actions: Actions, h: History): Actions {
  const clicked = async <T>(key: string, action: string, what: string, run: () => Promise<T>): Promise<T> => {
    const end = h.begin();
    try {
      const r = await run();
      h.record({ key, kind: 'action', action, what, outcome: 'done' });
      return r;
    } catch (e) {
      h.record({ key, kind: 'action', action, what, outcome: 'failed', cause: why(e) });
      throw e;
    } finally { end(); }
  };
  return {
    ...actions,
    // @req FR:reactor/actions/milestone.history
    ...(actions.setMilestone ? { setMilestone: (key: string, body: unknown) => clicked(key, 'milestone', 'Milestone change', () => actions.setMilestone!(key, body)) } : {}),
    // @req FR:reactor/actions/blocks.history
    ...(actions.setBlocks ? { setBlocks: (key: string, body: unknown, way?: BlockWay) => clicked(key, way === 'blockedBy' ? 'blocked-by' : 'blocks', way === 'blockedBy' ? 'Blocked by change' : 'Waiting PRs change', () => actions.setBlocks!(key, body, way)) } : {}),
    async act(key, body) {
      const kind = String((body as { kind?: unknown } | undefined)?.kind ?? 'action');
      const what = WHAT[kind] ?? 'Request';
      const end = h.begin();
      try {
        const r = await actions.act(key, body);
        h.record({ key, kind: 'action', action: kind, what: (r as { ready?: boolean }).ready ? 'Take out of draft and Autopilot label' : what, outcome: 'done' });
        return r;
      } catch (e) {
        h.record({ key, kind: 'action', action: kind, what, outcome: 'failed', cause: why(e) });
        throw e;
      } finally { end(); }
    },
    // Nothing saved, nothing changed, so nothing to say. @req FR:reactor/chat/activity.feed
    clearAction(key) { const had = actions.get().actions.some((x) => x.key === key); actions.clearAction(key); if (had) h.record({ key, kind: 'action', action: 'clear', what: 'Cleared the saved action', outcome: 'done' }); },
    setComment(key, body) {
      try { const r = actions.setComment(key, body); h.record({ key, kind: 'action', action: 'comment', what: 'Saved comment', outcome: 'done' }); return r; }
      catch (e) { h.record({ key, kind: 'action', action: 'comment', what: 'Saved comment', outcome: 'failed', cause: why(e) }); throw e; }
    },
    clearComment(key) { actions.clearComment(key); h.record({ key, kind: 'action', action: 'comment', what: 'Cleared the saved comment', outcome: 'done' }); },
  };
}
