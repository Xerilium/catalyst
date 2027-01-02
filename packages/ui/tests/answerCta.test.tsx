import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { mk, rig, show } from './rig';

const opts = [{ label: 'A) one' }, { label: 'B) two', recommended: true }];
const set = (id: string, n = 1): QuestionSet => ({ version: 1, id, summary: 's', state: 'open', questions: Array.from({ length: n }, (_, i) => ({ id: `q${i}`, header: `H${i}`, question: `Which ${id} ${i}?`, options: opts, allowOther: true })) });
const rows = () => [mk(1, 'decision', { ask: 'Pick', tag: 'Decide', question: set('s1', 3) }), mk(2, 'decision', { ask: 'Pick', tag: 'Decide', question: set('s2') }), mk(3, 'decision', { ask: 'No set', tag: 'Decide' })];

// @req FR:reactor/decisions/interview
describe('the Answer button', () => {
  it('replaces the Decide tag on a row with an open question, with the count of its questions', async () => {
    await show(rig(rows(), { open: { decision: true } } as never));
    expect(screen.getByRole('button', { name: 'Answer 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Answer' })).toBeInTheDocument();
    expect(screen.getAllByText('Decide')).toHaveLength(1);
  });
  // @req FR:reactor/decisions/interview.all
  it('opens Focus on one PR from its row, and on the group from the Focus icon of its header', async () => {
    const user = userEvent.setup();
    await show(rig(rows(), { open: { decision: true } } as never));
    await user.click(screen.getByRole('button', { name: 'Answer 3' }));
    expect(within(screen.getByRole('group', { name: 'Answer' })).getByText('Question 1 of 3')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
    // The group header has the Focus icon, which starts Focus on the group.
    await user.click(within(document.querySelector('section[data-group-id="decision"]') as HTMLElement).getByRole('button', { name: 'Focus these' }));
    expect(screen.getByRole('region', { name: 'Focus' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Answer' })).toBeInTheDocument();
  });
  it('posts one comment for a single-question PR from the interview', async () => {
    const user = userEvent.setup();
    const post = vi.fn(async (..._a: unknown[]) => ({}));
    await show(rig(rows(), { open: { decision: true } } as never, {}, { post } as never));
    await user.click(screen.getByRole('button', { name: 'Answer' }));
    await user.click(screen.getAllByRole('radio')[0]!);
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    // Focus holds the answer; a closing window sends it. @req FR:reactor/focus/undo.hold.answer
    fireEvent(window, new Event('pagehide'));
    expect(post.mock.calls.filter((c) => String(c[0]).endsWith('/answer'))).toHaveLength(1);
  });
});
