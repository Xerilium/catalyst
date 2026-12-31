import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { NotifyProvider, useNotifyApi } from '../src/notify';
import { mk, rig, show } from './rig';
import { rowOf } from './queueRig';

const set = (id: string, n = 1, rec = true) => ({ version: 1, id, summary: 's', state: 'open', questions: Array.from({ length: n }, (_, i) => ({ id: `q${i}`, header: 'H', question: `Which side ${id} ${i}?`, options: [{ label: 'left' }, { label: 'right', recommended: rec }] })) });
const asked = (num: number, id: string, n = 1, rec = true) => mk(num, 'decision', { question: set(id, n, rec) as never }, { action: 'decide', minutes: num });
const focus = async (rows: ReturnType<typeof mk>[], host: object = {}) => {
  const user = userEvent.setup();
  const post = vi.fn(async () => ({}));
  const setAction = vi.fn(async () => undefined);
  await show(rig(rows, { open: { decision: true, approval: true } } as never, {}, { post, setAction, confirm: vi.fn(async () => true), ...host } as never));
  await user.click(screen.getByTestId('focus-start'));
  const dlg = screen.queryByTestId('pre-focus');
  if (dlg) await user.click(within(dlg).getByTestId('pre-start'));
  await screen.findByTestId('focus-card');
  return { user, post, setAction };
};
const answers = (post: ReturnType<typeof vi.fn>) => post.mock.calls.filter((c) => String(c[0]).endsWith('/answer'));
const ctrlEnter = '{Control>}{Enter}{/Control}';

describe('the answer of a question card in Focus', () => {
  // @req FR:reactor/focus/undo.hold.answer
  // @req FR:reactor/focus/keys.accept.mod
  it('sends the recommended answer on Cmd+Enter, and posts nothing until the hold ends', async () => {
    const { user, post } = await focus([asked(1, 's1')]);
    await user.keyboard(ctrlEnter);
    expect(screen.getByTestId('focus-held-undo')).toBeInTheDocument();
    expect(answers(post)).toHaveLength(0);
    await act(async () => { fireEvent(window, new Event('pagehide')); });
    expect(answers(post)).toHaveLength(1);
    expect(answers(post)[0]![1]).toEqual({ answers: [{ question: 'q0', options: ['right'] }] });
  });
  // @req FR:reactor/focus/undo.hold.answer
  it('posts nothing after Undo', async () => {
    const { user, post, setAction } = await focus([asked(1, 's1')]);
    await user.click(screen.getByRole('radio', { name: /right/ }));
    await user.click(screen.getByTestId('focus-submit'));
    await user.click(screen.getByTestId('focus-held-undo'));
    await act(async () => { fireEvent(window, new Event('pagehide')); });
    expect(answers(post)).toHaveLength(0);
    expect(setAction).not.toHaveBeenCalled();
  });
  // @req FR:reactor/focus/keys.accept.mod
  it('sends the recommended option of a decision card on Cmd+Enter', async () => {
    const row = mk(1, 'decision', { decision: { title: 'Which?', questions: [{ question: 'Which base?', context: 'c', options: [{ label: 'Main', recommended: true }, { label: 'Release' }] }] } as never }, { action: 'decide' });
    const { user } = await focus([row]);
    await user.keyboard(ctrlEnter);
    expect(screen.getByTestId('focus-held-undo')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/card.decision.key
  it('starts the next question card at its first question', async () => {
    const { user } = await focus([asked(1, 's1', 2, false), asked(2, 's2', 2, false)]);
    await user.click(screen.getByRole('radio', { name: 'left' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Question 2 of 2')).toBeInTheDocument();
    await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/back.show
  it('writes the word Skip on the Skip control', async () => {
    await focus([asked(1, 's1')]);
    expect(screen.getByTestId('focus-skip')).toHaveTextContent('Skip');
  });
});

describe('the ship track', () => {
  // @req FR:reactor/focus/path.track.a11y
  it('is a labeled group, so its step buttons stay reachable', async () => {
    const ms = { milestone: { name: 'v1.0' } };
    await show(rig([mk(1, 'approval', ms, { action: 'approve' })], { milestones: ['v1.0'], open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined) } as never));
    await userEvent.setup().click(screen.getByTestId('focus-start'));
    const track = await screen.findByTestId('focus-track');
    expect(track).toHaveAttribute('role', 'group');
    expect(track.getAttribute('aria-label')).toBeTruthy();
    expect(within(track).getAllByRole('button')).toHaveLength(1);
  });
});

describe('the arrow keys of the board', () => {
  // @req FR:reactor/board-page/keys.rows.closed
  it('pass the rows of a closed sub-group', async () => {
    const user = userEvent.setup();
    const q = mk(1, 'decision', { question: set('s1') as never });
    const approval = mk(2, 'decision', { question: { ...set('s2'), action: 'assist' } as never });
    const escalation = mk(3, 'decision');
    await show(rig([q, approval, escalation], { openV: 2, open: { decision: true, 'decision-approvals': false } } as never));
    rowOf(1).focus();
    await user.keyboard('{ArrowDown}');
    expect((document.activeElement as HTMLElement).dataset.key).toBe('acme/app#3');
  });
});

// @req FR:reactor/board-page/notify.pr.replace
describe('two notices of one key in one turn', () => {
  it('are one notice', () => {
    let count = -1;
    function Twice() {
      const api = useNotifyApi()!;
      count = api.items.length;
      useEffect(() => { api.push({ text: 'one', kind: 'info', key: 'k' }); api.push({ text: 'two', kind: 'info', key: 'k' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
      return null;
    }
    render(<NotifyProvider><Twice /></NotifyProvider>);
    expect(count).toBe(1);
  });
});
