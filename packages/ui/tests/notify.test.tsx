import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupId, QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { NotifyProvider, NotifyTray, TOAST_MS, useNotify, type NoticeInput } from '../src/notify';
import { FlyoutRoot } from '../src/flyout';
import { QueuePage, type QueueHost } from '../src';
import { ready } from './rig';

let push: (n: NoticeInput) => void = () => undefined;
function Grab() { const p = useNotify(); if (p) push = p; return null; }
function Rig({ place = 'rail', root }: { place?: 'rail' | 'top'; root?: boolean }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const tray: ReactNode = <><Grab /><NotifyTray place={place} /></>;
  return (
    <FluentProvider theme={webLightTheme}>
      <NotifyProvider>
        <nav className="rx-rail">{root ? <FlyoutRoot value={el}>{tray}</FlyoutRoot> : tray}</nav>
        <div data-testid="region" ref={setEl} />
        <button type="button">Elsewhere</button>
      </NotifyProvider>
    </FluentProvider>
  );
}
const say = (n: NoticeInput) => act(() => push(n));
const bell = () => screen.getByRole('button', { name: /^Notifications/ });

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.useRealTimers());

describe('notifications tray', () => {
  /**
   * @req FR:reactor/board-page/notify
   * @req FR:reactor/board-page/notify.toast
   * @req FR:reactor/board-page/act.mark.live
   */
  it('shows a new notice beside the bell for 5 seconds, then keeps it in the tray as unread', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Rig />);
    expect(bell()).toHaveAccessibleName('Notifications');
    say({ text: 'Asked for a review.' });
    expect(screen.getByRole('status')).toHaveTextContent('Asked for a review.');
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    await act(async () => { vi.advanceTimersByTime(TOAST_MS - 100); });
    expect(screen.getByRole('status')).toHaveTextContent('Asked for a review.');
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(screen.queryByRole('status')).toBeNull();
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
  });

  /** @req FR:reactor/board-page/notify.error */
  it('keeps an error beside the bell until it is dismissed, in an alert region', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    render(<Rig />);
    say({ text: 'GitHub refused the label.', kind: 'error' });
    await act(async () => { vi.advanceTimersByTime(TOAST_MS * 3); });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('GitHub refused the label.');
    await user.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
  });

  /**
   * @req FR:reactor/board-page/notify.list
   * @req FR:reactor/board-page/notify.keys
   * @req FR:reactor/board-page/notify.error
   */
  it('opens the list on Enter, newest first with kind, text, and time, and closes on Esc with the focus back and the notices read', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    say({ text: 'First.' });
    say({ text: 'Broke.', kind: 'error' });
    bell().focus();
    await user.keyboard('{Enter}');
    const list = screen.getByRole('dialog', { name: 'Notifications' });
    expect(screen.queryByRole('alert')).toBeNull();
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.rx-ntext')?.textContent)).toEqual(['Broke.', 'First.']);
    expect(within(items[0]!).getByRole('img', { name: 'Error' })).toBeInTheDocument();
    expect(within(items[1]!).getByRole('img', { name: 'Done' })).toBeInTheDocument();
    expect(within(items[0]!).getByText('Now')).toBeInTheDocument();
    await waitFor(() => expect(list).toContainElement(document.activeElement as HTMLElement));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull();
    await waitFor(() => expect(bell()).toHaveFocus());
    expect(bell()).toHaveAccessibleName('Notifications');
  });

  /** @req FR:reactor/board-page/notify.list */
  it('dismisses one notice, marks all read, and clears all, and offers each only when it does something', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    say({ text: 'One.' });
    say({ text: 'Two.' });
    await user.click(bell());
    const list = screen.getByRole('dialog', { name: 'Notifications' });
    await user.click(within(list).getByRole('button', { name: 'Dismiss: Two.' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: 'Mark all read' }));
    expect(within(list).queryByRole('button', { name: 'Mark all read' })).toBeNull();
    expect(bell()).toHaveAccessibleName('Notifications');
    await user.click(within(list).getByRole('button', { name: 'Clear all' }));
    expect(within(list).queryByRole('listitem')).toBeNull();
    expect(within(list).queryByRole('button', { name: 'Clear all' })).toBeNull();
    expect(list).toHaveTextContent('No notifications.');
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull();
  });

  /** @req FR:reactor/board-page/act.mark.undo */
  it('takes back a notice from its Undo, in the toast or the list', async () => {
    const user = userEvent.setup();
    const undo = vi.fn();
    render(<Rig />);
    say({ text: 'Snoozed.', undo });
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledTimes(1);
    say({ text: 'Added a label.', undo });
    await user.click(bell());
    await user.click(within(screen.getByRole('dialog', { name: 'Notifications' })).getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledTimes(2);
  });

  /** @req FR:reactor/board-page/notify.session */
  it('keeps the notices for the session, without Undo', async () => {
    const { unmount } = render(<Rig />);
    say({ text: 'Kept.', undo: () => undefined });
    unmount();
    render(<Rig />);
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    const user = userEvent.setup();
    await user.click(bell());
    const list = screen.getByRole('dialog', { name: 'Notifications' });
    expect(list).toHaveTextContent('Kept.');
    expect(within(list).queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  /**
   * @req FR:reactor/board-page/notify.place
   * @req FR:reactor/app/pane.layer.region
   */
  it('opens the toast and the list in the board region, beside the pane', async () => {
    const user = userEvent.setup();
    render(<Rig root />);
    say({ text: 'Placed.' });
    expect(screen.getByTestId('region')).toContainElement(screen.getByRole('status'));
    await user.click(bell());
    expect(screen.getByTestId('region')).toContainElement(screen.getByRole('dialog', { name: 'Notifications' }));
  });
});

const NOW = Date.parse('2026-12-01T12:00:00Z');
const mk = (n: number, group: GroupId = 'review'): QueueRow => ({ url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group, detail: { subject: `Subject ${n}` } });
const host = (): QueueHost => ({
  queue: async () => ({ v: 1, at: new Date(NOW).toISOString(), rows: [mk(1)], pendingLive: [], stalled: 0, hidden: 0, collections: [] } as unknown as QueueList),
  subscribe: () => () => undefined, act: async () => undefined, open: () => undefined,
});

describe('tray place', () => {
  afterEach(() => localStorage.clear());
  /** @req FR:reactor/board-page/notify.place */
  it('puts the bell in the rail above the capacity gauge when the rail shows, and in the top bar when it is hidden', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    const first = render(<QueuePage host={host()} now={() => NOW} />);
    await ready();
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByRole('button', { name: /^Notifications/ })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: /^Notifications/ })).toBeNull();
    first.unmount();
    localStorage.setItem('reactor.nav', JSON.stringify({ hidden: true, wide: true }));
    render(<QueuePage host={host()} now={() => NOW} />);
    await ready();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(within(screen.getByRole('banner')).getByRole('button', { name: /^Notifications/ })).toBeInTheDocument();
  });
});
