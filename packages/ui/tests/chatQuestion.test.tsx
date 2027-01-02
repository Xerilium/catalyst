import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { ChatPanel } from '../src/ChatPanel';
import { DecisionsProvider } from '../src/decisionPanel';
import type { ChatView } from '../src/chat';
import './setup';

afterEach(cleanup);
const set: QuestionSet = { version: 1, id: 'q1', summary: 'Which base?', state: 'open', questions: [{ id: 'a', header: 'Base', question: 'Which base?', allowOther: true, options: [{ label: 'Main', recommended: true }, { label: 'Release' }] }] };
const view = { chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [], queued: [], plan: false, commands: [], spawned: [], c: 0 } as unknown as ChatView;

// @req FR:reactor/decisions/card.where
describe('the question of a PR in its chat', () => {
  it('shows the same card and answers it with its Send button', async () => {
    const post = vi.fn(async () => ({}));
    const host = { open: vi.fn(async () => view), stream: vi.fn(() => () => undefined) } as never;
    render(<DecisionsProvider post={post}><ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} question={set} /></DecisionsProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: /Release/ }));
    await user.click(document.querySelector<HTMLElement>('.rx-qc [data-primary]')!);
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith('/api/decisions/q1/answer', { answers: [{ question: 'a', options: ['Release'] }] }));
  });
});
