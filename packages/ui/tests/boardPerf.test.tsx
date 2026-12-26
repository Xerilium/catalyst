import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const draws = vi.hoisted(() => ({ n: 0 }));
vi.mock('../src/icons', async (orig) => {
  const m = await orig<typeof import('../src/icons')>();
  return { ...m, RepoIcon: (p: Parameters<typeof m.RepoIcon>[0]) => { draws.n++; return m.RepoIcon(p); } };
});
afterEach(() => { draws.n = 0; });

// @req FR:reactor/board-page/look.perf
describe('a board of 400 PRs', () => {
  it('draws the one row that changes when a row opens, not the 400', async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 400 }, (_, i) => mk(i + 1, 'approval', { why: 'Needs a look.' } as never, { action: 'approve', minutes: 1 }));
    await show(rig(rows, { open: { approval: true } } as never));
    await waitFor(() => expect(document.querySelectorAll('.rx-row').length).toBeGreaterThan(50));
    const first = document.querySelector('.rx-chev') as HTMLElement | null;
    if (!first) throw new Error('no row can open');
    await new Promise((r) => setTimeout(r, 50));
    draws.n = 0;
    await user.click(first);
    await waitFor(() => expect(first.getAttribute('aria-expanded')).toBe('true'));
    expect(draws.n).toBeLessThanOrEqual(6);
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(50);
  });
});
