import { render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { view, drive, page, ring } from './driverRig';

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '/'); });

const items = async () => (await screen.findAllByRole('menuitem')).map((i) => i.textContent);

describe('where the commands are', () => {
  // @req FR:reactor/board-page/look.header.refresh.menu
  it('offers Refresh, Refresh all, and Start sweep on the PR list', async () => {
    const user = userEvent.setup();
    const d = await page();
    await user.click(screen.getByRole('button', { name: 'More ways to refresh' }));
    expect(await items()).toEqual(['Refresh', 'Refresh all', 'Start sweep']);
    await user.click(screen.getByRole('menuitem', { name: 'Start sweep' }));
    await waitFor(() => expect(d.host.sweepNow).toHaveBeenCalledWith(['acme/app#1']));
  });
  // @req FR:reactor/sweep-driver/status.menu
  it.each([
    ['running', view(), 'Running', ['Start sweep', 'Refresh', 'Refresh all', 'Pause', 'Finish current work, then stop', 'Stop and save', 'Settings']],
    ['off', view({ enabled: false }), 'Disabled', ['Start sweep', 'Refresh', 'Refresh all', 'Start', 'Pause', 'Finish current work, then stop', 'Stop and save', 'Settings']],
    ['off and paused', view({ enabled: false, state: 'paused' }), 'Disabled', ['Start sweep', 'Refresh', 'Refresh all', 'Start', 'Resume', 'Finish current work, then stop', 'Stop and save', 'Settings']],
  ])('lists the flyout commands while %s', async (_n, v, word, want) => {
    const user = userEvent.setup();
    const d = await page(drive(v));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: `Auto-sweep: ${word}. Open menu` }));
    expect(await items()).toEqual(want);
    await user.click(screen.getByRole('menuitem', { name: 'Refresh all' }));
    await waitFor(() => expect(d.r.h.act).toHaveBeenCalledWith({ type: 'refresh' }));
    cleanup();
  });
  // @req FR:reactor/sweep-driver/status.menu
  it.each([
    ['running', view(), 'Running', ['Start sweep', 'Refresh all', 'Pause', 'Finish current work, then stop', 'Stop and save']],
    ['off', view({ enabled: false }), 'Disabled', ['Start sweep', 'Refresh all', 'Start', 'Pause', 'Finish current work, then stop', 'Stop and save']],
  ])('lists the Settings commands while %s', async (_n, v, word, want) => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/settings');
    await page(drive(v));
    await user.click(await screen.findByRole('button', { name: `Auto-sweep: ${word}. Open menu` }));
    expect(await items()).toEqual(want);
  });
});
