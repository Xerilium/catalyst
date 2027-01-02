import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mk, REFRESH, rig, show } from './rig';

describe('brand', () => {
  /**
   * @req FR:reactor/board-page/open.brand
   * @req FR:reactor/board-page/look.titlebar.title
   */
  it('shows the scope as the heading with no count and no eyebrow, and Xerilium only in the footer line', async () => {
    await show(rig([mk(1, 'approval')]));
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1).toHaveTextContent(/^Reactor$/);
    const head = screen.getByRole('banner');
    expect(head.querySelector('.rx-eyebrow')).toBeNull();
    expect(head).not.toHaveTextContent('Catalyst');
    expect(head).not.toHaveTextContent('Xerilium');
    expect(within(screen.getByRole('group', { name: 'Repository links' })).queryByText(/Xerilium/)).toBeNull();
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

describe('top bar and rail', () => {
  /** @req FR:reactor/board-page/state.refresh.tip */
  it('shows Refresh as an icon button, and no Run button while nothing is marked', async () => {
    await show(rig([mk(1, 'approval')]));
    expect(screen.getByRole('button', { name: REFRESH })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Run/ })).toBeNull();
  });
  /** @req FR:reactor/board-page/filter.scope.active */
  it('titles the page by the picked collection and selects exactly its repos on a tile click', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    await show(rig([mk(1, 'approval'), mk(2, 'review', {}, { collection: 'Other', repo: 'acme/zed' })]));
    await user.click(screen.getByRole('button', { name: /^Other \d/ }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Other');
    expect(screen.queryByRole('link', { name: '1' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Other \d/ }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Reactor');
  });
});
