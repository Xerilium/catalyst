import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { InfoLabel, PortalMountNodeProvider, ThemeRegion } from '../src/genesis';

/** The layer of the page, where the shell mounts every Fluent layer. */
const layer = document.createElement('div');
layer.className = 'rx-layer';
document.body.appendChild(layer);
/** A label in a clipping card in a scroll area, as in Settings and the flyouts. */
const inCard = (node: React.ReactNode) => render(
  <ThemeRegion themeId="genesis-light" className="rx-region">
    <PortalMountNodeProvider value={layer}>
      <div className="rx-card" style={{ overflow: 'hidden', height: 20 }}><div style={{ overflow: 'auto' }}>{node}</div></div>
      <button type="button">After</button>
    </PortalMountNodeProvider>
  </ThemeRegion>,
);

describe('info icon', () => {
  /** @req FR:reactor/board-page/look.controls.info.inline */
  it('sits on the line of the last word of its label', () => {
    inCard(<InfoLabel info="What it does.">Auto-sweep limits</InfoLabel>);
    const label = screen.getByText('Auto-sweep limits').closest('.rx-infol') as HTMLElement;
    // A word joiner keeps the icon on the line of the last word; the label flows as text.
    expect(label.textContent).toBe('Auto-sweep limits⁠');
    expect(within(label).getByRole('button', { name: 'Information' })).toBeInTheDocument();
  });

  /** @req FR:reactor/board-page/look.controls.info.layer */
  it('shows its words in the layer of the page, outside every card and scroll area', async () => {
    const user = userEvent.setup();
    const { container } = inCard(<InfoLabel info="What it does.">Limits</InfoLabel>);
    await user.hover(screen.getByRole('button', { name: 'Information' }));
    const tip = await screen.findByText('What it does.');
    expect(layer.contains(tip)).toBe(true);
    expect(container.querySelector('.rx-card')!.contains(tip)).toBe(false);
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
    expect(layer.contains(balloon)).toBe(true);
    expect(container.querySelector('.rx-card')!.contains(balloon)).toBe(false);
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
