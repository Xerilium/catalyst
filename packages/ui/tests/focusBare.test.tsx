import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

// @req FR:reactor/decisions/quality.card
describe('the Focus card with a bare verdict', () => {
  it('never shows the word escalate as the text of the card', async () => {
    const row = mk(1, 'decision', { verdict: 'escalate', why: 'escalate', subject: 'escalate', decision: { title: 'Should the tax rule apply to every channel?', questions: [{ question: 'Should the tax rule apply to every channel?', context: 'Two channels charge tax by buyer location.', options: [{ label: 'Apply it to every channel', action: 'reply' }, { label: 'Keep it per channel', action: 'reply' }], allowText: true }] } } as never, { title: 'escalate' } as never);
    const user = userEvent.setup();
    await show(rig([row], { open: { decision: true } } as never, {}, {} as never));
    await user.click(screen.getByTestId('focus-start'));
    const card = screen.getByTestId('focus-card');
    expect(card.textContent?.toLowerCase()).not.toMatch(/(^|[^a-z])escalate([^a-z]|$)/);
  });
});
