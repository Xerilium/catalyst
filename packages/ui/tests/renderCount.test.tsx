import { act, render } from '@testing-library/react';
import { Profiler } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { QueuePage } from '../src';
import { list, mk, NOW, ready, rig } from './rig';

/** @req FR:reactor/board-page/state.live.quiet */
describe('a change signal that changes nothing', () => {
  it('re-renders no row, and asks for actions and banners only when they could differ', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => mk(i + 1, 'review'));
    let fire: () => void = () => undefined;
    const actions = vi.fn(async () => ({ pending: [] }));
    const banners = vi.fn(async () => []);
    const r = rig(rows, {}, {}, { subscribe: vi.fn((f: () => void) => { fire = f; return () => undefined; }), actions, banners } as never);
    // The host answers with a new list that is equal, only its `at` is later.
    vi.mocked(r.h.queue).mockImplementation(async () => ({ ...list(rows), at: new Date(Date.now()).toISOString() }));
    const commits = vi.fn();
    render(<Profiler id="p" onRender={commits}><QueuePage host={r.h} now={() => NOW} /></Profiler>);
    await ready();
    await act(async () => { await new Promise((x) => setTimeout(x, 50)); });
    const before = commits.mock.calls.length;
    const acts = actions.mock.calls.length;
    for (let i = 0; i < 3; i++) await act(async () => { fire(); await new Promise((x) => setTimeout(x, 20)); });
    expect(commits.mock.calls.length).toBe(before);
    expect(actions.mock.calls.length).toBeLessThanOrEqual(acts + 1);
  });
  it('still shows a change of a row', async () => {
    const rows = [mk(1, 'review')];
    let fire: () => void = () => undefined;
    const r = rig(rows, {}, {}, { subscribe: vi.fn((f: () => void) => { fire = f; return () => undefined; }) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    vi.mocked(r.h.queue).mockImplementation(async () => list([{ ...rows[0]!, detail: { ...rows[0]!.detail, subject: 'Renamed subject' } }]));
    await act(async () => { fire(); await new Promise((x) => setTimeout(x, 30)); });
    expect(document.body.textContent).toContain('Renamed subject');
  });
});
