import { describe, expect, it, vi } from 'vitest';
import { createHistory, withHistory } from '../src/host/history';
import type { Actions } from '../src/host/actions';

const base = (over: Partial<Actions> = {}): Actions => ({
  get: () => ({ actions: [], comments: [] }) as never,
  act: async () => ({ message: 'ok' }) as never,
  clearAction: () => undefined,
  dropLabel: async () => true,
  ensureLabel: async () => ({ added: true }),
  setComment: () => ({ key: 'o/r#1', text: 't', at: 'x' }),
  clearComment: () => undefined,
  subscribe: () => () => undefined,
  bind: () => undefined,
  collaborators: async () => [],
  botRebase: async () => undefined,
  prInfo: async () => ({ state: 'open', mergeable: 'MERGEABLE' }),
  ...over,
});

describe('history of clicks', () => {
  // @req FR:reactor/sweep-driver/context.history.complete
  it('keeps entries until the sink binds, then sends them in order', () => {
    const h = createHistory();
    h.record({ key: 'o/r#1', kind: 'action', action: 'done', what: 'Mark done', outcome: 'done' });
    const sink = vi.fn();
    h.bind(sink);
    h.record({ key: 'o/r#2', kind: 'action', action: 'snooze', what: 'Snooze', outcome: 'done' });
    expect(sink.mock.calls.map((c) => c[0].key)).toEqual(['o/r#1', 'o/r#2']);
  });
  // @req FR:reactor/sweep-driver/context.history.complete
  it('writes each action as done, or as failed with its cause, and still throws', async () => {
    const h = createHistory();
    const sink = vi.fn();
    h.bind(sink);
    const a = withHistory(base({ act: async (_k, b) => { if ((b as { kind: string }).kind === 'approve') throw new Error('Not allowed.'); return { message: 'ok' } as never; } }), h);
    await a.act('o/r#1', { kind: 'snooze' });
    await expect(a.act('o/r#1', { kind: 'approve' })).rejects.toThrow('Not allowed.');
    await a.act('o/r#1', { kind: 'ready' });
    a.clearAction('o/r#1');
    expect(sink.mock.calls.map((c) => [c[0].action, c[0].outcome, c[0].cause])).toEqual([['snooze', 'done', undefined], ['approve', 'failed', 'Not allowed.'], ['ready', 'done', undefined], ['clear', 'done', undefined]]);
  });
});
