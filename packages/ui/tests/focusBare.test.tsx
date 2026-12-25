import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

// @req FR:reactor/decisions/quality.card
describe('the Focus card with a bare verdict', () => {
  it('never shows the word escalate as the text of the card', async () => {
    const row = mk(1, 'decision', { verdict: 'escalate', why: 'escalate', subject: 'escalate', card: { title: 'Record the tax rule', question: 'What should happen with Record the tax rule, since 1 open thread?', cause: '1 open thread', actions: ['Open the PR', 'Run Assist on it'] } } as never, { title: 'escalate' } as never);
    const user = userEvent.setup();
    await show(rig([row], { open: { decision: true } } as never, {}, {} as never));
    await user.keyboard('f');
    const card = screen.getByTestId('focus-card');
    expect(card.textContent?.toLowerCase()).not.toMatch(/(^|[^a-z])escalate([^a-z]|$)/);
    expect(screen.getByTestId('focus-title')).toHaveTextContent('Record the tax rule');
  });
});
