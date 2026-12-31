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

/** What each action did, and what it says when it could not. @req FR:reactor/chat/activity.voice */
const WHAT: Record<string, [string, string]> = {
  done: ['Marked done', 'mark it done'], review: ['Requested a review', 'request a review'], snooze: ['Snoozed', 'snooze it'], approve: ['Approved', 'approve it'],
  ready: ['Took it out of draft', 'take it out of draft'], autopilot: ['Turned on Autopilot', 'turn on Autopilot'], 'assign-me': ['Assigned it to you', 'assign it to you'],
  'hand-off': ['Assigned it to someone else', 'assign it'], 'assign-back': ['Assigned it back to you', 'assign it back to you'], sweep: ['Requested a sweep', 'request a sweep'], live: ['Flagged for a live test', 'flag it for a live test'],
  pin: ['Pinned', 'pin it'], 'run-now': ['Started it now', 'start it'], 're-request-review': ['Asked for review again', 'ask for review again'], 'request-changes': ['Requested changes', 'request changes'],
  refresh: ['Refreshed', 'refresh it'], blocker: ['Flagged as a blocker', 'flag it as a blocker'], priority: ['Flagged as priority', 'flag it as priority'], stretch: ['Flagged as a stretch goal', 'flag it as a stretch goal'],
  assist: ['Asked for help on it', 'ask for help on it'], loop: ['Requested a PR loop', 'request a PR loop'], 'loop-autopilot': ['Requested a PR loop, then Autopilot', 'request a PR loop'],
  milestone: ['Changed the milestone', 'change the milestone'], 'blocked-by': ['Changed what blocks it', 'change what blocks it'], blocks: ['Changed what it blocks', 'change what it blocks'],
};
const said = (action: string, ok: boolean): string => { const w = WHAT[action]; return w ? (ok ? w[0] : `Couldn't ${w[1]}`) : ok ? 'Saved your request' : "Couldn't save your request"; };

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The same actions, with each click written to History as done or failed with its cause.
 * @req FR:reactor/sweep-driver/context.history.complete
 */
export function withHistory(actions: Actions, h: History): Actions {
  const clicked = async <T>(key: string, action: string, run: () => Promise<T>): Promise<T> => {
    const end = h.begin();
    try {
      const r = await run();
      h.record({ key, kind: 'action', action, what: said(action, true), outcome: 'done' });
      return r;
    } catch (e) {
      h.record({ key, kind: 'action', action, what: said(action, false), outcome: 'failed', cause: why(e) });
      throw e;
    } finally { end(); }
  };
  return {
    ...actions,
    // @req FR:reactor/actions/milestone.history
    ...(actions.setMilestone ? { setMilestone: (key: string, body: unknown) => clicked(key, 'milestone', () => actions.setMilestone!(key, body)) } : {}),
    // @req FR:reactor/actions/blocks.history
    ...(actions.setBlocks ? { setBlocks: (key: string, body: unknown, way?: BlockWay) => clicked(key, way === 'blockedBy' ? 'blocked-by' : 'blocks', () => actions.setBlocks!(key, body, way)) } : {}),
    async act(key, body) {
      const kind = String((body as { kind?: unknown } | undefined)?.kind ?? 'action');
      const end = h.begin();
      try {
        const r = await actions.act(key, body);
        h.record({ key, kind: 'action', action: kind, what: (r as { ready?: boolean }).ready ? 'Took it out of draft and turned on Autopilot' : said(kind, true), outcome: 'done' });
        return r;
      } catch (e) {
        h.record({ key, kind: 'action', action: kind, what: said(kind, false), outcome: 'failed', cause: why(e) });
        throw e;
      } finally { end(); }
    },
    // Nothing saved, nothing changed, so nothing to say. @req FR:reactor/chat/activity.feed
    clearAction(key) { const had = actions.get().actions.find((x) => x.key === key); actions.clearAction(key); if (had) h.record({ key, kind: 'action', action: 'clear', what: had.kind === 'snooze' ? 'Ended the snooze' : `Cancelled the queued ${had.kind}`, outcome: 'done' }); },
    setComment(key, body) {
      try { const r = actions.setComment(key, body); h.record({ key, kind: 'action', action: 'comment', what: 'Saved your message for the AI', outcome: 'done' }); return r; }
      catch (e) { h.record({ key, kind: 'action', action: 'comment', what: 'Saved your message for the AI', outcome: 'failed', cause: why(e) }); throw e; }
    },
    clearComment(key) { actions.clearComment(key); h.record({ key, kind: 'action', action: 'comment', what: 'Removed your message for the AI', outcome: 'done' }); },
  };
}
