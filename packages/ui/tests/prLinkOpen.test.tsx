/** A link from another app selects the PR and opens it in the pane. */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PageState } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';
import { NOW, host, list, mk } from './queueRig';
import { ready } from './rig';
import './setup';

const rows = [
  mk(1, 'approval', {}, { subject: 'alpha', milestone: { name: 'v1' } }),
  mk(2, 'approval', {}, { subject: 'beta', milestone: { name: 'v2' } }),
  mk(3, 'snoozed', {}, { subject: 'gamma', milestone: { name: 'v1' } }),
];
const url = (n: number) => `https://github.com/acme/app/pull/${n}`;

const setup = async (state: PageState = {} as PageState) => {
  let link: ((l: { owner: string; repo: string; number: number }) => void) | undefined;
  const saves: PageState[] = [];
  const pane = { command: vi.fn(), onState: () => () => undefined };
  const act_ = vi.fn(async () => undefined);
  const setAction = vi.fn();
  const policy = vi.fn(async () => ({ file: '', values: {}, repos: [] }));
  const { h } = host(list(rows), { pane, act: act_, setAction, policy, state: async (next?: PageState) => { if (next) saves.push(next); return state; }, onLink: (fn) => { link = fn; return () => { link = undefined; }; } } as Partial<QueueHost>);
  render(<QueuePage host={h} now={() => NOW} />);
  await ready();
  await waitFor(() => expect(link).toBeDefined());
  const send = (number: number, repo = 'app', owner = 'acme') => act(() => { link!({ owner, repo, number }); });
  return { h, saves, send, act_, setAction, policy, user: userEvent.setup() };
};
const row = (n: number) => screen.getByRole('link', { name: String(n) }).closest('li')!;
const linked = () => screen.queryByTestId('linked-pr');

describe('a link to one PR', () => {
  // @req FR:reactor/app/link.show
  it('selects the row and opens the PR in the pane', async () => {
    const { h, send } = await setup();
    send(2);
    expect(h.open).toHaveBeenLastCalledWith(url(2));
    await waitFor(() => expect(row(2)).toHaveFocus());
    expect(row(2)).toHaveAttribute('data-active');
    expect(linked()).toBeNull();
  });

  // @req FR:reactor/app/link.show
  it('matches the owner and repo in any case', async () => {
    const { h, send } = await setup();
    send(2, 'APP', 'Acme');
    expect(h.open).toHaveBeenLastCalledWith(url(2));
  });

  // @req FR:reactor/app/link.show.hidden
  it('shows a row the filters hide, and keeps the saved filters and groups', async () => {
    const { send, saves, user } = await setup({ milestones: ['v1'] } as PageState);
    expect(screen.queryByRole('link', { name: '2' })).toBeNull();
    send(2);
    expect(within(linked()!).getByRole('link', { name: '2' })).toBeInTheDocument();
    // One banner line over the ordinary row: no chevron or count of its own. @req FR:reactor/app/link.show.hidden
    expect(linked()!.querySelector('.rx-linkedbar')!.textContent).toBe('🔗 Opened from a link');
    expect(linked()!.querySelector('.rx-grp-sec')).toBeNull();
    expect(linked()!.querySelector('ul.rx-rows > li')).not.toBeNull();
    await waitFor(() => expect(row(2)).toHaveFocus());
    expect(saves.every((s) => JSON.stringify(s.milestones) === '["v1"]' && !Object.keys(s.open ?? {}).length)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(linked()).toBeNull();
  });

  // @req FR:reactor/app/link.show.hidden
  it('shows a row of a closed group without opening the group', async () => {
    const { send, saves } = await setup();
    send(3);
    expect(within(linked()!).getByRole('link', { name: '3' })).toBeInTheDocument();
    expect(saves.every((s) => !Object.keys(s.open ?? {}).length)).toBe(true);
  });

  // @req FR:reactor/app/link.show.outside
  it('opens a PR the queue does not hold from its GitHub address, with no list notice', async () => {
    const { h, send } = await setup();
    send(99, 'other');
    expect(h.open).toHaveBeenLastCalledWith('https://github.com/acme/other/pull/99');
    expect(linked()).toBeNull();
    expect(screen.queryByText(/not in the list/i)).toBeNull();
  });

  // @req FR:reactor/app/link.safe
  it('does nothing but show', async () => {
    const { send, act_, setAction, policy } = await setup();
    const reads = policy.mock.calls.length;
    send(1);
    send(99);
    expect(act_).not.toHaveBeenCalled();
    expect(setAction).not.toHaveBeenCalled();
    expect(policy.mock.calls.slice(reads).filter((c) => (c as unknown[]).length)).toEqual([]);
  });

  // @req FR:reactor/app/link.copy
  it('can be copied from the menu of a PR', async () => {
    const { user } = await setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.contextMenu(screen.getByRole('link', { name: '1' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Copy Reactor link' }));
    expect(writeText).toHaveBeenCalledWith('reactor://acme/app/1');
  });
});
