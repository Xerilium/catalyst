import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { QuestionCard } from '../src/questionCard';
import './setup';

const css = readFileSync('src/chat.css', 'utf8');

describe('the look of a question card', () => {
  // @req FR:reactor/decisions/card.layout
  it('draws each option as a bordered row, with the recommended one badged and the box not named after its option', () => {
    expect(css).toMatch(/\.rx-qopts > :is\(\.fui-Radio, \.fui-Checkbox\) \{[^}]*border:/);
    expect(css).toMatch(/\.rx-qrec \{[^}]*border:/);
    expect(readFileSync('src/questionCard.tsx', 'utf8')).toContain('placeholder={S.qElseHint}');
  });
  // @req FR:reactor/decisions/card.layout.nest
  // @req FR:reactor/decisions/card.layout.apart
  it('nests what belongs to an option and the context, and sets the card apart in the row details', () => {
    expect(css).toMatch(/\.rx-qc \.rx-qsub \{/);
    expect(css).toMatch(/\.rx-qc \.rx-disc-r \{ padding-inline-start:/);
    expect(css).toMatch(/\.rx-dt \.rx-qc \{[^}]*border:/);
  });
  // @req FR:reactor/decisions/card.layout.steps
  it('shows one step for each of several questions, and goes there on a click', async () => {
    const q = (n: number) => ({ question: `Question ${n}?`, options: [{ label: 'Yes' }, { label: 'No' }], allowText: false });
    render(<QuestionCard questions={[q(1), q(2), q(3)]} onSend={() => undefined} sendLabel={() => 'Send'} textLabel={() => 'Answer'} />);
    const steps = () => screen.getAllByRole('button', { name: /^Question \d of 3$/ });
    expect(steps()).toHaveLength(3);
    await userEvent.setup().click(steps()[2]!);
    expect(screen.getByRole('heading', { name: 'Question 3?' })).toBeInTheDocument();
    expect(steps()[2]).toHaveAttribute('aria-current', 'step');
  });
});
