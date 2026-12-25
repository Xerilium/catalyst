import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

describe('why a PR is in My WIP', () => {
  const rows = () => [
    mk(1, 'my-wip', { wip: true, wipAt: '2026-12-10T00:00:00Z' }),
    mk(2, 'my-wip', { agent: 'https://x/s/2', agentTitle: 'Fix hubs' }),
    mk(3, 'my-wip', { agent: 'https://x/s/3' }),
    mk(4, 'my-wip', { wip: true, agent: 'https://x/s/4' }),
  ];
  const state = { open: { 'my-wip': true } };
  const rowOf = (n: number) => screen.getByRole('link', { name: String(n) }).closest('li') as HTMLElement;
  /** @req FR:reactor/board-page/open.groups.wip.reason */
  it('says WIP label or Agent session open on each row, with the session title when known', async () => {
    await show(rig(rows(), state));
    expect(within(rowOf(1)).getByText('WIP label')).toBeInTheDocument();
    expect(within(rowOf(1)).queryByText(/Agent session open/)).toBeNull();
    expect(within(rowOf(2)).getByText('Agent session open: Fix hubs')).toBeInTheDocument();
    expect(within(rowOf(3)).getByText('Agent session open')).toBeInTheDocument();
    expect(within(rowOf(4)).getByText('WIP label')).toBeInTheDocument();
    expect(within(rowOf(4)).getByText('Agent session open')).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/open.groups.wip.reason */
  it('repeats the reason in the Status of the details', async () => {
    const user = userEvent.setup();
    await show(rig(rows(), state));
    await user.click(within(rowOf(2)).getByRole('button', { name: 'Toggle details' }));
    expect(within(rowOf(2)).getAllByText('Agent session open: Fix hubs').length).toBeGreaterThan(1);
  });
});
