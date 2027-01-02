import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AskCard } from '../src/askCard';

const context = 'Repo: o/r\nTask: **do not** format <b>this</b>\n\n[link](https://example.test)\n' + 'long '.repeat(1500) + 'END';

// @req FR:reactor/chat/tori.consent
describe('a consent card', () => {
  it('shows the whole text the owner approves, as plain text with its line breaks', () => {
    render(<AskCard who="Tori" open={() => undefined} send={() => undefined} ask={{ id: 'a1', from: 'reactor', questions: [{ question: 'Start this session?', context, multiSelect: false, fixed: true, options: [{ label: 'Start' }, { label: 'Cancel' }] }] }} />);
    const shown = screen.getByTestId('chat-ask-context');
    expect(shown.textContent).toBe(context);
    expect(shown.children).toHaveLength(1);
    expect(shown.firstElementChild).toHaveClass('rx-qplain');
    expect(shown.querySelector('a, b, strong')).toBeNull();
  });
});
