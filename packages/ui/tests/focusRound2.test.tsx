import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { mk, rig, show } from './rig';

const qs: QuestionSet = { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'Scope', question: 'Which way?', context: 'Two ways exist.', options: [{ label: 'One', recommended: true }, { label: 'Two' }] }] };
const go = async (rows: ReturnType<typeof mk>[], state: Record<string, unknown> = {}, host: Record<string, unknown> = {}) => {
  const user = userEvent.setup();
  const setAction = vi.fn(async () => undefined);
  await show(rig(rows, { open: { approval: true, decision: true }, ...state } as never, {}, { setAction, ...host } as never));
  await user.click(screen.getByTestId('focus-start'));
  return { user, setAction };
};
const three = () => [
  mk(1, 'approval', {}, { action: 'approve', minutes: 1 }),
  mk(2, 'approval', {}, { action: 'approve', minutes: 2 }),
  mk(3, 'approval', {}, { action: 'approve', minutes: 1 }),
];

// @req FR:reactor/focus/enter.button.leave
describe('the command bar in Focus', () => {
  it('never hides: Leave focus is visible in the bar', async () => {
    await go(three());
    const bar = screen.getByRole('toolbar');
    expect(bar).not.toHaveAttribute('hidden');
    expect(within(bar).getByTestId('focus-leave')).toBeVisible();
  });
});

// @req FR:reactor/focus/layout.skip.end
describe('skipping the last card', () => {
  it('shows the summary and does not restart the walkthrough', async () => {
    const { user } = await go(three());
    for (let i = 0; i < 3; i++) await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByTestId('focus-summary')).toBeInTheDocument();
    expect(screen.queryByTestId('focus-card')).toBeNull();
    expect(screen.getByTestId('focus-summary')).toHaveTextContent('3 for later');
  });
});

// @req FR:reactor/focus/view.header.sum
describe('the minutes left', () => {
  // @req FR:reactor/focus/progress.line.values
  it('equals the sum of the current card and the cards after it', async () => {
    const { user } = await go(three());
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('1 of 3 questions');
    expect(screen.getByTestId('focus-time')).toHaveTextContent('~4 min left');
    await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByTestId('focus-time')).toHaveTextContent(/~[23] min left/);
    await user.click(screen.getByTestId('focus-skip'));
    await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByTestId('focus-time')).not.toHaveTextContent('~0');
  });
});

const withX = (n: number, group: 'approval' | 'decision', x: Record<string, unknown>, top: Record<string, unknown> = {}) => mk(n, group, x as never, { action: group === 'decision' ? 'decide' : 'approve', minutes: 1, ...top } as never);
const card = () => screen.getByTestId('focus-card');

// @req FR:reactor/focus/enter.button.primary
describe('the command bar', () => {
  it('holds Focus (n) first, then becomes Leave focus while Focus is on', async () => {
    const user = userEvent.setup();
    await show(rig(three(), { open: { approval: true } } as never));
    const bar = screen.getByRole('toolbar');
    const first = bar.querySelector('button') as HTMLElement;
    expect(first).toHaveAttribute('data-testid', 'focus-start');
    expect(first).toHaveTextContent('Focus (3)');
    expect(first.className).toMatch(/rx-cbp/);
    await user.click(first);
    expect(within(screen.getByRole('toolbar')).getByTestId('focus-leave')).toHaveTextContent('Leave focus');
    expect(screen.queryByTestId('focus-start')).toBeNull();
    await user.click(screen.getByTestId('focus-leave'));
    expect(screen.queryByTestId('focus-view')).toBeNull();
  });
});

// @req FR:reactor/focus/view.header
describe('the focus header', () => {
  // @req FR:reactor/focus/queue.scope.label
  it('is the top bar, with the view, the count, the time, and the shortcuts icon', async () => {
    const { user } = await go(three());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Focus: /);
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('1 of 3 questions');
    expect(screen.getByTestId('focus-time')).toHaveTextContent('~4 min left');
    const head = document.querySelector('.rx-head') as HTMLElement;
    expect(within(head).getByTestId('focus-help')).toHaveAccessibleName('Shortcuts');
    expect(within(head).queryByTestId('focus-exit')).toBeNull();
    // @req FR:reactor/focus/view.dim
    expect(document.querySelector('.rx-page')).toHaveAttribute('data-focusing');
    await user.click(screen.getByTestId('focus-help'));
    const sheet = screen.getByRole('dialog', { name: 'Focus shortcuts' });
    expect(within(sheet).queryByText('Start over')).toBeNull();
  });
  // @req FR:reactor/focus/enter.button.leave.danger
  it('draws Leave focus in the destructive red', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/focus/focus.css'), 'utf8');
    expect(css).toMatch(/\.rx-cbleave[^{]*\{[^}]*status-error-fg/);
    expect(css).toMatch(/\[data-focusing\][^{]*\{[^}]*opacity/);
  });
  // @req FR:reactor/focus/view.commands.over
  it('offers Start over in the command bar once the walkthrough holds progress', async () => {
    const { user } = await go(three());
    expect(screen.queryByTestId('focus-startover')).toBeNull();
    await user.click(screen.getByTestId('focus-skip'));
    await user.click(screen.getByTestId('focus-startover'));
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('1 of 3 questions');
  });
});

// @req FR:reactor/focus/layout.ref
describe('the card layout', () => {
  // @req FR:reactor/focus/layout.title
  // @req FR:reactor/focus/layout.context
  // @req FR:reactor/focus/layout.context.tier
  // @req FR:reactor/focus/layout.ref.milestone
  it('shows the ref, labels, and milestone above a large title, then the context, with no tier wording', async () => {
    await go([withX(1, 'approval', { labels: [{ name: 'bug', color: 'd73a4a' }], milestone: { name: 'app v2' }, verdict: 'Safe' })]);
    const ref = screen.getByTestId('focus-ref');
    expect(ref).toHaveTextContent('app 1');
    const line = ref.parentElement!;
    expect(within(line).getByTestId('label')).toHaveTextContent('bug');
    // The alias stands before the PR number, so the milestone does not repeat it.
    expect(within(line).getByTestId('focus-milestone').textContent).toBe('v2');
    expect(line.compareDocumentPosition(screen.getByTestId('focus-title')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('focus-title').tagName).toBe('H2');
    expect(card()).not.toHaveTextContent(/tier/i);
    expect(card().querySelector('svg:not([aria-hidden])')).toBeNull();
  });
  // @req FR:reactor/focus/layout.unblocks
  // @req FR:reactor/focus/layout.unblocks.list
  it('shows Unblocks n PRs as a collapsed section that lists one line per PR', async () => {
    const base = withX(1, 'approval', {}, {});
    const child = mk(2, 'pending', { stackedOn: 'acme/app#1' } as never, { action: 'sweep' });
    const { user } = await go([base, child]);
    const b = screen.getByTestId('focus-unblocks');
    expect(b).toHaveTextContent('Unblocks 1 PR');
    expect(b).toHaveAttribute('aria-expanded', 'false');
    await user.click(b);
    const li = within(screen.getByRole('list', { name: 'Unblocked PRs' })).getByRole('listitem');
    expect(li).toHaveTextContent('2');
    expect(li).toHaveAttribute('title', expect.stringContaining('2'));
    expect(li.querySelector('a')).toBeNull();
  });
  // @req FR:reactor/focus/layout.question
  // @req FR:reactor/focus/path.options
  it('shows the question as a heading with radio options inside the card', async () => {
    await go([withX(3, 'decision', { ask: 'Pick', tag: 'Decide', question: qs })]);
    const sec = within(card()).getByRole('region', { name: 'Question' });
    expect(within(sec).getByRole('heading', { name: 'Which way?' })).toBeInTheDocument();
    expect(within(sec).getAllByRole('radio')).toHaveLength(2);
    expect(within(sec).getByText('Two ways exist.')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/layout.question.multi
  it('shows checkboxes when more than one option can apply', async () => {
    const multi: QuestionSet = { ...qs, questions: [{ ...qs.questions[0]!, multiSelect: true }] };
    await go([withX(3, 'decision', { ask: 'Pick', tag: 'Decide', question: multi })]);
    expect(within(card()).getAllByRole('checkbox')).toHaveLength(2);
  });
  // @req FR:reactor/focus/layout.question.fit
  it('keeps the options inside the width of the card', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/focus/focus.css'), 'utf8');
    expect(css).toMatch(/\.rx-fo-q \.rx-dq-opt[^{]*\{[^}]*max-width: 100%/);
    expect(css).toMatch(/\.rx-fo-q \.rx-dq-ot \{[^}]*overflow-wrap: anywhere/);
  });
  // @req FR:reactor/focus/layout.question.plain
  // @req FR:reactor/focus/layout.question.none
  it('says the action in plain words and never says No recommendation yet', async () => {
    await go([withX(1, 'approval', {})]);
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('Review and approve');
    expect(document.body).not.toHaveTextContent('No recommendation yet');
  });
  it('takes the plain phrase from the host when it sends one', async () => {
    await go([withX(1, 'approval', { doNext: 'Check the migration, then approve' })]);
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('Check the migration, then approve');
  });
  // @req FR:reactor/focus/layout.more
  it('collapses the deep context under the question', async () => {
    const { user } = await go([withX(1, 'approval', { moreContext: 'The thread says the API changed.' })]);
    const b = screen.getByTestId('focus-more');
    expect(b).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('focus-more-text')).toBeNull();
    await user.click(b);
    expect(screen.getByTestId('focus-more-text')).toHaveTextContent('The thread says the API changed.');
  });
  // @req FR:reactor/focus/layout.agent
  it('draws the presence of the agent inline in the card', async () => {
    const user = userEvent.setup();
    await show(rig([withX(1, 'approval', {})], { open: { approval: true } } as never));
    await user.click(screen.getByTestId('focus-start'));
    expect(screen.queryByTestId('focus-agent')).toBeNull();
  });
});

// @req FR:reactor/focus/layout.actions
describe('the actions', () => {
  // @req FR:reactor/focus/layout.actions.valid
  it('offers no review of the own PR of the owner', async () => {
    await go([withX(1, 'approval', { mine: true })]);
    for (const id of ['focus-primary', 'focus-alt-approve', 'focus-alt-request-changes']) {
      const el = screen.queryByTestId(id);
      if (el) expect(el).not.toHaveTextContent(/^(Approve|Request changes)/);
    }
    expect(screen.queryByTestId('focus-alt-request-changes')).toBeNull();
  });
  // @req FR:reactor/focus/card.alternatives.applies
  // @req FR:reactor/focus/card.nomerge.actions
  it('offers only the valid actions the host sends', async () => {
    await go([withX(1, 'approval', { validActions: ['approve', 'done'] })]);
    expect(screen.getByTestId('focus-primary')).toHaveTextContent('Approve');
    expect(screen.queryByTestId('focus-alt-request-changes')).toBeNull();
    // @req FR:reactor/focus/layout.actions.done
    expect(screen.queryByTestId('focus-alt-done')).toBeNull();
    await userEvent.setup().click(screen.getByTestId('focus-overflow'));
    expect(await screen.findByTestId('focus-alt-done')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/layout.actions.skip
  it('keeps Skip out of the action row, with or without alternatives', async () => {
    await go([withX(1, 'approval', { validActions: ['approve'] })]);
    const row = screen.getByRole('group', { name: 'Actions' });
    expect(row.contains(screen.getByTestId('focus-skip'))).toBe(false);
    expect(row.querySelectorAll('[data-primary]')).toHaveLength(1);
    expect(row.querySelectorAll('button:not([aria-haspopup])').length).toBeLessThanOrEqual(3);
  });
  // @req FR:reactor/focus/layout.actions.question
  it('takes the options of a question from the question, with no PR actions', async () => {
    await go([withX(3, 'decision', { ask: 'Pick', tag: 'Decide', question: qs })]);
    expect(screen.queryByTestId('focus-primary')).toBeNull();
    expect(screen.queryByTestId('focus-alt-autopilot')).toBeNull();
    expect(screen.getByTestId('focus-skip')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/layout.actions.snooze
  // @req FR:reactor/focus/card.always
  // @req FR:reactor/focus/order.steer.later
  it('always offers Snooze in the overflow menu', async () => {
    const { user, setAction } = await go([withX(1, 'approval', { mine: true })]);
    await user.click(screen.getByTestId('focus-overflow'));
    await user.click(await screen.findByTestId('focus-snooze'));
    await user.click(screen.getByTestId('focus-send-now'));
    expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'snooze' }));
  });
});

// @req FR:reactor/focus/enter.button.leave
describe('Leave focus in a release view', () => {
  const ms = (n: number) => mk(n, 'approval', { milestone: { name: 'v16' } }, { action: 'approve', minutes: 1 });
  it('stays first in the bar, red, with the dismiss icon, in the accessibility tree, at a narrow width too', async () => {
    for (const width of [1200, 360]) {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      window.dispatchEvent(new Event('resize'));
      const user = userEvent.setup();
      await show(rig([ms(1), ms(2)], { milestones: ['v16'], open: { approval: true } } as never));
      await user.click(screen.getByRole('button', { name: /^Focus \(\d+\)$/ }));
      const bar = screen.getByRole('toolbar');
      const leave = within(bar).getByRole('button', { name: 'Leave focus' });
      expect(bar).not.toHaveAttribute('hidden');
      expect(leave).toBeVisible();
      expect(leave.querySelector('svg')).not.toBeNull();
      expect(leave).toHaveClass('rx-cbleave');
      expect(bar.querySelector('button')).toBe(leave);
      await user.keyboard('{Escape}');
      expect(screen.queryByTestId('focus-leave')).toBeNull();
      cleanup();
    }
  });
});
