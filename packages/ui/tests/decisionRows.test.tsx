import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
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
