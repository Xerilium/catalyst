import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';

// The golden queue of the PR library: the page is tested on the same file the CLI is.
const golden: QueueList = JSON.parse(readFileSync(join(__dirname, '..', '..', 'queue', 'tests', 'fixtures', 'boards', 'mixed.queue.json'), 'utf8'));
const NOW = Date.parse(golden.at) + 12_000;

function host(list: QueueList | Error = golden) {
  let change: (() => void) | undefined;
  const h = {
    queue: vi.fn(async () => { if (list instanceof Error) throw list; return list; }),
    subscribe: vi.fn((fn: () => void) => { change = fn; return () => { change = undefined; }; }),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
  } satisfies QueueHost;
  return { h, fire: () => change?.() };
}
const show = async (hh = host()) => {
  render(<QueuePage host={hh.h} now={() => NOW} />);
  await screen.findByRole('heading', { level: 1 });
  return hh;
};

// @req FR:reactor/board-page/open.@page
// @req FR:reactor/board-page/open.input
// @req FR:reactor/board-page/$queue-host
describe('list', () => {
  // @req FR:reactor/board-page/open.count
  // @req FR:reactor/board-page/open.count.title
  // @req FR:reactor/board-page/state.age
  it('shows one number in the title and the age', async () => {
    await show();
    expect(document.title).toBe('Reactor (5)');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Pull requests 5');
    expect(screen.getByText('Updated 12 s ago')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.rows
  // @req FR:reactor/board-page/open.rows.fields
  it('shows one row per PR in list order with rank, action, title, ref, reason, and minutes', async () => {
    await show();
    const items = within(screen.getByRole('list', { name: 'Do now, in order' })).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent('01');
    expect(items[0]).toHaveTextContent('Enable Autopilot');
    expect(items[0]).toHaveTextContent('Add export command');
    expect(items[0]).toHaveTextContent('acme/app#1');
    expect(items[0]).toHaveTextContent('Agent review clean. No open threads.');
    expect(items[0]).toHaveTextContent('1m min');
  });
  // @req FR:reactor/board-page/open.rows.link
  it('makes every PR reference a link to the PR', async () => {
    await show();
    const link = within(screen.getByRole('list', { name: 'Do now, in order' })).getByRole('link', { name: 'acme/app#1' });
    expect(link).toHaveAttribute('href', 'https://github.com/acme/app/pull/1');
  });
  // @req FR:reactor/board-page/open.rows.cap
  // @req FR:reactor/board-page/open.rows.cap
  it('keeps row text under 20 words even with a long title', async () => {
    const long = { ...golden, rows: [{ ...golden.rows[0]!, title: 'one two three four five six seven eight nine ten eleven twelve', reason: 'a b c d e f g h i' }] };
    await show(host(long));
    const row = screen.getAllByRole('listitem')[0]!;
    const words = (['.gen-action', '.gen-title', '.gen-why-text'] as const).map((s) => row.querySelector(s)?.textContent ?? '').join(' ').trim().split(/\s+/);
    expect(words.length).toBeLessThan(20);
  });
  // @req FR:reactor/board-page/state.limit
  // @req FR:reactor/board-page/state.limit.text
  // @req FR:reactor/board-page/state.limit.queue
  it('shows the retry time above the list it still shows', async () => {
    const at = new Date(2026, 11, 3, 14, 5).toISOString();
    await show(host({ ...golden, limitedUntil: at }));
    expect(screen.getByRole('status')).toHaveTextContent('Rate limited. Retry at 14:05.');
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0);
  });
  // @req FR:reactor/board-page/open.empty
  it('says nothing waits on you when the list is empty', async () => {
    await show(host({ ...golden, rows: [], pendingLive: [], stalled: 0, hidden: 0 }));
    expect(screen.getByText('Nothing waits on you.')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.footer
  // @req FR:reactor/board-page/open.footer.live
  it('links each pending live review by number', async () => {
    await show();
    expect(screen.getByText(/Pending live review:/)).toHaveTextContent('Pending live review: 9');
    expect(screen.getByRole('link', { name: '9' })).toHaveAttribute('href', 'https://github.com/acme/app/pull/9');
  });
  // @req FR:reactor/board-page/open.footer.stalled
  it('shows the stalled count', async () => {
    await show(host({ ...golden, stalled: 3 }));
    expect(screen.getByText('3 PRs stalled with no agent.')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/open.footer.hidden
  it('shows the not-shown count', async () => {
    await show();
    expect(screen.getByText(`${golden.hidden} PRs not shown.`)).toBeInTheDocument();
  });
});

describe('footer unread', () => {
  // @req FR:reactor/board-page/open.footer.unread
  it('shows the could-not-read count only when set', async () => {
    await show(host({ ...golden, unread: 2 }));
    expect(screen.getByText('2 PRs could not be read.')).toBeInTheDocument();
  });
});

describe('detail', () => {
  // @req FR:reactor/board-page/act.select
  it('selects the first row on load', async () => {
    await show();
    expect(screen.getAllByRole('listitem')[0]!.querySelector('button')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Add export command');
  });
  it('selects a row on click and on Enter', async () => {
    const user = userEvent.setup();
    await show();
    await user.click(screen.getAllByRole('button', { name: /Publish review/ })[0]!);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Review comments ready');
    screen.getAllByRole('button', { name: /Approve Fix login/ })[0]!.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Fix login redirect loop');
  });
  it('shows one primary button that opens the PR through the host', async () => {
    const user = userEvent.setup();
    const hh = await show();
    const pane = screen.getByRole('complementary', { name: 'Details' });
    await user.click(within(pane).getByRole('button', { name: 'Enable Autopilot' }));
    expect(hh.h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/1');
  });
  // @req FR:reactor/board-page/act.open
  it('opens a row link through the host, not the page', async () => {
    const user = userEvent.setup();
    const hh = await show();
    await user.click(within(screen.getByRole('list', { name: 'Do now, in order' })).getByRole('link', { name: 'acme/core#3' }));
    expect(hh.h.open).toHaveBeenCalledWith('https://github.com/acme/core/pull/3');
  });
});

describe('guards', () => {
  // @req FR:reactor/board-page/act.nomerge
  it('offers no merge, approve-on-GitHub, or close control', async () => {
    await show();
    expect(screen.queryByRole('button', { name: /merge|close/i })).toBeNull();
    expect(screen.queryByRole('menuitem')).toBeNull();
  });
  // @req FR:reactor/github-connection/auth.token.private
  it('never sees a token: the host contract has no credential', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'host.ts'), 'utf8');
    expect(src).not.toMatch(/token/i);
  });
});

describe('states', () => {
  // @req FR:reactor/board-page/state.loading
  it('shows loading until the first list arrives', async () => {
    let resolve: (l: QueueList) => void = () => undefined;
    const h = { queue: () => new Promise<QueueList>((r) => { resolve = r; }), subscribe: () => () => undefined, act: async () => undefined, open: () => undefined } satisfies QueueHost;
    render(<QueuePage host={h} now={() => NOW} />);
    expect(screen.getByText('Loading pull requests…')).toBeInTheDocument();
    await act(async () => resolve(golden));
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/state.error
  // @req FR:reactor/board-page/state.error.retry
  it('shows the error message with a retry button', async () => {
    const hh = host(new Error('Sign in to GitHub'));
    const user = userEvent.setup();
    render(<QueuePage host={hh.h} now={() => NOW} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to GitHub');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(hh.h.queue).toHaveBeenCalledTimes(2);
  });
  // @req FR:reactor/board-page/state.live
  it('re-reads the list on a host change event', async () => {
    const hh = await show();
    await act(async () => hh.fire());
    expect(hh.h.queue).toHaveBeenCalledTimes(2);
  });
  // @req FR:reactor/board-page/state.refresh
  it('asks the host to refresh', async () => {
    const user = userEvent.setup();
    const hh = await show();
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(hh.h.act).toHaveBeenCalledWith({ type: 'refresh' });
  });
});
