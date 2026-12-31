import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const go = async (row: ReturnType<typeof mk>) => {
  const user = userEvent.setup();
  await show(rig([row], { open: { approval: true, decision: true } } as never, {}, { setAction: vi.fn(async () => undefined) } as never));
  await user.click(screen.getByTestId('focus-start'));
  return user;
};
const facts = { size: { files: 6, added: 17, deleted: 15 }, xeLines: 20, ci: 'failing', draft: true };
const decide = (x: Record<string, unknown>) => mk(3, 'decision', { tag: 'Decide', ...facts, ...x } as never, { action: 'decide', minutes: 4 } as never);
const CARDS = {
  'choices': decide({ decision: { questions: [{ question: 'Which way?', options: [{ label: 'One' }, { label: 'Two' }, { label: 'Look at the PR', action: 'open' }] }] } }),
  'a question set': decide({ question: { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which way?', options: [{ label: 'One' }, { label: 'Two' }] }] } }),
  'a plain action': mk(1, 'approval', facts as never, { action: 'approve', minutes: 1 }),
};

// @req FR:reactor/focus/layout.actions.one
describe.each(Object.entries(CARDS))('the actions of a card with %s', (_name, row) => {
  it('sit in one row, with the main button first, and Details outside it', async () => {
    const user = await go(row);
    const card = screen.getByTestId('focus-card');
    const rows = card.querySelectorAll<HTMLElement>('.rx-qact, .rx-qopen, .rx-fo-acts');
    expect(rows).toHaveLength(1);
    const acts = rows[0]!;
    expect(acts.querySelector('button')).toHaveAttribute('data-primary');
    // Skip is on the progress rail, not among the actions of the card. @req FR:reactor/focus/back.show
    expect(acts.contains(screen.getByTestId('focus-skip'))).toBe(false);
    for (const b of card.querySelectorAll('[data-primary], [data-testid=focus-overflow], [data-testid=focus-open-pr]')) expect(acts.contains(b)).toBe(true);
    expect(acts.querySelector('.rx-fo-det, dl')).toBeNull();
    // @req FR:reactor/focus/card.decision.details
    const details = within(card).queryByRole('button', { name: 'Details' });
    if (!details) return;
    await user.click(details);
    expect(card.querySelector('dl')).toBeNull();
    expect(within(card).getByRole('list', { name: /facts/i }).querySelector('[data-fact=size]')).toHaveTextContent('6 files+17-1520 spec lines');
  });
});
