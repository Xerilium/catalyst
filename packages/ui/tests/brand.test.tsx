import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

describe('brand', () => {
  /**
   * @req FR:reactor/board-page/open.brand
   * @req FR:reactor/board-page/open.brand.eyebrow
   * @req FR:reactor/board-page/open.brand.maker
   */
  it('shows Catalyst over a Reactor heading with no count, and Xerilium only in the footer line', async () => {
    await show(rig([mk(1, 'approval')]));
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1).toHaveTextContent(/^Reactor$/);
    const head = screen.getByRole('banner');
    expect(head.querySelector('.rx-eyebrow')).toHaveTextContent(/^Catalyst$/);
    expect(head.querySelector('.rx-eyebrow')!.nextElementSibling).toBe(h1);
    expect(head).not.toHaveTextContent('Xerilium');
    expect(within(screen.getByRole('contentinfo')).getByText(/Xerilium/)).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/open.brand.window */
  it('sets the window title to Reactor (n need you), and to Reactor when n is zero', async () => {
    await show(rig([mk(1, 'approval'), mk(2, 'review'), mk(3, 'paused')]));
    await waitFor(() => expect(document.title).toBe('Reactor (2 need you)'));
  });
  /** @req FR:reactor/board-page/open.brand.window */
  it('drops the count from the title when no row needs the owner', async () => {
    await show(rig([mk(3, 'paused')]));
    await waitFor(() => expect(document.title).toBe('Reactor'));
  });
});
