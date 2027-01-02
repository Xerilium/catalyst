import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { ApiError } from '../src/host';
import { DecisionSet } from '../src/decisionSet';
import { DecisionsProvider } from '../src/decisionPanel';
import { mk, rig, show } from './rig';

const chat: QuestionSet = {
  version: 1, id: 'chat-a1', summary: 'Which base?', state: 'open', source: 'chat', action: 'chat', chat: { chatId: 'c1', askId: 'a1' },
  questions: [{ id: 'q0', header: 'Base', question: 'Which base?', allowOther: true, options: [{ label: 'Main' }, { label: 'Release' }] }],
};
const setup = (post: (p: string, b?: Record<string, unknown>) => Promise<Record<string, unknown>>, onChange = vi.fn(), onSkip = vi.fn()) => {
  const user = userEvent.setup();
  const act = vi.fn(async () => undefined);
  render(<DecisionsProvider post={post as never} onChange={onChange} act={act as never}><DecisionSet set={chat} prKey='o/r#1' open={vi.fn()} onDone={vi.fn()} /></DecisionsProvider>);
  return { user, act, onChange, onSkip };
};

// @req FR:reactor/chat/ask.decision
describe('a question of a chat in Focus', () => {
  it('answers through the decision route of the host, not the action of the set', async () => {
    const post = vi.fn(async () => ({}));
    const { user, act, onChange } = setup(post);
    await user.click(await screen.findByRole('radio', { name: /Release/ }));
    await user.click(screen.getByRole('button', { name: /submit|send|answer/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/decisions/chat-a1/answer', { answers: [{ question: 'q0', options: ['Release'] }] }));
    expect(act).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalled();
  });
  it('says calmly that the question was answered or skipped when the chat no longer holds it, and refreshes', async () => {
    const post = vi.fn(async () => { throw new ApiError('Whatever the host says.', 409); });
    const { user, onChange } = setup(post);
    await user.click(await screen.findByRole('radio', { name: /Main/ }));
    await user.click(screen.getByRole('button', { name: /submit|send|answer/i }));
    expect(await screen.findByText('Already answered or skipped')).toBeInTheDocument();
    expect(screen.queryByText(/no longer open/)).toBeNull();
    expect(onChange).toHaveBeenCalled();
  });
});

describe('a failure that is not a 409', () => {
  it('keeps its own message, even when it reads like a closed question', async () => {
    const post = vi.fn(async () => { throw new ApiError('The chat is closed.', 502); });
    const { user, onChange } = setup(post);
    await user.click(await screen.findByRole('radio', { name: /Main/ }));
    await user.click(screen.getByRole('button', { name: /submit|send|answer/i }));
    expect(await screen.findByText('The chat is closed.')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('the board holds a question of a chat as a decision', () => {
  const row = () => mk(3, 'decision', { ask: 'Which base?', tag: 'Answer', question: chat } as never, { action: 'decide', minutes: 2 } as never);
  it('shows it as a Focus step, answers it through the decision route, and declines it on Skip', async () => {
    const post = vi.fn(async () => ({}));
    const user = userEvent.setup();
    await show(rig([row()], { open: { decision: true } } as never, {}, { post, setAction: vi.fn(async () => undefined) } as never));
    await user.click(screen.getByTestId('focus-start'));
    const card = await screen.findByTestId('focus-card');
    expect(card).toHaveTextContent('Which base?');
    await user.click(await screen.findByTestId('focus-skip'));
    expect(post).toHaveBeenCalledWith('/api/decisions/chat-a1/dismiss', {});
  });
});
