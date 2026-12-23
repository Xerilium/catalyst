import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { DecisionPanel, DecisionsProvider, discussDraft } from '../src/decisionPanel';

const long = Array.from({ length: 20 }, (_, i) => `- point ${i + 1}`).join('\n');
const set = (more: Partial<QuestionSet> = {}): QuestionSet => ({
  version: 1, id: 'q1', summary: 'Which side wins?', state: 'open',
  questions: [{ id: 'a', header: 'Side', question: 'Which side wins for the whole branch?', context: `Context with **bold** and a [link](https://x.dev/a).\n${long}`, links: [{ label: 'Docs', url: 'https://docs.dev/x' }],
    options: [{ label: 'Collapse', description: 'One file.', consequence: 'Drops the older file.' }, { label: 'Keep both', recommended: true, description: 'Safe.' }, { label: 'By hand' }], allowOther: true }],
  ...more,
});
const open = vi.fn();
const setup = (s = set(), post = vi.fn(async () => ({})), discuss?: (k: string, d: string) => void) => {
  const user = userEvent.setup();
  const ui = render(<DecisionsProvider post={post} {...(discuss ? { discuss } : {})}><DecisionPanel set={s} open={open} prKey="o/r#1" /></DecisionsProvider>);
  return { user, post, ...ui };
};

// @req FR:reactor/decisions/panel.options
describe('decision panel', () => {
  it('shows the full question, option cards, the recommended mark as text, and preselects nothing', () => {
    setup();
    expect(screen.getByText('Which side wins for the whole branch?')).toBeInTheDocument();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText(/Drops the older file/)).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked();
    expect(screen.getByRole('radiogroup')).toBeInTheDocument();
    // @req FR:reactor/decisions/panel.content.markdown
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByText('docs.dev', { exact: false })).toBeInTheDocument();
  });
  // @req FR:reactor/decisions/panel.content.long
  it('cuts a long context after 12 lines and shows the rest on Show more', async () => {
    const { user } = setup();
    expect(screen.queryByText('point 20')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('point 20')).toBeInTheDocument();
  });
  // @req FR:reactor/decisions/submit.@http.answer
  it('keeps Submit off until a question is answered, then posts the answer with the choice, Other, and note', async () => {
    const { user, post } = setup();
    const submit = screen.getByRole('button', { name: 'Submit answer' });
    await user.click(submit);
    expect(post).not.toHaveBeenCalledWith('/api/decisions/q1/answer', expect.anything());
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.type(screen.getByLabelText('Note (optional)'), 'thanks');
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: ['Collapse'], note: 'thanks' }] });
  });
  // @req FR:reactor/decisions/panel.options.other
  it('counts a written Other answer', async () => {
    const { user, post } = setup();
    await user.type(screen.getByLabelText('Other'), 'my way');
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: [], other: 'my way' }] });
  });
  // @req FR:reactor/decisions/use.keys
  it('chooses by digit, submits with Ctrl+Enter, and starts Discuss with d', async () => {
    const discuss = vi.fn();
    const { user, post, container } = setup(set(), vi.fn(async () => ({})), discuss);
    const panel = container.querySelector('section')!;
    panel.focus();
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.keyboard('2');
    expect(screen.getByRole('radio', { name: /Keep both/ })).toBeChecked();
    await user.keyboard('d');
    expect(discuss).toHaveBeenCalledWith('o/r#1', discussDraft(set()));
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: ['Keep both'] }] });
  });
  // @req FR:reactor/decisions/panel.options.multi
  it('takes many options for a multi-select question', async () => {
    const s = set(); s.questions[0]!.multiSelect = true;
    const { user, post } = setup(s);
    await user.click(screen.getByRole('checkbox', { name: /Collapse/ }));
    await user.click(screen.getByRole('checkbox', { name: /By hand/ }));
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: ['Collapse', 'By hand'] }] });
  });
  // @req FR:reactor/decisions/draft.save
  it('saves a draft 400 ms after a change', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user, post } = setup();
    await user.click(screen.getByRole('radio', { name: /By hand/ }));
    await vi.advanceTimersByTimeAsync(450);
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/draft', { answers: [{ question: 'a', options: ['By hand'] }] });
    vi.useRealTimers();
  });
  // @req FR:reactor/decisions/submit.comment.fail
  it('shows the plain cause and keeps the choice when the post fails', async () => {
    const post = vi.fn(async (p: string) => { if (p.endsWith('/answer')) throw new Error('Reactor could not post the answer: gh down'); return {}; });
    const { user } = setup(set(), post);
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(await screen.findByText(/gh down/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Collapse/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
  // @req FR:reactor/decisions/panel.progress
  it('steps through several questions and shows the count', async () => {
    const s = set(); s.questions.push({ id: 'b', header: 'Tests', question: 'Run the tests?', options: [{ label: 'Yes' }, { label: 'No' }], allowOther: false });
    const { user } = setup(s);
    expect(screen.getByRole('list', { name: '0 of 2 answered' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    expect(screen.getByRole('list', { name: '1 of 2 answered' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Tests/ }));
    await user.click(screen.getByRole('radio', { name: 'Yes' }));
    await user.click(screen.getByRole('button', { name: 'Review answers' }));
    expect(within(screen.getByRole('list', { name: 'Review answers' })).getByText('Collapse', { exact: false })).toBeInTheDocument();
  });
  // @req FR:reactor/decisions/panel.answered
  it('shows an answered set read-only with its comment link', () => {
    setup(set({ state: 'answered', answeredAt: '2026-12-23T10:00:00Z', commentUrl: 'https://github.com/o/r/pull/1', draft: [{ question: 'a', options: ['Collapse'] }] }));
    expect(screen.getByText(/Answered\./)).toBeInTheDocument();
    expect(screen.getByText('Collapse', { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit answer' })).toBeNull();
  });
  // @req FR:reactor/decisions/stale.panel
  it('says a stale question changed and offers Answer anyway', async () => {
    const { user, post } = setup(set({ state: 'stale' }));
    expect(screen.getByText('This PR changed since the AI asked.')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.click(screen.getByRole('button', { name: 'Answer anyway' }));
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: ['Collapse'] }], stale: true });
  });
  // @req FR:reactor/decisions/panel.dismiss
  it('asks once before it dismisses', async () => {
    const { user, post } = setup();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(post).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Close it' }));
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/dismiss', {});
  });
});

// @req FR:reactor/decisions/panel.where.row
describe('row details', () => {
  it('replaces the context, problem, and proposal fields with the panel', async () => {
    const { Details } = await import('../src/rows');
    const row = { repo: 'o/r', number: 1, title: 't', url: 'u', detail: { question: set(), context: 'OLD CONTEXT', problem: 'OLD PROBLEM', proposal: 'OLD PROPOSAL' } } as never;
    render(<DecisionsProvider post={vi.fn(async () => ({}))}><Details row={row} group="decision" now={0} saved={{ actions: {}, comments: {} } as never} open={open} /></DecisionsProvider>);
    expect(screen.getByText('Which side wins for the whole branch?')).toBeInTheDocument();
    expect(screen.queryByText('OLD CONTEXT')).toBeNull();
    expect(screen.queryByText('OLD PROBLEM')).toBeNull();
  });
});
