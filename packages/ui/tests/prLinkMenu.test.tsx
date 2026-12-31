import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';
import { ready } from './rig';
import './setup';

const URL1 = 'https://github.com/acme/app/pull/1';
const row: QueueRow = { url: URL1, repo: 'acme/app', number: 1, title: 'Title 1', action: 'review', reason: '', minutes: 1, collection: 'Core', group: 'review', detail: { subject: 'Subject 1' } };
const list = { v: 1, at: '2026-12-01T12:00:00Z', rows: [row], pendingLive: [], stalled: 0, hidden: 0, collections: [] } as unknown as QueueList;

const show = async () => {
  const open = vi.fn();
  const host = { queue: async () => list, subscribe: () => () => undefined, act: async () => undefined, open, state: async () => ({}) } as unknown as QueueHost;
  render(<QueuePage host={host} now={() => Date.parse('2026-12-01T12:00:00Z')} />);
  await ready();
  return { open, link: screen.getByRole('link', { name: '1' }) };
};
const item = (name: string) => screen.findByRole('menuitem', { name });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

/** @req FR:reactor/board-page/ui.link.menu */
describe('the menu of a PR link', () => {
  it.each(['the link', 'the row'])('opens on a right-click of %s and copies the PR address', async (where) => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    const { link } = await show();
    const on = where === 'the link' ? link : link.closest('li')!.querySelector('[data-cell=subject]')!;
    expect(fireEvent.contextMenu(on), 'the menu of the browser is off').toBe(false);
    await user.click(await item('Copy GitHub link'));
    expect(writeText).toHaveBeenCalledWith(URL1);
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Copy GitHub link' })).toBeNull());
  });
  it('opens the PR on GitHub in the browser', async () => {
    const user = userEvent.setup();
    const { link, open } = await show();
    fireEvent.contextMenu(link);
    await user.click(await item('Open on GitHub'));
    expect(open).toHaveBeenCalledWith(URL1, { external: true });
  });
  it.each([{ key: 'F10', shiftKey: true }, { key: 'ContextMenu' }])('opens from the keyboard with $key, and Esc returns the focus', async (key) => {
    const user = userEvent.setup();
    const { link } = await show();
    const li = link.closest('li')!;
    li.focus();
    fireEvent.keyDown(li, key);
    await item('Copy GitHub link');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Copy GitHub link' })).toBeNull());
    await waitFor(() => expect(li).toHaveFocus());
  });
  it('opens for a PR link anywhere, and leaves other links and text fields to the browser', async () => {
    await show();
    const box = document.body.appendChild(document.createElement('div'));
    box.innerHTML = `<a href="${URL1.replace('/1', '/9')}#issuecomment-2">pr</a><a href="https://example.com/x">other</a><textarea></textarea>`;
    const [pr, other] = box.querySelectorAll('a');
    expect(fireEvent.contextMenu(other!)).toBe(true);
    expect(fireEvent.contextMenu(box.querySelector('textarea')!)).toBe(true);
    expect(fireEvent.contextMenu(pr!)).toBe(false);
    expect(within(await screen.findByRole('menu')).getAllByRole('menuitem')).toHaveLength(3);
    box.remove();
  });
});
