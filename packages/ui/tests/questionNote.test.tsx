// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuestionCard } from '../src/questionCard';

afterEach(cleanup);
const card = () => render(<QuestionCard questions={[{ question: 'Which way?', options: [{ label: 'One' }, { label: 'Two' }], allowText: true, allowNote: true }]} sendLabel={() => 'Submit'} textLabel={() => 'Answer'} onSend={() => undefined} />);

// @req FR:reactor/decisions/card.note
describe('the note of an option', () => {
  it('shows under the option the owner picked, and not for an answer of their own', async () => {
    const user = userEvent.setup();
    card();
    const note = () => screen.queryByRole('button', { name: 'Add a note' });
    expect(note()).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'One' }));
    const two = screen.getByRole('radio', { name: 'Two' });
    expect(note()!.compareDocumentPosition(two) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Something else' }));
    expect(note()).toBeNull();
  });
});
