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

// @req FR:reactor/decisions/card.click
describe('one click answers a card', () => {
  it('sends on the click of an option', async () => {
    const onSend = show([q('Ship it?')]);
    await userEvent.setup().click(screen.getByRole('radio', { name: /No/ }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]![0]).toEqual(['No']);
  });
  // @req FR:reactor/decisions/card.shape.one
  it('shows several questions one at a time and sends after the last click', async () => {
    const onSend = show([q('First?'), q('Second?')]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Yes/ }));
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Second?' })).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: /No/ }));
    expect(onSend.mock.calls[0]![0]).toEqual(['Yes', 'No']);
  });
  // @req FR:reactor/decisions/use.keys.safe
  it('selects with a key and waits for Enter or Send', async () => {
    const onSend = show([q('Ship it?')]);
    const user = userEvent.setup();
    screen.getByRole('radio', { name: /No/ }).focus();
    await user.keyboard(' ');
    expect(onSend).not.toHaveBeenCalled();
  });
});
