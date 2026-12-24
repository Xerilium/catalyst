import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { actionSet, replySet } from '@xerilium/catalyst-queue/question';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { DECISION_SUBS, decisionKind, subgroups } from '../src/board';
import { QueuePage } from '../src';
import { NOW, mk, ready, rig } from './rig';

const ask: QuestionSet = { version: 1, id: 'q', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which?', options: [{ label: 'A) one' }, { label: 'B) two' }], allowOther: true }] };
const row = (n: number, q?: QuestionSet, extra: Partial<QueueRow> = {}) => mk(n, 'decision', { ask: 'x', tag: 'Decide', ...(q ? { question: q } : {}) }, extra);
const rows = {
  question: row(1, ask),
  approval: row(2, actionSet('acme/app#2', { action: 'assist', ask: 'Fix it', doLabel: 'Fix', doConsequence: 'Fixes it.' })),
  escalation: row(3, replySet('acme/app#3', 'Try again?')),
  bare: row(4),
  followup: { ...row(5), followup: { id: 'f1' } } as unknown as QueueRow,
};

// @req FR:reactor/board-page/open.groups.sub.rule
describe('the sub-group rule', () => {
  const by = (x: string) => (r: { k?: string }) => r.k && r.k === x ? r.k : r.k;
  it('puts rows in sub-groups only when two or more are not empty, in the given order', () => {
    const r = [{ k: 'b' }, { k: 'a' }, { k: 'b' }];
    expect(subgroups(r, ['a', 'b', 'c'], (x) => x.k)!.map((s) => [s.id, s.rows.length])).toEqual([['a', 1], ['b', 2]]);
  });
  it('keeps one non-empty sub-group flat, with no header', () => {
    expect(subgroups([{ k: 'b' }, { k: 'b' }], ['a', 'b'], (x) => x.k)).toBeUndefined();
    expect(subgroups([{}, {}], ['a', 'b'], (x: { k?: string }) => x.k)).toBeUndefined();
    void by;
  });
  it('fails when a row sits loose beside the sub-groups', () => {
    expect(() => subgroups([{ k: 'a' }, { k: 'b' }, {}], ['a', 'b'], (x: { k?: string }) => x.k)).toThrow(/loose/);
    expect(() => subgroups([{ k: 'z' }, { k: 'a' }], ['a', 'b'], (x) => x.k)).toThrow(/loose/);
  });
  it('gives every kind of Needs decision a home', () => {
    expect(DECISION_SUBS).toEqual(['questions', 'approvals', 'followups', 'escalations']);
    expect(Object.values(rows).map((r) => decisionKind(r))).toEqual(['questions', 'approvals', 'escalations', 'escalations', 'followups']);
  });
});

describe('Needs decision on the board', () => {
  const show = async (rs: QueueRow[]) => { const r = rig(rs, { open: { decision: true } } as never); render(<QueuePage host={r.h} now={() => NOW} />); await ready(); };
  it('shows one sub-group header for each kind that has rows, and each collapses', async () => {
    const user = userEvent.setup();
    await show([rows.question, rows.approval, rows.escalation]);
    const sec = document.querySelector('section[data-group-id="decision"]') as HTMLElement;
    const heads = [...sec.querySelectorAll('section[data-sub] h4')].map((h) => h.textContent);
    expect(heads).toEqual([expect.stringContaining('Questions'), expect.stringContaining('Approvals'), expect.stringContaining('Needs your help')]);
    expect(sec.querySelectorAll('section[data-sub]')).toHaveLength(3);
    const first = within(sec).getByRole('button', { name: /Questions/ });
    await user.click(first);
    await waitFor(() => expect(first).toHaveAttribute('aria-expanded', 'false'));
  });
  it('shows flat rows, with no sub-group header, when only one kind has rows', async () => {
    await show([rows.question, row(6, ask)]);
    const sec = document.querySelector('section[data-group-id="decision"]') as HTMLElement;
    expect(sec.querySelectorAll('section[data-sub]')).toHaveLength(0);
    expect(within(sec).getAllByRole('listitem').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('button', { name: /^Questions/ })).toBeNull();
  });
});
