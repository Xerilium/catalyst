import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { QuestionCard } from '../src/questionCard';

const q = (question: string) => ({ question, options: [{ label: 'Yes', recommended: true }, { label: 'No' }], allowText: true });
const show = (questions: ReturnType<typeof q>[]) => {
  const onSend = vi.fn();
  render(<QuestionCard questions={questions} onSend={onSend} sendLabel={() => 'Send'} textLabel={() => 'Reply'} />);
  return onSend;
};

// @req FR:reactor/decisions/card.select
describe('a click only selects', () => {
  it('sends nothing on the click of an option, and sends on the one Send button', async () => {
    const onSend = show([q('Ship it?')]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /No/ }));
    expect(onSend).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend.mock.calls.map((c) => c[0])).toEqual([['No']]);
  });
  // @req FR:reactor/decisions/use.keys.safe
  it('selects with a key and waits for Send', async () => {
    const onSend = show([q('Ship it?')]);
    screen.getByRole('radio', { name: /No/ }).focus();
    await userEvent.setup().keyboard(' ');
    expect(screen.getByRole('radio', { name: /No/ })).toBeChecked();
    expect(onSend).not.toHaveBeenCalled();
  });
  // @req FR:reactor/decisions/card.shape.one
  it('shows several questions one at a time, with Next and then Send', async () => {
    const onSend = show([q('First?'), q('Second?')]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Yes/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('radio', { name: /No/ }));
    expect(onSend).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend.mock.calls[0]![0]).toEqual(['Yes', 'No']);
  });
});
