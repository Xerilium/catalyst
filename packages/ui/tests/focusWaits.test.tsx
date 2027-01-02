import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { outcomeOf } from '../src/focus/resolve';
import { mk, rig, show } from './rig';

const go = async (rows: ReturnType<typeof mk>[]) => {
  const user = userEvent.setup();
  await show(rig(rows, { open: { autopilot: true } } as never));
  await user.click(screen.getByTestId('focus-start'));
};

describe('a card to turn on Autopilot', () => {
  // @req FR:reactor/focus/layout.context.review
  // @req FR:reactor/focus/layout.question.plain.autopilot
  it('says that nobody approved it, and what Autopilot does', async () => {
    await go([mk(1, 'autopilot', { mine: true } as never, { action: 'autopilot', minutes: 2 } as never)]);
    expect(screen.getByTestId('focus-why')).toHaveTextContent('Not approved yet');
    expect(screen.getByTestId('focus-why')).not.toHaveTextContent('min');
    expect(screen.getByTestId('focus-next').textContent).toMatch(/· 2 min$/);
    expect(screen.getByTestId('focus-why')).not.toHaveTextContent('Waiting for reviewers');
    expect(screen.getByTestId('focus-does')).toHaveTextContent('AI fixes comments, checks, and conflicts until this PR can merge.');
  });
});

// @req FR:reactor/focus/queue.live.gone.outcome
describe('a step that starts to wait', () => {
  it('names the PR it waits on', () => {
    const r = mk(11, 'autopilot', { mine: true, waitsOn: [{ repo: 'o/nexus', number: 1, title: 't', url: 'u' }] } as never);
    expect(outcomeOf(r).what).toBe('Waiting on nexus 1');
  });
});
