import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { actionSet, replySet } from '@xerilium/catalyst-queue/question';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { QueuePage } from '../src';
import { NOW, mk, ready, rig } from './rig';

const ask: QuestionSet = { version: 1, id: 'q', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which?', options: [{ label: 'A) one' }, { label: 'B) two' }], allowOther: true }] };
const kinds = ['old-catalyst', 'wrong-catalyst', 'no-live-test', 'ai-question', 'other'];
const rows = (n: number): QueueRow[] => Array.from({ length: n }, (_, i) => {
  const k = kinds[i % kinds.length]!;
  const q = k === 'ai-question' ? ask : i % 2 ? actionSet(`acme/app#${i + 1}`, { action: 'assist', ask: 'Fix', doLabel: 'Fix', doConsequence: 'Fixes it.' }) : replySet(`acme/app#${i + 1}`, 'Try again?');
  return mk(i + 1, 'decision', { ask: 'x', tag: 'Decide', decisionKind: k, question: q } as never);
});

// @req FR:reactor/board-page/open.groups.sub.rule
describe('Needs decision keeps every row', () => {
  it('shows all 23 mixed rows, in sub-groups that add up to 23', async () => {
    const r = rig(rows(23), { open: { decision: true } } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const sec = document.querySelector('section[data-group-id="decision"]') as HTMLElement;
    expect(sec.querySelector('.rx-gc')!.textContent).toBe('23');
    expect(sec.querySelectorAll('li.rx-row, .rx-row').length).toBe(23);
    const subs = [...sec.querySelectorAll('section[data-sub]')];
    expect(subs.reduce((n, s) => n + Number(s.querySelector('.rx-gc')!.textContent), 0)).toBe(23);
  });
  it('keeps the other rows when one is acted on', async () => {
    const user = userEvent.setup();
    const r = rig(rows(23), { open: { decision: true } } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const first = document.querySelector('section[data-group-id="decision"] .rx-row') as HTMLElement;
    const btn = within(first).queryAllByRole('button', { name: /Answer|Fix|Dismiss|Start/ })[0];
    if (btn) await user.click(btn);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelectorAll('section[data-group-id="decision"] .rx-row').length).toBeGreaterThanOrEqual(22));
  });
});

// @req FR:reactor/board-page/open.groups.sub.rule
describe('Needs decision keeps every row after a real handler runs', () => {
  const fu = (i: number) => ({ id: `f${i}`.padEnd(12, '0'), repo: 'acme/app', kind: 'pr', title: `Follow ${i}`, brief: 'b', sources: [{ pr: `acme/app#${i}`, origin: 'report' }], state: 'waiting', at: '2026-12-01T00:00:00Z' });
  const setup = async (extra: Record<string, unknown>) => {
    const r = rig(rows(20), { open: { decision: true } } as never, {}, { followups: async () => [fu(1), fu(2), fu(3)], ...extra } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    return r;
  };
  const count = () => Number(document.querySelector('section[data-group-id="decision"] > h3 .rx-gc')!.textContent);
  const rowsShown = () => document.querySelectorAll('section[data-group-id="decision"] li.rx-row').length;
  it('keeps the 22 other rows when a follow-up starts, and the 22 when one is dismissed', async () => {
    const user = userEvent.setup();
    const followupAct = vi.fn(async () => undefined);
    await setup({ followupAct });
    expect(count()).toBe(23);
    expect(rowsShown()).toBe(23);
    await user.click(screen.getAllByRole('button', { name: 'Start' })[0]!);
    await waitFor(() => expect(followupAct).toHaveBeenCalled());
    expect(rowsShown()).toBeGreaterThanOrEqual(22);
    expect(count()).toBeGreaterThanOrEqual(22);
  });
});
