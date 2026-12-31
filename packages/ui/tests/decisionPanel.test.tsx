import { S } from '../src/strings';
import { fireEvent, render, screen, within } from '@testing-library/react';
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
  // @req FR:reactor/decisions/panel.options.none
  // @req FR:reactor/decisions/use.aria
  it('shows the full question, option cards, the recommended mark as text, and preselects nothing', () => {
    setup();
    expect(screen.getByText('Which side wins for the whole branch?')).toBeInTheDocument();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText(/Drops the older file/)).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(4);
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
    // One short line shows; the rest is folded. @req FR:reactor/decisions/card.shape
    await user.click(screen.getByRole('button', { name: 'More context' }));
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('point 20')).toBeInTheDocument();
  });
  // @req FR:reactor/decisions/submit.@http.answer
  // @req FR:reactor/decisions/panel.options.note
  it('keeps Submit off until a question is answered, then posts the answer with the choice, Other, and note', async () => {
    const { user, post } = setup();
    const submit = screen.getByRole('button', { name: 'Submit answer' });
    await user.click(submit);
    expect(post).not.toHaveBeenCalledWith('/api/decisions/q1/answer', expect.anything());
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.click(screen.getByRole('button', { name: 'Add a note' }));
    await user.type(screen.getByLabelText('Note (optional)'), 'thanks');
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: ['Collapse'], note: 'thanks' }] });
  });
  // @req FR:reactor/decisions/panel.options.other
  it('counts a written Other answer', async () => {
    const { user, post } = setup();
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    await user.type(screen.getByRole('textbox', { name: /^Other/ }), 'my way');
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: [], other: 'my way' }] });
  });
  // @req FR:reactor/decisions/use.keys.safe
  // @req FR:reactor/decisions/panel.discuss
  it('takes no digit or letter, submits with Ctrl+Enter, and starts Discuss from its button', async () => {
    const discuss = vi.fn();
    const { user, post } = setup(set(), vi.fn(async () => ({})), discuss);
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.keyboard('2d');
    expect(screen.getByRole('radio', { name: /Collapse/ })).toBeChecked();
    expect(discuss).not.toHaveBeenCalled();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: ['Collapse'] }] });
    await user.click(screen.getByRole('button', { name: S.dqDiscuss }));
    expect(discuss).toHaveBeenCalledWith('o/r#1', discussDraft(set()));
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
    // The Submit button stays on, so the owner tries again from it.
    expect(screen.getByRole('button', { name: 'Submit answer' })).toBeEnabled();
  });
  // @req FR:reactor/decisions/panel.progress
  // @req FR:reactor/decisions/panel.review
  it('steps through several questions and shows the count', async () => {
    const s = set(); s.questions.push({ id: 'b', header: 'Tests', question: 'Run the tests?', options: [{ label: 'Yes' }, { label: 'No' }], allowOther: false });
    const { user } = setup(s);
    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Question 2 of 2')).toBeInTheDocument();
    // The answered question folds into a summary with its answer.
    expect(within(screen.getByRole('list', { name: 'Answered questions' })).getByText('Collapse', { exact: false })).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/dismiss', {});
  });
});

describe('shared answer state and keys', () => {
  const two = () => { const s = set(); s.questions.push({ id: 'b', header: 'Tests', question: 'Run the tests?', options: [{ label: 'Yes' }, { label: 'No' }], allowOther: false }); return s; };
  // @req FR:reactor/decisions/draft.restore
  it('reopens a set with its draft: the choice, the Other text, and the note come back after a restart', () => {
    const s = set({ draft: [{ question: 'a', options: ['Keep both'], other: 'with a flag', note: 'ask later' }] });
    render(<DecisionsProvider post={vi.fn(async () => ({}))}><DecisionPanel set={s} open={open} prKey="o/r#1" /></DecisionsProvider>);
    expect(screen.getByRole('radio', { name: /Keep both/ })).toBeChecked();
    expect(screen.getByRole('textbox', { name: /^Other/ })).toHaveValue('with a flag');
    expect(screen.getByLabelText(/Note/)).toHaveValue('ask later');
  });
  // @req FR:reactor/decisions/panel.where.sync
  it('shows a choice made in the row at once in the strip, because both read one answer state', async () => {
    const user = userEvent.setup();
    render(<DecisionsProvider post={vi.fn(async () => ({}))}><DecisionPanel set={set()} open={open} prKey="o/r#1" idPrefix="row" /><DecisionPanel set={set()} open={open} prKey="o/r#1" idPrefix="strip" /></DecisionsProvider>);
    await user.click(screen.getAllByRole('radio', { name: /Collapse/ })[0]!);
    const boxes = screen.getAllByRole('radio', { name: /Collapse/ });
    expect(boxes).toHaveLength(2);
    for (const b of boxes) expect(b).toBeChecked();
  });
  // @req FR:reactor/decisions/panel.discuss.back
  it('keeps every choice and note while the panel is away for the chat, and shows them again on return', async () => {
    const user = userEvent.setup();
    const tree = (on: boolean) => <DecisionsProvider post={vi.fn(async () => ({}))}>{on ? <DecisionPanel set={set()} open={open} prKey="o/r#1" /> : <p>chat</p>}</DecisionsProvider>;
    const { rerender } = render(tree(true));
    await user.click(screen.getByRole('radio', { name: /By hand/ }));
    await user.click(screen.getByRole('button', { name: 'Add a note' }));
    await user.type(screen.getByLabelText(/Note/), 'later');
    rerender(tree(false));
    expect(screen.queryByRole('radio')).toBeNull();
    rerender(tree(true));
    expect(screen.getByRole('radio', { name: /By hand/ })).toBeChecked();
    expect(screen.getByLabelText(/Note/)).toHaveValue('later');
  });
  // @req FR:reactor/decisions/use.keys.arrows
  it('takes no [ or ] to move between the questions of a set', async () => {
    const user = userEvent.setup();
    render(<DecisionsProvider post={vi.fn(async () => ({}))}><DecisionPanel set={two()} open={open} prKey="o/r#1" /></DecisionsProvider>);
    fireEvent.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.keyboard(']');
    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
  });
  // @req FR:reactor/decisions/use.keys.submit
  it('submits on Ctrl+Enter only when every question is answered', async () => {
    const user = userEvent.setup();
    const post = vi.fn(async () => ({}));
    render(<DecisionsProvider post={post}><DecisionPanel set={set()} open={open} prKey="o/r#1" /></DecisionsProvider>);
    screen.getAllByRole('radio')[0]!.focus();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(post).not.toHaveBeenCalled();
    await user.click(screen.getByRole('radio', { name: /Collapse/ }));
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: ['Collapse'] }] });
  });
});

// @req FR:reactor/decisions/panel.where.row
// @req FR:reactor/decisions/panel.where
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
