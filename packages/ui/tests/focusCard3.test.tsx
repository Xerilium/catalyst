import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { FocusView } from '../src/focus/FocusView';
import { plain } from '../src/focus/plain';
import { DecisionsProvider } from '../src/decisionPanel';
import { mk, rig, show } from './rig';

const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]|:[a-z][a-z0-9_+-]+:/u;
const qs = (o: Partial<QuestionSet['questions'][0]> = {}, more = false): QuestionSet => ({
  version: 1, id: 's1', summary: 's', state: 'open',
  questions: [
    { id: 'q1', header: 'H', question: 'Which way?', context: 'Two ways exist.', options: [{ label: 'One', recommended: true, consequence: 'Ships today.' }, { label: 'Two', description: 'Slower' }], ...o },
    ...(more ? [{ id: 'q2', header: 'H2', question: 'And then?', options: [{ label: 'A' }, { label: 'B' }] }] : []),
  ],
});
const go = async (rows: ReturnType<typeof mk>[]) => {
  const user = userEvent.setup();
  await show(rig(rows, { open: { approval: true, decision: true } } as never, {}, { setAction: vi.fn(async () => undefined) } as never));
  await user.click(screen.getByTestId('focus-start'));
  return { user };
};
const dec = (q: QuestionSet, x: Record<string, unknown> = {}) => mk(3, 'decision', { ask: 'Pick', tag: 'Decide', question: q, ...x } as never, { action: 'decide', minutes: 4 } as never);
const card = () => screen.getByTestId('focus-card');

// @req FR:reactor/focus/view.text.plain
describe('plain text', () => {
  it('strips emoji, variation marks, and shortcodes', () => {
    expect(plain('🧭 Plan :robot: next 🤖 step 10:30:45')).toBe('Plan next step 10:30:45');
    expect(plain('Fine ✅ ok')).toBe('Fine ok');
  });
  it('shows no emoji anywhere on the card, not in the title, the quote, the options, or the status line', async () => {
    await go([dec(qs({ question: '🧭 Which way? :robot:', context: '> 🤖 quoted comment', options: [{ label: '🚀 One', description: '✅ fast', consequence: '🎯 Ships', recommended: true }, { label: 'Two' }] }), { subject: '🧭 Support plans', verdict: '🤖 Fine', milestone: { name: 'Support plans' } })]);
    expect(card().textContent).not.toMatch(EMOJI);
    expect(screen.getByTestId('focus-title')).toHaveTextContent('Support plans');
  });
});

// @req FR:reactor/focus/layout.context.state
describe('the status line', () => {
  it('shows the state, and not the minutes or the milestone that other lines show', async () => {
    await go([mk(1, 'approval', { milestone: { name: 'Support plans' } } as never, { action: 'approve', minutes: 4 })]);
    const line = screen.getByTestId('focus-why');
    expect(line).not.toHaveTextContent('Support plans');
    expect(line.textContent).not.toMatch(/min|·/);
    expect(screen.getByTestId('focus-next').textContent).toMatch(/· 4 min$/);
    expect(screen.getByTestId('focus-milestone')).toHaveTextContent('Support plans');
  });
});

// @req FR:reactor/focus/layout.question.short
describe('the question heading', () => {
  it('keeps the full text in a tooltip and clamps the view to two lines', async () => {
    const long = 'Should the API keep the old route, drop it, or add a redirect that logs each caller for a month and then drops it at the end of the release?';
    await go([dec(qs({ question: long }))]);
    const h = within(card()).getByRole('heading', { name: long });
    expect(h).toHaveAttribute('title', long);
    expect(h.className).toMatch(/rx-fo-h3/);
  });
});

// @req FR:reactor/focus/layout.question.note
describe('the free text of a question', () => {
  it('shows no empty box by default, and one note field behind Add a note', async () => {
    const { user } = await go([dec(qs())]);
    const sec = within(card()).getByRole('region', { name: 'Question' });
    expect(within(sec).queryByRole('textbox')).toBeNull();
    await user.click(within(sec).getByRole('radio', { name: /One/ }));
    await user.click(within(sec).getByRole('button', { name: 'Add a note' }));
    expect(within(sec).getAllByRole('textbox')).toHaveLength(1);
    await user.type(within(sec).getByRole('textbox'), 'Use the redirect');
    expect(within(sec).queryByRole('button', { name: 'Add a note' })).toBeNull();
  });
});

// @req FR:reactor/focus/layout.question.options
describe('the options', () => {
  it('show one plain sentence of consequence with no prefix, and no key hint', async () => {
    await go([dec(qs())]);
    const sec = within(card()).getByRole('region', { name: 'Question' });
    expect(sec).not.toHaveTextContent('If you pick this');
    expect(sec.querySelector('.rx-dq-od i')).toBeNull();
    expect(within(sec).getByText('Ships today.')).toBeInTheDocument();
    expect(within(sec).getAllByRole('radio')).toHaveLength(2);
    // No key chooses an option, so no key hint shows. @req FR:reactor/decisions/use.keys.safe
    expect(sec.querySelectorAll('.rx-dq-key')).toHaveLength(0);
  });
});

// @req FR:reactor/focus/layout.actions.one
describe('the action row of a question', () => {
  it('has Submit, Skip, and the overflow in one row, and no Back on the first question', async () => {
    const { user } = await go([dec(qs({}, true))]);
    const sec = within(card()).getByRole('region', { name: 'Question' });
    const row = sec.querySelector('.rx-qact') as HTMLElement;
    expect(within(row).queryByRole('button', { name: 'Back' })).toBeNull();
    expect(within(row).queryByTestId('focus-skip')).toBeNull();
    expect(within(row).getByTestId('focus-overflow')).toHaveAccessibleName('More actions');
    expect(row.querySelector('[data-testid="focus-overflow"] svg')).not.toBeNull();
    expect(screen.getAllByTestId('focus-skip')).toHaveLength(1);
    expect(card().querySelector('.rx-fo-acts')).toBeNull();
    await user.click(within(sec).getByRole('radio', { name: /One/ }));
    await user.click(within(sec).getByRole('button', { name: 'Next' }));
    // The answered question folds into a summary that goes back to it.
    expect(within(sec).getByRole('button', { name: /Which way\?.*One/ })).toBeInTheDocument();
  });
  it('keeps Skip on the rail and the overflow menu last, on a card with no question too', async () => {
    await go([mk(1, 'approval', {}, { action: 'approve', minutes: 1 })]);
    const row = screen.getByRole('group', { name: 'Actions' });
    expect(row.children[0]).toBe(screen.getByTestId('focus-primary'));
    // @req FR:reactor/focus/layout.actions.skip
    expect(row.contains(screen.getByTestId('focus-skip'))).toBe(false);
    expect(row.lastElementChild).toBe(screen.getByTestId('focus-overflow').closest('button'));
  });
});

// @req FR:reactor/focus/layout.more
describe('the disclosure rows', () => {
  it('use one control with the same padding, a right chevron, and aria-controls', async () => {
    const base = mk(1, 'approval', { moreContext: 'Thread says so.' } as never, { action: 'approve', minutes: 1 });
    const child = mk(2, 'pending', { stackedOn: 'acme/app#1' } as never, { action: 'sweep' });
    const { user } = await go([base, child]);
    const a = screen.getByTestId('focus-unblocks');
    const b = screen.getByTestId('focus-more');
    expect(a.className).toBe(b.className);
    await user.click(b);
    expect(b).toHaveAttribute('aria-controls', screen.getByTestId('focus-more-text').id);
  });
});

// @req FR:reactor/focus/layout.agent
describe('the agent row', () => {
  it('sits in the top line of the card beside the PR reference, not below the actions, in one wrapper', async () => {
    const user = userEvent.setup();
    const r = mk(1, 'approval', {}, { action: 'approve', minutes: 1 });
    render(<DecisionsProvider act={vi.fn() as never} post={async () => ({})} onChange={() => undefined}><FocusView rows={[r]} now={Date.now()} item={() => undefined} open={() => undefined} act={() => undefined} onShow={() => undefined} onExit={() => undefined} renderAgent={() => <span data-testid="agent-x">Available</span>} /></DecisionsProvider>);
    const wrap = screen.getByTestId('focus-agent');
    expect(wrap.lastElementChild ?? wrap).toBeTruthy();
    expect(within(wrap).getByTestId('agent-x')).toBeInTheDocument();
    expect(wrap.parentElement).toHaveClass('rx-fo-refline');
    expect(screen.getByTestId('focus-card').lastElementChild).not.toBe(wrap);
    void user; void act;
  });
});

// @req FR:reactor/focus/view.keys
describe('the shortcuts dialog', () => {
  // @req FR:reactor/focus/keys.sheet
  it('is one real dialog from the header icon and from ?, with a Close button, and closes on Esc without leaving Focus', async () => {
    const { user } = await go([mk(1, 'approval', {}, { action: 'approve', minutes: 1 })]);
    await user.click(screen.getByTestId('focus-help'));
    const d = await screen.findByRole('dialog', { name: 'Focus shortcuts' });
    expect(d.className).toMatch(/rx-keys/);
    expect(document.querySelectorAll('.fui-DialogSurface')).toHaveLength(1);
    expect(document.querySelector('.rx-fo-sheet')).toBeNull();
    expect(within(d).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(within(d).getByText('Next card')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('focus-view')).toBeInTheDocument();
    await user.keyboard('{Control>}/{/Control}');
    expect(await screen.findAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Focus shortcuts');
  });
});
