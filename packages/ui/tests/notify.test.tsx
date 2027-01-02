import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { a11yFaults } from './a11y';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupId, QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { Fail, blockedOf, groupKeyOf, groupTitleOf, listPlace, toastPlace, NotifyProvider, NotifyTray, TOAST_MS, useNotify, useNotifyApi, type Blocked, type HostNotice, type NoticeInput } from '../src/notify';
import { FlyoutRoot } from '../src/flyout';
import { QueuePage, type QueueHost } from '../src';
import { ready } from './rig';

let push: (n: NoticeInput) => void = () => undefined;
let tray: ReturnType<typeof useNotifyApi>;
function Grab() { const p = useNotify(); tray = useNotifyApi(); if (p) push = p; return null; }
function Rig({ place = 'rail', root, blocked }: { place?: 'rail' | 'top'; root?: boolean; blocked?: Blocked }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const tray: ReactNode = <><Grab /><NotifyTray place={place} blocked={blocked} /></>;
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

// @req FR:reactor/board-page/notify.fail
describe('a failure of one action', () => {
  it('shows as one error notice that its text replaces and an empty text clears, and as a line in place outside a tray', async () => {
    const { rerender } = render(<NotifyProvider><Fail id='x' text='First.' /><NotifyTray place='rail' /></NotifyProvider>);
    expect(await screen.findByText('First.')).toBeInTheDocument();
    rerender(<NotifyProvider><Fail id='x' text='Second.' /><NotifyTray place='rail' /></NotifyProvider>);
    expect(await screen.findByText('Second.')).toBeInTheDocument();
    expect(screen.queryByText('First.')).toBeNull();
    rerender(<NotifyProvider><Fail id='x' text='' /><NotifyTray place='rail' /></NotifyProvider>);
    await waitFor(() => expect(screen.queryByText('Second.')).toBeNull());
  });
  it('draws the words in place when no tray is there', () => {
    render(<Fail id='y' text='Could not stop it.' />);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not stop it.');
  });
});

describe('notifications tray', () => {
  // @req FR:reactor/board-page/look.a11y
  it('names every control of the tray, with a notice, its action, and its list open', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    say({ text: 'Asked for a review.', action: { label: 'Try again', run: () => undefined } });
    await user.click(bell());
    expect(a11yFaults()).toEqual([]);
  });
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
    await user.click(within(alert).getByRole('button', { name: 'Close' }));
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
    await user.click(within(list).getByRole('button', { name: 'Dismiss all' }));
    expect(within(list).queryByRole('listitem')).toBeNull();
    expect(within(list).queryByRole('button', { name: 'Dismiss all' })).toBeNull();
    expect(list).toHaveTextContent('Nothing to display');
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

  /** @req FR:reactor/board-page/notify.toast.layout */
  it('puts the action under the text as a filled button, and the close icon at the top end that only closes the toast', async () => {
    const user = userEvent.setup();
    const act = vi.fn();
    render(<Rig />);
    say({ text: 'The AI test failed.', kind: 'error', undo: act });
    const toast = screen.getByRole('alert');
    const body = toast.querySelector('.rx-nbody')!;
    expect([...body.children].map((c) => c.className)).toEqual(['rx-ntext', 'rx-nact']);
    const cta = within(body as HTMLElement).getByRole('button', { name: 'Undo' });
    expect(cta).toHaveAttribute('data-appearance', 'primary');
    expect(toast.querySelector('.rx-markin')!.lastElementChild).toBe(within(toast).getByRole('button', { name: 'Close' }));
    expect(within(toast).queryByRole('button', { name: /delete|remove/i })).toBeNull();
    await user.click(within(toast).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alert')?.textContent ?? '').toBe('');
    await user.click(bell());
    expect(within(screen.getByRole('dialog', { name: 'Notifications' })).getByText('The AI test failed.')).toBeInTheDocument();
  });

  /** @req FR:reactor/board-page/notify.toast.flyout */
  it('closes the toast when the Sweep flyout opens', () => {
    render(<Rig />);
    say({ text: 'Done.' });
    expect(screen.getByRole('status')).toHaveTextContent('Done.');
    act(() => { window.dispatchEvent(new Event('rx-flyout-open')); });
    expect(screen.queryByText('Done.')).toBeNull();
    say({ text: 'Later.' });
    expect(screen.getByRole('status')).toHaveTextContent('Later.');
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

describe('notifications list place', () => {
  const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  const ROOT = rect(232, 52, 1074, 1180);
  /** @req FR:reactor/board-page/notify.list.place */
  it('opens above a rail bell, aligned to its start edge, and inside the window', () => {
    expect(listPlace('rail', rect(8, 1058, 223, 1094), ROOT)).toEqual({ left: -224, bottom: 128, maxHeight: 992 });
  });
  /** @req FR:reactor/board-page/notify.list.place */
  it('opens below a top bar bell, aligned to its end edge when its start edge would push the list out of the region', () => {
    const top = rect(1000, 8, 1032, 40);
    const p = listPlace('top', top, rect(0, 52, 1074, 1180));
    expect(p).toMatchObject({ left: 1032 - 360, top: -6 });
    expect(listPlace('top', rect(100, 8, 132, 40), rect(0, 52, 1074, 1180))).toMatchObject({ left: 100 });
  });
  /** @req FR:reactor/board-page/notify.toast.place */
  it.each([
    ['a wide rail', rect(8, 1058, 223, 1094), ROOT],
    ['a narrow rail', rect(8, 1058, 48, 1098), rect(64, 52, 1074, 1180)],
    ['a narrow window', rect(8, 700, 48, 740), rect(64, 52, 520, 800)],
  ])('puts the toast above the bell of %s, at the start edge of the bell, with the arrow at its icon, beside the pane', (_, bell, root) => {
    const p = toastPlace('rail', bell, root);
    // Start edge at the bell, in window terms.
    expect(root.left + p.left).toBe(bell.left);
    // Above the bell: the bottom of the toast is over the top of the bell.
    expect(root.bottom - p.bottom!).toBeLessThan(bell.top);
    expect(p.top).toBeUndefined();
    // The arrow points at the icon of the bell.
    expect(root.left + p.left + p.arrow).toBe(bell.left + 20);
    // The end edge stays before the pane, which starts at the end of the region.
    expect(root.left + p.left + p.maxWidth).toBeLessThanOrEqual(root.right);
  });
  /** @req FR:reactor/board-page/notify.toast.place */
  it('puts the toast below a top bar bell, inside the region, with the arrow at the bell', () => {
    const bell = rect(300, 8, 332, 40);
    const root = rect(0, 52, 600, 800);
    const p = toastPlace('top', bell, root);
    expect(p.bottom).toBeUndefined();
    expect(root.top + p.top!).toBeGreaterThan(bell.bottom);
    expect(p.left).toBeGreaterThanOrEqual(0);
    expect(p.left + p.maxWidth).toBeLessThanOrEqual(600);
    expect(p.left + p.arrow).toBe(316);
  });
  /** @req FR:reactor/board-page/notify.toast.place */
  it('draws the toast arrow down at a rail bell and up at a top bar bell', () => {
    const { unmount } = render(<Rig root />);
    say({ text: 'Asked for a review.' });
    expect(screen.getByRole('status').querySelector('.rx-narrow')).toHaveAttribute('data-to', 'down');
    unmount();
    render(<Rig place="top" root />);
    say({ text: 'Asked for a review.' });
    expect(screen.getByRole('status').querySelector('.rx-narrow')).toHaveAttribute('data-to', 'up');
  });
  /** @req FR:reactor/board-page/notify.toast.place */
  it('places the toast in the board region, not by the fixed rule of the shared toast line that loads later', () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'notify.css'), 'utf8');
    // The shared `.rx-toast2` rule is fixed to the window; the tray toast must win with a more specific rule.
    expect(css).toMatch(/^\.rx-toast2\.rx-ntoast \{ position: absolute;/m);
    expect(css).not.toMatch(/^\.rx-ntoast[ .:[{]/m);
  });
});

describe('host notices', () => {
  const h = (id: string, text = 'Auto-sweep paused: Boom.', action?: string): HostNotice => ({ id, text, kind: 'error', at: '2026-12-17T10:00:00.000Z', ...(action ? { action } : {}) });
  const sync = (list: HostNotice[]) => act(() => tray!.sync(list));
  /**
   * @req FR:reactor/board-page/notify.host
   * @req FR:reactor/board-page/notify.action
   */
  it('adds each host notice once, follows its text, runs its action, and keeps a dismissed one gone while the host keeps it', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    render(<Rig />);
    act(() => tray!.onAction(run));
    sync([h('breaker', undefined, 'Resume')]);
    sync([h('breaker', undefined, 'Resume')]);
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Resume' }));
    expect(run).toHaveBeenCalledWith('breaker', undefined);
    sync([h('breaker', 'Auto-sweep paused: Boom again.', 'Resume')]);
    await user.click(bell());
    const l = screen.getByRole('dialog', { name: 'Notifications' });
    expect(within(l).getAllByRole('listitem').map((li) => li.querySelector('.rx-ntext')?.textContent)).toEqual(['Auto-sweep paused: Boom again.']);
    await user.click(within(l).getByRole('button', { name: /^Dismiss: Auto-sweep paused/ }));
    sync([h('breaker', undefined, 'Resume')]);
    expect(screen.queryByText(/Auto-sweep paused/)).toBeNull();
    // Once the host drops it, the same cause shows again when it comes back.
    sync([]);
    sync([h('breaker', undefined, 'Resume')]);
    expect(screen.getAllByText('Auto-sweep paused: Boom.').length).toBeGreaterThan(0);
    sync([]);
    expect(screen.queryByText('Auto-sweep paused: Boom.')).toBeNull();
  });
  /** @req FR:reactor/board-page/notify.host.collection */
  it('keeps one entry for each collection and updates it in place as the host changes its words', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    const c = (id: string, text: string): HostNotice => ({ id, text, kind: 'warning', at: '2026-12-17T10:00:00.000Z' });
    sync([c('collection:Core', 'Core: added acme/app.'), c('collection:Labs', 'Labs: renamed.')]);
    sync([c('collection:Core', 'Core: added acme/app and acme/web.'), c('collection:Labs', 'Labs: renamed.')]);
    await user.click(bell());
    const l = screen.getByRole('dialog', { name: 'Notifications' });
    expect(within(l).getAllByRole('listitem').map((li) => li.querySelector('.rx-ntext')?.textContent).sort()).toEqual(['Core: added acme/app and acme/web.', 'Labs: renamed.']);
    sync([c('collection:Core', 'Core: added acme/app and acme/web.')]);
    expect(within(l).getAllByRole('listitem')).toHaveLength(1);
  });
  /**
   * @req FR:reactor/board-page/notify.resolved
   * @req FR:reactor/board-page/notify.resolved.keep
   */
  it.each([
    ['setup:c/r', 'C / r needs cloud setup.', 'Set up cloud', 'Cloud set up'],
    ['setup:c/s', 'C / s needs cloud setup.', 'Set up cloud', 'Switched to Local'],
    ['check', "AI actions can't run: Sign in to Claude Code.", 'Set up Auto-sweep', 'Signed in'],
    ['local:run1', 'The cloud run of c / r #1 stopped.', 'Run on this computer', 'Running on this computer'],
    ['breaker', 'Auto-sweep paused: Boom.', 'Resume', 'Resumed'],
  ])('shows the %s notice as resolved in place, muted, with a check and the outcome, no action, and not unread', async (id, text, action, outcome) => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([h(id, text, action)]);
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    await user.click(bell());
    sync([{ ...h(id, text), resolved: outcome }]);
    // The toast of the open notice goes once it is resolved.
    expect(screen.queryByRole('alert')).toBeNull();
    const l = screen.getByRole('dialog', { name: 'Notifications' });
    const item = within(l).getByRole('listitem');
    expect(item).toHaveAttribute('data-resolved', 'true');
    expect(item).not.toHaveAttribute('data-unread');
    expect(within(item).getByRole('img', { name: 'Resolved' })).toBeInTheDocument();
    expect(item).toHaveTextContent(text);
    expect(item).toHaveTextContent(`Resolved: ${outcome}`);
    expect(within(item).queryByRole('button', { name: action })).toBeNull();
    // It stays after the host drops it, while the list is open.
    sync([]);
    expect(within(l).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(l).getByRole('button', { name: 'Dismiss all' }));
    expect(within(screen.getByRole('dialog', { name: 'Notifications' })).queryByRole('listitem')).toBeNull();
  });
  /** @req FR:reactor/board-page/notify.resolved */
  it('adds no notice that the host resolved before the page saw it open, and opens a resolved one again when its cause comes back', async () => {
    render(<Rig />);
    sync([{ ...h('check'), resolved: 'Signed in' }]);
    expect(tray!.items).toHaveLength(0);
    sync([h('breaker', undefined, 'Resume')]);
    sync([{ ...h('breaker'), resolved: 'Resumed' }]);
    sync([h('breaker', undefined, 'Resume')]);
    expect(tray!.items).toEqual([expect.objectContaining({ hostId: 'breaker', action: 'Resume' })]);
    expect(tray!.items[0]!.resolved).toBeUndefined();
  });
});

describe('grouped notices', () => {
  const fail = (repo: string, n: number, why = 'catalyst pr N failed: Error: gh api failed.'): HostNotice => ({ id: `status:${repo}#${n}`, text: `Could not update ${repo} PR ${n}. ${why.replace('N', String(n))}`, kind: 'error', at: new Date(Date.UTC(2026, 11, 17, 10, n)).toISOString(), action: 'Details' });
  const sync = (list: HostNotice[]) => act(() => tray!.sync(list));
  const rows = () => within(screen.getByRole('dialog', { name: 'Notifications' })).getAllByRole('listitem').filter((li) => !li.closest('.rx-nsub'));
  /** @req FR:reactor/board-page/notify.group */
  it('keeps one notice of an error one row, and joins a second of the same cause into a group', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([fail('FinOps hubs', 1)]);
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    sync([1, 2].map((n) => fail('FinOps hubs', n)));
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    await user.click(bell());
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('· 2 times');
  });
  /** @req FR:reactor/board-page/notify.group.reason */
  it("shows the most common reason of the host under a group, so it says what failed", async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([1, 2, 3].map((n) => ({ ...fail("FinOps hubs", n), group: "run.failed:finops", groupTitle: "Runs failed in FinOps hubs", groupReason: "Sign in to GitHub" })));
    await user.click(bell());
    expect(rows()[0]!.querySelector(".rx-ngroupreason")).toHaveTextContent("Sign in to GitHub");
    expect(rows()[0]).toHaveTextContent("Runs failed in FinOps hubs · 3 times");
  });
  /** @req FR:reactor/board-page/notify.group @req FR:reactor/board-page/notify.group.toast */
  it('groups 2 notices of the same error in one repo into one row with the count, which opens to each PR and dismisses them all', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([1].map((n) => fail('FinOps hubs', n)));
    sync([1, 2].map((n) => fail('FinOps hubs', n)));
    // One toast for the group, as it forms.
    expect(screen.getByRole('alert')).toHaveTextContent('Could not update FinOps hubs PRs · 2 times');
    sync([1, 2, 3, 4, 5].map((n) => fail('FinOps hubs', n)));
    // No toast for a later notice of the group: the toast still names the group.
    expect(screen.getByRole('alert')).toHaveTextContent('Could not update FinOps hubs PRs · 2 times');
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    await user.click(bell());
    const [row] = rows();
    expect(rows()).toHaveLength(1);
    expect(row).toHaveTextContent('Could not update FinOps hubs PRs · 5 times');
    await user.click(within(row!).getByRole('button', { name: 'Show 5' }));
    expect(row!.querySelectorAll('.rx-nsub > li')).toHaveLength(5);
    expect(row!.querySelectorAll('.rx-nsub button')).not.toHaveLength(0);
    expect([...row!.querySelectorAll('.rx-nsub > li')].every((li) => within(li as HTMLElement).queryByRole('button', { name: 'Details' }))).toBe(true);
    // Details of the group opens one flyout for each PR of it. @req FR:reactor/board-page/notify.details.group
    const seen = vi.fn();
    act(() => tray!.onDetails(seen));
    await user.click(within(row!).getAllByRole('button', { name: 'Details' })[0]!);
    expect(seen).toHaveBeenCalledWith([5, 4, 3, 2, 1].map((n) => `status:FinOps hubs#${n}`), 'Could not update FinOps hubs PRs');
    await user.click(bell());
    const [again] = rows();
    await user.click(within(again!).getByRole('button', { name: 'Dismiss all: Could not update FinOps hubs PRs' }));
    expect(tray!.items).toHaveLength(0);
  });
  /** @req FR:reactor/board-page/notify.group */
  it('keeps different repos and different errors apart', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([...[1, 2, 3, 4].map((n) => fail('FinOps hubs', n)), ...[5, 6, 7, 8].map((n) => fail('Toolkit', n)), ...[9, 10, 11, 12].map((n) => fail('FinOps hubs', n, 'catalyst pr N failed: SyntaxError: Unexpected end of JSON input.'))]);
    await user.click(bell());
    expect(rows().map((r) => r.querySelector('.rx-ntext')!.textContent)).toEqual(['Could not update FinOps hubs PRs · 4 times', 'Could not update Toolkit PRs · 4 times', 'Could not update FinOps hubs PRs · 4 times']);
  });
  /** @req FR:reactor/board-page/notify.group @req FR:reactor/sweep-driver/block.resolve */
  it('shows a group as resolved only when each notice of it is resolved', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([1, 2, 3, 4].map((n) => fail('FinOps hubs', n)));
    sync([...[1, 2, 3].map((n) => ({ ...fail('FinOps hubs', n), resolved: 'Status updated' })), fail('FinOps hubs', 4)]);
    await user.click(bell());
    expect(rows()[0]).not.toHaveAttribute('data-resolved');
    sync([1, 2, 3, 4].map((n) => ({ ...fail('FinOps hubs', n), resolved: 'Status updated' })));
    expect(rows()[0]).toHaveAttribute('data-resolved', 'true');
    expect(rows()[0]).toHaveTextContent('Resolved: Status updated');
  });
});

describe('host notice group', () => {
  const g = (n: number, over: Partial<HostNotice> = {}): HostNotice => ({ id: `status:o/hub#${n}`, text: `Words that differ on PR ${n} and would split a text key ${'x'.repeat(n)}.`, kind: 'error', at: new Date(Date.UTC(2026, 11, 17, 10, n)).toISOString(), group: 'status.install-failed:o/hub', groupTitle: 'Status update failed for Hub PRs', ...over });
  const sync = (list: HostNotice[]) => act(() => tray!.sync(list));
  const rows = () => within(screen.getByRole('dialog', { name: 'Notifications' })).getAllByRole('listitem').filter((li) => !li.closest('.rx-nsub'));
  /** @req FR:reactor/board-page/notify.group.host */
  it('keys a notice by its host group, and by its words only when it has none', () => {
    const a = { kind: 'error' as const, text: 'One thing on PR 1.', group: 'code:o/hub' };
    const b = { kind: 'error' as const, text: 'Another thing entirely on PR 2.', group: 'code:o/hub' };
    expect(groupKeyOf(a)).toBe(groupKeyOf(b));
    expect(groupKeyOf({ ...b, group: 'code:o/other' })).not.toBe(groupKeyOf(a));
    // The kind rule stays: a notice that is not a warning or an error never groups.
    expect(groupKeyOf({ kind: 'info', text: 'x', group: 'code:o/hub' } as never)).toBeUndefined();
    const { group: _g, ...plain } = a;
    expect(groupKeyOf(plain)).toBe(groupKeyOf({ ...plain, text: 'One thing on PR 9.' }));
    expect(groupTitleOf({ text: 'Words here on PR 1.', groupTitle: 'The host title' })).toBe('The host title');
    expect(groupTitleOf({ text: 'Status update failed for FH 1213.' })).toBe('Status update failed for FH PRs');
  });
  /** @req FR:reactor/board-page/notify.group.host */
  it('groups notices by the host group whatever their words, titles the group with the host title, and keeps a resolved member in it', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([1, 2, 3, 4].map((n) => g(n)));
    await user.click(bell());
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('Status update failed for Hub PRs');
    // One member resolves: it stays in the group.
    sync([{ ...g(1), resolved: 'Status updated' }, g(2), g(3), g(4)]);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).not.toHaveAttribute('data-resolved');
    // The host drops the resolved member: the page keeps it, still in its group.
    sync([g(2), g(3), g(4)]);
    expect(rows()).toHaveLength(1);
    await user.click(within(rows()[0]!).getAllByRole('button').find((b) => b.getAttribute('aria-expanded') === 'false')!);
    expect(within(screen.getByRole('dialog', { name: 'Notifications' })).getAllByText(/PR 1/).length).toBeGreaterThan(0);
  });
  it('keeps one notice of a host group one row', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([g(1)]);
    await user.click(bell());
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).not.toHaveTextContent('times');
  });
});

describe('bell icon', () => {
  /** @req FR:reactor/board-page/notify.icon */
  it('shows the outline bell, then the filled bell while an error is unread or Auto-sweep is blocked', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Rig />);
    expect(bell().querySelector('[data-icon]')).toHaveAttribute('data-icon', 'outline');
    say({ text: 'Asked for a review.' });
    expect(bell().querySelector('[data-icon]')).toHaveAttribute('data-icon', 'outline');
    say({ text: 'GitHub refused the label.', kind: 'error' });
    expect(bell().querySelector('[data-icon]')).toHaveAttribute('data-icon', 'filled');
    expect(bell()).toHaveAttribute('data-alert', 'true');
    // Reading the list makes the error read.
    act(() => tray!.readAll());
    expect(bell().querySelector('[data-icon]')).toHaveAttribute('data-icon', 'outline');
    unmount();
    render(<Rig place="top" blocked={{ reason: 'Blocked.', actions: [] }} />);
    expect(bell().querySelector('[data-icon]')).toHaveAttribute('data-icon', 'filled');
  });
});

describe('a blocked Auto-sweep', () => {
  /** @req FR:reactor/board-page/notify.blocked */
  it('shows the bell in the error color, and the reason and its actions first in the list', async () => {
    const user = userEvent.setup();
    const fix = vi.fn();
    render(<Rig blocked={{ reason: 'Claude Code is not signed in.', actions: [{ label: 'Set up', icon: <span />, run: fix }] }} />);
    say({ text: 'Older.' });
    expect(bell()).toHaveAttribute('data-blocked', 'true');
    expect(bell()).toHaveAccessibleName(/^Notifications\. Auto-sweep is waiting/);
    await user.click(bell());
    const list = screen.getByRole('dialog', { name: 'Notifications' });
    const alert = within(list).getByRole('alert');
    expect(alert).toHaveTextContent('Claude Code is not signed in.');
    expect(alert.compareDocumentPosition(within(list).getByRole('list')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(within(alert).getByRole('button', { name: 'Set up' }));
    expect(fix).toHaveBeenCalledTimes(1);
  });
  /**
   * @req FR:reactor/board-page/notify.blocked
   * @req FR:reactor/board-page/notify.action
   */
  it('reads the block of the view with only the action of its notice', () => {
    const run = vi.fn();
    const d = (blocked?: { reason: string; notice?: string }, notices: unknown[] = [], prompts: unknown[] = []) => ({ view: { blocked, notices, prompts } }) as never;
    expect(blockedOf(undefined, run)).toBeUndefined();
    expect(blockedOf(d(), run)).toBeUndefined();
    const check = blockedOf(d({ reason: "AI actions can't run.", notice: 'check' }, [{ id: 'check', at: '', kind: 'error', text: 'x', action: { label: 'Set up Auto-sweep', open: 'auto-setup' } }]), run)!;
    expect(check).toMatchObject({ reason: "AI actions can't run.", notice: 'check' });
    expect(check.actions.map((x) => x.label)).toEqual(['Set up Auto-sweep']);
    check.actions[0]!.run();
    expect(run).toHaveBeenCalledWith('check');
    // A cause with no notice action offers no made-up action.
    expect(blockedOf(d({ reason: 'Another Reactor runs the sweep.' }), run)!.actions).toEqual([]);
  });
  /** @req FR:reactor/board-page/notify.blocked */
  it('shows no error color and no reason while not blocked', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    expect(bell()).not.toHaveAttribute('data-blocked');
    await user.click(bell());
    expect(within(screen.getByRole('dialog', { name: 'Notifications' })).queryByRole('alert')).toBeNull();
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
  /** @req FR:reactor/board-page/notify.active */
  it('keeps the bell an active control with an empty tray and in a rail off the board, as Settings is', () => {
    render(<FluentProvider theme={webLightTheme}><NotifyProvider><nav className="rx-rail" data-disabled><NotifyTray place="rail" /></nav></NotifyProvider></FluentProvider>);
    const b = bell();
    expect(b).not.toBeDisabled();
    expect(b).not.toHaveAttribute('disabled');
    expect(b).not.toHaveAttribute('aria-disabled');
    expect(b.className).not.toMatch(/disabled/i);
    // The rail dims only the tiles that are not app controls; the bell is one, as Settings is.
    expect(b).toHaveAttribute('data-gear');
    const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8') + readFileSync(join(__dirname, '..', 'src', 'notify.css'), 'utf8');
    for (const rule of css.match(/[^{}]*\{[^}]*opacity:\s*\.?\d[^}]*\}/g) ?? []) {
      const sel = rule.slice(0, rule.indexOf('{'));
      expect(sel).not.toMatch(/rx-bell/);
      if (/rx-rail\[data-disabled\][^,]*rx-tile/.test(sel)) expect(sel).toContain(':not([data-gear])');
    }
  });
});

describe('notice grouping key', () => {
  it('groups the same error on different PRs named by a friendly ref, and keeps repos apart', () => {
    const t = (ref: string, repo: string) => ({ kind: 'warning' as const, text: `Status update failed for ${ref}. Could not install the dependencies of ${repo}.` });
    expect(groupKeyOf(t('FH 1213', 'allytehq/finops-hubs'))).toBe(groupKeyOf(t('FH 404', 'allytehq/finops-hubs')));
    expect(groupKeyOf(t('FH 1213', 'allytehq/finops-hubs'))).not.toBe(groupKeyOf(t('Web 357', 'allytehq/allyte-web')));
    expect(groupTitleOf(t('FH 1213', 'x'))).toBe('Status update failed for FH PRs');
  });
});

describe('notice rules', () => {
  const sync = (list: HostNotice[]) => act(() => tray!.sync(list));
  const h = (id: string, over: Partial<HostNotice> = {}): HostNotice => ({ id, text: `Notice ${id}.`, kind: 'error', at: '2026-12-17T10:00:00.000Z', ...over });
  const list = () => within(screen.getByRole('dialog', { name: 'Notifications' }));
  /** @req FR:reactor/board-page/notify.list.order */
  it('orders the list by severity, errors then warnings then the rest, newest first inside a level', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([h('w1', { kind: 'warning', at: '2026-12-17T10:05:00.000Z', text: 'Warn new.' }), h('e1', { at: '2026-12-17T10:01:00.000Z', text: 'Err old.' }), h('e2', { at: '2026-12-17T10:03:00.000Z', text: 'Err new.' }), h('w2', { kind: 'warning', at: '2026-12-17T10:02:00.000Z', text: 'Warn old.' })]);
    say({ text: 'Saved.', kind: 'done' });
    await user.click(bell());
    expect(list().getAllByRole('listitem').map((li) => li.querySelector('.rx-ntext')!.textContent)).toEqual(['Err new.', 'Err old.', 'Warn new.', 'Warn old.', 'Saved.']);
  });
  /** @req FR:reactor/board-page/notify.resolved.clear */
  it('clears a resolved notice by itself: at once when the list is closed, and when the list closes if it was open', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([h('a'), h('b')]);
    sync([{ ...h('a'), resolved: 'Signed in' }, h('b')]);
    expect(tray!.items.map((n) => n.hostId)).toEqual(['b']);
    await user.click(bell());
    sync([{ ...h('b'), resolved: 'Fixed' }]);
    expect(list().getByText('Resolved: Fixed')).toBeTruthy();
    await user.click(bell());
    await waitFor(() => expect(tray!.items).toHaveLength(0));
  });
  /** @req FR:reactor/board-page/notify.persistent */
  it('shows a notice of a persistent state in the tray once, with no toast', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([h('signin', { persistent: true, text: 'Sign-in expired.' })]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    sync([h('signin', { persistent: true, text: 'Sign-in expired.' })]);
    await user.click(bell());
    expect(list().getAllByRole('listitem')).toHaveLength(1);
  });
  /** @req FR:reactor/board-page/notify.copy */
  it('drops blame boilerplate and raw commands from the words of a host notice', () => {
    render(<Rig />);
    sync([h('stall', { text: 'Reactor has not started work for 6 minutes. This is a fault of Reactor. The log has the queue.' }), h('cmd', { text: 'Could not post the review: gh pr review 5 --body-file - <<EOF\nline\nEOF' })]);
    const words = tray!.items.map((n) => n.text).join(' ');
    expect(words).not.toMatch(/fault of Reactor/i);
    expect(words).not.toContain('<<');
    expect(words).toContain('The log has the queue.');
  });
  /** @req FR:reactor/board-page/notify.copy */
  it('keeps the strings of the tray free of blame and raw commands, and wraps long words inside the container', () => {
    const src = readFileSync(join(process.cwd(), 'src/strings.ts'), 'utf8');
    expect(src).not.toMatch(/fault of Reactor/i);
    const css = readFileSync(join(process.cwd(), 'src/notify.css'), 'utf8');
    expect(css).toMatch(/\.rx-ntext[^}]*overflow-wrap:\s*anywhere/);
  });
  /** @req FR:reactor/board-page/notify.dismiss */
  it('closes a toast with its close icon at the top end, and deletes from the tray with a trash icon, for a notice and for a group', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([1, 2].map((n) => h(`s${n}`, { text: `Could not update A PR ${n}.`, group: 'status:a', groupTitle: 'Could not update A PRs' })));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(tray!.items).toHaveLength(2);
    await user.click(bell());
    const del = list().getByRole('button', { name: 'Dismiss all: Could not update A PRs' });
    expect(del.querySelector('svg')).toBeTruthy();
    await user.click(del);
    expect(tray!.items).toHaveLength(0);
  });
});

describe('notice status', () => {
  /** @req FR:reactor/board-page/notify.status */
  it('keeps no notice for a bare status, such as the start of the AI test', () => {
    const src = readFileSync(join(process.cwd(), 'src/QueuePage.tsx'), 'utf8');
    expect(src).not.toMatch(/flash\(\{ text: t\('aiTesting'\)/);
  });
});

describe('notices that ask for the same action', () => {
  const sync = (list: HostNotice[]) => act(() => tray!.sync(list));
  const h = (id: string, text: string, action: string): HostNotice => ({ id, text, kind: 'error', at: '2026-12-17T10:00:00.000Z', action });
  /** @req FR:reactor/board-page/notify.group.action */
  it('joins notices with the same fix action and cause into one group row, and keeps run logs apart', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync([h('a', 'Sign-in expired. AI actions wait.', 'Sign in'), h('b', 'The AI test failed: not signed in.', 'Sign in'), h('c', 'The run of FH 1 failed.', 'Open run log'), h('d', 'The run of FH 2 failed with another cause.', 'Open run log')]);
    await user.click(bell());
    const rows = within(screen.getByRole('dialog', { name: 'Notifications' })).getAllByRole('listitem').filter((li) => !li.closest('.rx-nsub'));
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => /· 2 times/.test(r.textContent ?? ''))).toBe(true);
  });
});

// @req FR:reactor/board-page/notify.group
describe('a burst of 50 notices', () => {
  const at = new Date(Date.UTC(2026, 11, 13, 12)).toISOString();
  const err = (repo: string, n: number): HostNotice => ({ id: `status:${repo}#${n}`, text: `Could not update ${repo} PR ${n}. catalyst pr ${n} failed: Error: gh api failed.`, kind: 'error', at });
  const info = (n: number): HostNotice => ({ id: `info:${n}`, text: `Reviewed PR ${n}.`, kind: 'info', at });
  const sync = (list: HostNotice[]) => act(() => tray!.sync(list));
  const rows = () => within(screen.getByRole('dialog', { name: 'Notifications' })).getAllByRole('listitem').filter((li) => !li.closest('.rx-nsub'));
  it('groups the failures of one repo, shows at most one toast, counts the groups, and keeps every notice in the history', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    const burst = [...Array.from({ length: 30 }, (_, i) => err('FinOps hubs', i + 1)), ...Array.from({ length: 10 }, (_, i) => err('Toolkit', i + 1)), ...Array.from({ length: 10 }, (_, i) => info(i + 1))];
    expect(burst).toHaveLength(50);
    sync(burst);
    expect(document.querySelectorAll('.rx-ntoast').length, 'toasts on screen').toBeLessThanOrEqual(1);
    const name = bell().getAttribute('aria-label') ?? '';
    const unread = Number(/(\d+) unread/.exec(name)?.[1] ?? 0);
    expect(unread, name).toBeLessThanOrEqual(12);
    await user.click(bell());
    const list = rows();
    expect(list.length, 'rows for 50 notices').toBeLessThanOrEqual(12);
    expect(list.some((r) => /· 30 times/.test(r.textContent ?? '')), 'FinOps hubs as one group of 30').toBe(true);
    expect(list.some((r) => /· 10 times/.test(r.textContent ?? '') && /Toolkit/.test(r.textContent ?? '')), 'Toolkit as one group of 10').toBe(true);
    for (const r of list) expect(r.querySelectorAll('button:not([aria-expanded]):not([aria-label*="Dismiss"]):not([aria-label*="Close"])').length, `one action at most on: ${r.textContent}`).toBeLessThanOrEqual(2);
  });
  it('shows no raw error text or code in a row of the burst', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    sync(Array.from({ length: 50 }, (_, i) => err('FinOps hubs', i + 1)));
    await user.click(bell());
    const text = within(screen.getByRole('dialog', { name: 'Notifications' })).getByRole('list').textContent ?? '';
    expect(text).not.toMatch(/Error:|gh api failed|\bat \w+\.\w+\(/);
  });
});
