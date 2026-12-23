import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { DecisionsProvider } from '../src/decisionPanel';
import { DecisionInterview } from '../src/interview';

const q = (id: string, header: string, rec = false) => ({ id, header, question: `Question ${header}?`, context: `Context of ${header}.`, options: [{ label: 'Alpha' }, { label: 'Beta', ...(rec ? { recommended: true } : {}), consequence: 'Safe.' }], allowOther: true });
const one: QuestionSet = { version: 1, id: 's1', summary: 's', state: 'open', questions: [q('a', 'One', true), q('b', 'Two')] };
const two: QuestionSet = { version: 1, id: 's2', summary: 's', state: 'open', questions: [q('c', 'Three')] };
const open = vi.fn();

const setup = (post = vi.fn(async (..._a: unknown[]) => ({})), onClose = vi.fn()) => {
  const user = userEvent.setup();
  render(<DecisionsProvider post={post}><DecisionInterview items={[{ set: one, prKey: 'o/r#1', label: 'FH 1' }, { set: two, prKey: 'o/r#2', label: 'FH 2' }]} open={open} onClose={onClose} /></DecisionsProvider>);
  return { user, post, onClose };
};

// @req FR:reactor/decisions/interview.steps
// @req FR:reactor/decisions/interview.submit
// @req FR:reactor/decisions/interview.all
describe('decision interview', () => {
  it('shows one question at a time with its context and progress, and preselects the recommended option', () => {
    setup();
    const dlg = screen.getByRole('dialog', { name: 'Answer' });
    expect(within(dlg).getByText('1 of 3')).toBeInTheDocument();
    expect(within(dlg).getByText('Question One?')).toBeInTheDocument();
    expect(within(dlg).getByText('Context of One.')).toBeInTheDocument();
    expect(within(dlg).queryByText('Question Two?')).toBeNull();
    expect(within(dlg).getByRole('radio', { name: /Beta/ })).toBeChecked();
    expect(within(dlg).getByRole('radio', { name: /Alpha/ })).not.toBeChecked();
  });
  it('goes Next and Back, keeps the answers, and holds Submit on the last question, with the answers beside it', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('radio', { name: /Alpha/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('radio', { name: /Alpha/ })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('radio', { name: /Beta/ }));
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    const review = screen.getByRole('list', { name: 'Review' });
    expect(within(review).getByText(/Alpha/)).toBeInTheDocument();
    expect(within(review).getByText(/Beta/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
  });
  it('posts one answer for each set, goes on to the next PR, and closes after the last', async () => {
    const { user, post, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('radio', { name: /Alpha/ }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    const answers = post.mock.calls.filter((c) => String(c[0]).endsWith('/answer'));
    expect(answers).toHaveLength(1);
    expect(answers[0]![0]).toBe('/api/decisions/s1/answer');
    expect((answers[0]![1] as { answers: unknown[] }).answers).toEqual([{ question: 'a', options: ['Beta'] }, { question: 'b', options: ['Alpha'] }]);
    expect(await screen.findByText('3 of 3')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('radio', { name: /Beta/ }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(post.mock.calls.filter((c) => String(c[0]).endsWith('/answer'))).toHaveLength(2);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });
  it('is driven by the keyboard: a number picks, Enter goes Next, Escape closes', async () => {
    const { user, onClose } = setup();
    await user.keyboard('1');
    expect(screen.getByRole('radio', { name: /Alpha/ })).toBeChecked();
    await user.keyboard('{Enter}');
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
  it('stays on the review with the error when the post fails, and keeps the answers', async () => {
    const post = vi.fn(async (p: string, ..._r: unknown[]) => { if (p.endsWith('/answer')) throw new Error('GitHub is down'); return {}; });
    const { user } = setup(post);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('radio', { name: /Alpha/ }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText('GitHub is down')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
  });
  // @req FR:reactor/decisions/interview.submit
  it('shows Submit at once for one question, with no count and no Next', () => {
    render(<DecisionsProvider post={vi.fn(async () => ({}))}><DecisionInterview inline items={[{ set: two, prKey: 'o/r#2', label: 'FH 2' }]} open={open} onClose={vi.fn()} /></DecisionsProvider>);
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(screen.queryByText(/of 1/)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
