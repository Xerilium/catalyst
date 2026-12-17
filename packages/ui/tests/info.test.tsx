import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { InfoLabel, ThemeRegion } from '../src/genesis';

/** A label in a clipping card in a scroll area, as in Settings and the flyouts. */
const inCard = (node: React.ReactNode) => render(
  <ThemeRegion themeId="genesis-light" className="rx-region">
    <div style={{ overflow: 'hidden', height: 20 }}><div style={{ overflow: 'auto' }}>{node}</div></div>
    <button type="button">After</button>
  </ThemeRegion>,
);

describe('info icon', () => {
  /** @req FR:reactor/board-page/look.controls.info.inline */
  it('sits on the line of the last word of its label', () => {
    inCard(<InfoLabel info="What it does.">Auto-run limits</InfoLabel>);
    const label = screen.getByText(/Auto-run limits/);
    // A word joiner keeps the icon on the line of the last word; the label flows as text.
    expect(label.textContent).toBe('Auto-run limits⁠');
    expect(within(label).getByRole('button', { name: 'Information' })).toBeInTheDocument();
  });

  /** @req FR:reactor/board-page/look.controls.info.layer */
  it('shows its words on the top layer of the theme region, outside every card and scroll area', async () => {
    const user = userEvent.setup();
    const { container } = inCard(<InfoLabel info="What it does.">Limits</InfoLabel>);
    await user.hover(screen.getByRole('button', { name: 'Information' }));
    const tip = await screen.findByText('What it does.');
    const top = container.querySelector('.rx-region > .rx-toplayer');
    expect(top).not.toBeNull();
    expect(top!.contains(tip)).toBe(true);
  });

  /**
   * @req FR:reactor/board-page/look.controls.info.more
   * @req FR:reactor/board-page/look.controls.info.layer
   */
  it('puts Learn more at the end of the sentence, and Tab from the icon reaches it, then goes on past the icon', async () => {
    const user = userEvent.setup();
    const more = vi.fn();
    const { container } = inCard(<InfoLabel info="Groups sort the board." label="About groups" more={{ label: 'Learn more', onClick: more }}>Groups</InfoLabel>);
    await user.tab();
    expect(screen.getByRole('button', { name: 'About groups' })).toHaveFocus();
    const balloon = await screen.findByRole('dialog', { name: 'About groups' });
    expect(container.querySelector('.rx-toplayer')!.contains(balloon)).toBe(true);
    const line = balloon.querySelector('p')!;
    expect(line.textContent).toBe('Groups sort the board. Learn more');
    expect(within(line).getByRole('button', { name: 'Learn more' })).toBeInTheDocument();
    await user.tab();
    expect(within(balloon).getByRole('button', { name: 'Learn more' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'About groups' })).toBeNull());
  });
});
