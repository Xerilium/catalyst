import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

// @req FR:reactor/board-page/look.dialog.focus
describe('a dialog gives the focus back', () => {
  it('to the control that opened it when it closes with Esc', async () => {
    const user = userEvent.setup();
    const pr = (n: number, name: string) => mk(n, 'approval', { milestone: { name } } as never, { action: 'approve', minutes: 1 });
    const rows = [pr(1, 'v1'), pr(2, 'v2')];
    await show(rig(rows, { open: { approval: true } } as never));
    const start = screen.getByTestId('focus-start');
    start.focus();
    await user.keyboard('{Enter}');
    await screen.findByTestId('pre-focus');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(start).toHaveFocus());
  });
});
