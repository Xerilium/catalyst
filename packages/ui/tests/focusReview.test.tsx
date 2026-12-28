import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const go = async (rows: ReturnType<typeof mk>[]) => {
  const user = userEvent.setup();
  const setAction = vi.fn(async () => undefined);
  await show(rig(rows, { open: { approval: true } } as never, {}, { setAction } as never));
  await user.click(screen.getByTestId('focus-start'));
  return { user, setAction };
};
const rev = (x: Record<string, unknown> = {}, top: Record<string, unknown> = {}) => mk(1, 'approval', { brief: 'The change is small and tested. It renames one helper.', verdict: 'Safe to approve', concerns: ['Naming in src/a.ts:12', 'No test for src/b.ts:40'], concernsTotal: 2, size: { files: 3, added: 20, deleted: 4 }, ...x } as never, { action: 'approve', minutes: 2, ...top } as never);
const card = () => screen.getByTestId('focus-card');

// @req FR:reactor/focus/review.kind
describe('the review card', () => {
  // @req FR:reactor/focus/review.verdict
  it('has no options and no radio group, and shows the verdict as its heading', async () => {
    await go([rev()]);
    expect(within(card()).queryAllByRole('radio')).toHaveLength(0);
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('The AI recommends approving');
  });
  // @req FR:reactor/focus/review.verdict.words
  it('words each verdict as one line', async () => {
    await go([rev({ verdict: 'Request changes: the API breaks callers' })]);
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('The AI recommends requesting changes');
  });
  // @req FR:reactor/focus/review.brief
  it('shows the brief as the body', async () => {
    await go([rev()]);
    expect(screen.getByTestId('focus-brief')).toHaveTextContent('The change is small and tested.');
  });
  // @req FR:reactor/focus/review.concerns
  // @req FR:reactor/focus/review.concerns.more
  it('lists the top 3 concerns, and says how many more with no control', async () => {
    await go([rev({ concerns: ['One src/a.ts:1', 'Two src/b.ts:2', 'Three src/c.ts:3', 'Four src/d.ts:4', 'Five src/e.ts:5'], concernsTotal: 7 })]);
    const list = screen.getByTestId('focus-concerns');
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(list).toHaveTextContent('Three src/c.ts:3');
    expect(list).not.toHaveTextContent('Four');
    const more = screen.getByTestId('focus-concerns-more');
    expect(more).toHaveTextContent('+4 more concerns');
    expect(more.querySelector('button, a, [role=button]')).toBeNull();
  });
  it('shows no more-count when every concern shows', async () => {
    await go([rev()]);
    expect(screen.queryByTestId('focus-concerns-more')).toBeNull();
  });
  // @req FR:reactor/focus/review.size
  it('shows the size in the status line', async () => {
    await go([rev()]);
    expect(screen.getByTestId('focus-why')).toHaveTextContent('3 files, +20 -4');
  });
  // @req FR:reactor/focus/review.primary
  // @req FR:reactor/focus/card.primary.map
  it('makes the primary button follow the verdict', async () => {
    await go([rev({ verdict: 'Request changes: breaks callers' })]);
    expect(screen.getByTestId('focus-primary')).toHaveTextContent('Request changes');
  });
  // @req FR:reactor/focus/review.primary.exclusive
  it('shows plain Approve and sends only Approve, even when the host lists Autopilot as valid', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user, setAction } = await go([rev({ validActions: ['approve', 'autopilot', 'request-changes'] })]);
    expect(screen.getByTestId('focus-primary')).toHaveTextContent(/^Approve$/);
    await user.click(screen.getByTestId('focus-primary'));
    await user.click(screen.getByTestId('focus-send-now'));
    await vi.waitFor(() => expect(setAction).toHaveBeenCalledTimes(1));
    expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'approve' }));
    vi.useRealTimers();
  });
  // @req FR:reactor/focus/review.preparing
});

// @req FR:reactor/focus/layout.actions.one
describe('the review card layout', () => {
  it('keeps the actions in one row after the brief, with an overflow button that has a name', async () => {
    await go([rev()]);
    expect(within(card()).getAllByRole('group', { name: 'Actions' })).toHaveLength(1);
    expect(screen.getByTestId('focus-overflow')).toHaveAccessibleName('More actions');
  });
});

// @req FR:reactor/focus/review.fix
describe('a fix that Reactor offers', () => {
  it('shows its button as the primary button, with no question', async () => {
    await go([mk(1, 'decision', { cta: 'Sign in', ask: 'Sign in to Claude', brief: 'Claude needs you to sign in.' } as never, { action: 'decide' } as never)]);
    expect(screen.getByTestId('focus-primary')).toHaveTextContent('Sign in');
    expect(within(card()).queryAllByRole('radio')).toHaveLength(0);
  });
});

// @req FR:reactor/focus/review.fix
describe('the button of a fix', () => {
  const fix = (ctaAction: unknown) => mk(1, 'decision', { cta: 'Sign in', ctaAction, ask: 'Sign in to Claude', brief: 'Claude needs you to sign in.' } as never, { action: 'decide' } as never);
  it('calls the route of the fix, and moves on', async () => {
    const user = userEvent.setup();
    const post = vi.fn(async () => ({}));
    await show(rig([fix({ kind: 'sign-in', label: 'Sign in', route: { method: 'POST', path: '/api/driver/sign-in' } }), mk(2, 'approval', {}, { action: 'approve' })], { open: { approval: true, decision: true } } as never, {}, { post } as never));
    await user.click(screen.getByTestId('focus-start'));
    await user.keyboard('{Control>}{ArrowRight}{/Control}');
    await user.click(screen.getByTestId('focus-primary'));
    expect(post).toHaveBeenCalledWith('/api/driver/sign-in', undefined);
    expect(screen.getByTestId('focus-title')).toHaveTextContent('Subject 2');
  });
  // @req FR:reactor/focus/states.action
  // @req FR:reactor/focus/states.action.stay
  // @req FR:reactor/focus/card.advance.none
  it('keeps the card and shows the error when the route fails', async () => {
    const user = userEvent.setup();
    const post = vi.fn(async () => { throw new Error('Sign in failed'); });
    await show(rig([fix({ kind: 'sign-in', label: 'Sign in', route: { method: 'POST', path: '/api/driver/sign-in' } })], { open: { decision: true } } as never, {}, { post } as never));
    await user.click(screen.getByTestId('focus-start'));
    await user.click(screen.getByTestId('focus-primary'));
    expect(await screen.findByText('Sign in failed')).toBeInTheDocument();
    expect(screen.getByTestId('focus-card')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/review.fix.stay
  it('opens the PR when the link of the fix is pr', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    await show(rig([fix({ kind: 'open-pr', label: 'Open the PR', link: 'pr' })], { open: { decision: true } } as never, {}, { open } as never));
    await user.click(screen.getByTestId('focus-start'));
    await user.click(screen.getByTestId('focus-primary'));
    expect(open).toHaveBeenCalled();
    expect(screen.getByTestId('focus-card')).toHaveTextContent('Sign in');
    expect(screen.queryByTestId('focus-summary')).toBeNull();
  });
});
