/**
 * The held actions of Focus. They live outside the view, so leaving Focus keeps each hold and its timer.
 * @req FR:reactor/focus/undo.hold
 * @req FR:reactor/focus/undo.hold.keep
 */
import { useEffect, useState } from 'react';
import type { ActionKind, QueueRow } from '@xerilium/catalyst-queue/schema';
import { errorText } from '../errorText';

export const HOLD_MS = 8000;
const MAX_HELD = 5;

export interface HeldAction { key: string; row: QueueRow; label: string; kind: ActionKind; mins: number; /** Runs before the action, such as the post of an answer. A second call after a success does nothing. */ first?: () => Promise<void> }
export type Held = HeldAction & { at: number };
export interface HeldFailure extends HeldAction { message: string }
type Entry = Held & { timer: ReturnType<typeof setTimeout>; send: () => Promise<void> };

function createHolds() {
  let held: readonly Entry[] = [];
  let failed: readonly HeldFailure[] = [];
  const subs = new Set<() => void>();
  const changed = () => { for (const fn of subs) fn(); };
  const fire = ({ timer, send, at: _at, ...action }: Entry) => {
    clearTimeout(timer);
    send().catch((e) => { failed = [...failed, { ...action, message: errorText(e) }]; changed(); });
  };
  /** Takes one entry out of the hold, the newest when no key is given. */
  const take = (key?: string): Entry | undefined => {
    const h = key ? held.find((x) => x.key === key) : held.at(-1);
    if (h) { held = held.filter((x) => x !== h); changed(); }
    return h;
  };
  return {
    subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; },
    held: (): readonly Held[] => held,
    failed: () => failed,
    add(action: HeldAction, send: () => Promise<void>) {
      const timer = setTimeout(() => { const h = take(action.key); if (h) fire(h); }, HOLD_MS);
      held = [...held, { ...action, at: Date.now(), timer, send }];
      // @req FR:reactor/focus/undo.back.many
      if (held.length > MAX_HELD) fire(take(held[0]!.key)!);
      else changed();
    },
    cancel(key?: string): Held | undefined {
      const h = take(key);
      if (h) clearTimeout(h.timer);
      return h;
    },
    /** Sends every held action at once. @req FR:reactor/focus/undo.hold.now */
    flush() {
      const all = held;
      if (!all.length) return;
      held = [];
      all.forEach(fire);
      changed();
    },
    clearFailed() { if (failed.length) { failed = []; changed(); } },
  };
}
export type HoldStore = ReturnType<typeof createHolds>;

/** One store for the life of its owner. A closing window, or the end of the owner, sends what it holds. @req FR:reactor/focus/undo.hold.now */
export function useHoldStore(): HoldStore {
  const [store] = useState(createHolds);
  useEffect(() => {
    window.addEventListener('pagehide', store.flush);
    return () => { window.removeEventListener('pagehide', store.flush); store.flush(); };
  }, [store]);
  return store;
}
