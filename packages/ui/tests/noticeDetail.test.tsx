import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NoticeDetails } from '../src/noticeDetail';
import type { NoticeDetail } from '../src/driver';
import type { QueueHost } from '../src/host';

const AT = '2026-12-17T10:00:00.000Z';
const NOW = () => Date.parse(AT) + 5 * 60_000;
const detail = (n: number, more: Partial<NoticeDetail> = {}): NoticeDetail => ({
  id: `status:o/r#${n}`, at: AT, kind: 'error', text: `Could not update FinOps hubs PR ${n}.`, fix: `catalyst pr ${n} failed: Error: gh api failed: HTTP 502.`,
  action: { label: 'Details', open: 'details' }, key: `o/r#${n}`, label: `FinOps hubs PR ${n}`, url: `https://github.com/o/r/pull/${n}`,
  output: `Error: gh api failed: HTTP 502\n    at run (~/cli.js:1:1)`, ...more,
});
const hostOf = (list: NoticeDetail[]) => {
  const open = vi.fn();
  const revealLog = vi.fn(async () => undefined);
  const noticeDetail = vi.fn(async (id: string) => list.find((d) => d.id === id));
  return { host: { open, revealLog, noticeDetail } as unknown as QueueHost, open, revealLog, noticeDetail };
};

describe('notice details', () => {
  /** @req FR:reactor/board-page/notify.details */
  it('shows the PR, time, status, error, and output of a notice, opens the PR in the pane, copies the output, and reveals the full log', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const h = hostOf([detail(7)]);
    render(<NoticeDetails host={h.host} ids={['status:o/r#7']} onClose={() => undefined} now={NOW} />);
    const fly = await screen.findByRole('dialog', { name: 'Could not update FinOps hubs PR 7.' });
    expect(h.noticeDetail).toHaveBeenCalledWith('status:o/r#7');
    expect(await within(fly).findByText('Active')).toBeInTheDocument();
    expect(await within(fly).findByText('catalyst pr 7 failed: Error: gh api failed: HTTP 502.')).toBeInTheDocument();
    await waitFor(() => expect(fly.querySelector('pre')).toHaveTextContent('at run (~/cli.js:1:1)'));
    await user.click(await within(fly).findByRole('link', { name: 'FinOps hubs PR 7' }));
    expect(h.open).toHaveBeenCalledWith('https://github.com/o/r/pull/7');
    await user.click(await within(fly).findByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(detail(7).output));
    expect(await within(fly).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await user.click(await within(fly).findByRole('button', { name: 'Open full log' }));
    await waitFor(() => expect(h.revealLog).toHaveBeenCalled());
  });

  /** @req FR:reactor/board-page/notify.details */
  it('shows the friendly repo, an absolute time with its zone and the relative time beside it, and wraps the output', async () => {
    const h = hostOf([detail(7)]);
    render(<NoticeDetails host={h.host} ids={['status:o/r#7']} onClose={() => undefined} now={NOW} />);
    const fly = await screen.findByRole('dialog', { name: 'Could not update FinOps hubs PR 7.' });
    const dl = await within(fly).findByText('Repo');
    expect(dl.nextElementSibling).toHaveTextContent('r');
    const time = fly.querySelector('time')!;
    expect(time.textContent).toMatch(/2026|Dec/);
    expect(time.textContent).toMatch(/[A-Z]{2,5}|GMT[+-]?\d*|UTC/);
    expect(time.parentElement).toHaveTextContent(/5m/);
    expect(fly.querySelector('pre')).toHaveClass('rx-nd-pre');
  });

  /** @req FR:reactor/board-page/notify.details @req FR:reactor/sweep-driver/block.resolve */
  it('says a resolved notice is resolved, with its outcome, and offers no action', async () => {
    const h = hostOf([detail(7, { resolved: { at: AT, outcome: 'Status updated' }, action: { label: 'Try again', path: '/x' } })]);
    render(<NoticeDetails host={h.host} ids={['status:o/r#7']} onClose={() => undefined} onAction={vi.fn()} now={NOW} />);
    expect(await screen.findByText('Resolved: Status updated')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  /** @req FR:reactor/board-page/notify.details */
  it('runs the action of an active notice from the flyout, and closes it', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const onClose = vi.fn();
    const h = hostOf([detail(7, { action: { label: 'Try again', path: '/x' } })]);
    render(<NoticeDetails host={h.host} ids={['status:o/r#7']} onClose={onClose} onAction={onAction} now={NOW} />);
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(onClose).toHaveBeenCalled();
    expect(onAction).toHaveBeenCalledWith('status:o/r#7');
  });

  /** @req FR:reactor/board-page/notify.details.group */
  it('lists each PR of a group with its error, under the title of the group', async () => {
    const h = hostOf([5, 4, 3, 2].map((n) => detail(n)));
    render(<NoticeDetails host={h.host} ids={[5, 4, 3, 2].map((n) => `status:o/r#${n}`)} title="Could not update FinOps hubs PRs" onClose={() => undefined} now={NOW} />);
    const fly = await screen.findByRole('dialog', { name: 'Could not update FinOps hubs PRs' });
    const prs = await within(fly).findByRole('list', { name: 'PRs' });
    expect(within(prs).getAllByRole('listitem').map((li) => li.querySelector('a, span')!.textContent)).toEqual(['FinOps hubs PR 5', 'FinOps hubs PR 4', 'FinOps hubs PR 3', 'FinOps hubs PR 2']);
    expect(within(prs).getByText('catalyst pr 3 failed: Error: gh api failed: HTTP 502.')).toBeInTheDocument();
    expect(within(fly).getByText('Output of FinOps hubs PR 5')).toBeInTheDocument();
  });

  /** @req FR:reactor/board-page/notify.details */
  it('says the notice is gone when the host no longer has it', async () => {
    const h = hostOf([]);
    render(<NoticeDetails host={h.host} ids={['status:o/r#7']} onClose={() => undefined} now={NOW} />);
    expect(await screen.findByText('This notice is gone.')).toBeInTheDocument();
  });
});

describe('notice details payload', () => {
  /** @req FR:reactor/board-page/notify.details.flyout */
  it('shows the explanation, the exact step with Copy, the cause, the tries, the choices, and posts a choice', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const h = hostOf([detail(9, { text: 'FH 9: Rebase failed.', output: undefined, details: { explain: 'Reactor could not rebase FH 9.', step: 'Write /Users/me/.claude/x.md', cause: 'The step is not allowed.', tried: 'Reactor asked the doctor.', runLog: true, choices: [{ label: 'Let the AI do it by hand', path: '/api/driver/notices/x/retry' }] } })]);
    const post = vi.fn(async () => undefined);
    const close = vi.fn();
    render(<NoticeDetails host={h.host} ids={['status:o/r#9']} onClose={close} now={NOW} post={post} />);
    const fly = await screen.findByRole('dialog');
    expect(await within(fly).findByText('Reactor could not rebase FH 9.')).toBeInTheDocument();
    expect(within(fly).getByText('The step is not allowed.')).toBeInTheDocument();
    expect(within(fly).getByText('Reactor asked the doctor.')).toBeInTheDocument();
    await user.click(within(fly).getAllByRole('button', { name: 'Copy' })[0]!);
    expect(writeText).toHaveBeenCalledWith('Write /Users/me/.claude/x.md');
    await user.click(within(fly).getByRole('button', { name: 'Open run log' }));
    expect(h.revealLog).toHaveBeenCalled();
    await user.click(within(fly).getByRole('button', { name: 'Let the AI do it by hand' }));
    expect(post).toHaveBeenCalledWith('/api/driver/notices/x/retry');
  });
});

// @req FR:reactor/decisions/interview.notice
describe('the Answer button of notice details', () => {
  it('shows Answer for a PR with an open question, and opens its interview', async () => {
    const { InterviewContext } = await import('../src/interview');
    const user = userEvent.setup();
    const start = vi.fn();
    const h = hostOf([detail(7, { details: { explain: 'It needs you.' } as never })]);
    const onClose = vi.fn();
    render(<InterviewContext.Provider value={{ start, has: (k) => k === 'o/r#7' }}><NoticeDetails host={h.host} ids={['status:o/r#7']} onClose={onClose} now={NOW} /></InterviewContext.Provider>);
    await user.click(await screen.findByRole('button', { name: 'Answer' }));
    expect(start).toHaveBeenCalledWith(['o/r#7']);
    expect(onClose).toHaveBeenCalled();
  });
  it('shows no Answer for a PR with no open question', async () => {
    const { InterviewContext } = await import('../src/interview');
    const h = hostOf([detail(7, { details: { explain: 'It needs you.' } as never })]);
    render(<InterviewContext.Provider value={{ start: vi.fn(), has: () => false }}><NoticeDetails host={h.host} ids={['status:o/r#7']} onClose={() => undefined} now={NOW} /></InterviewContext.Provider>);
    await screen.findByText('It needs you.');
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull();
  });

  /** @req FR:reactor/board-page/notify.details.one */
  it('offers one way to open the run log, hides an output that repeats the message, and folds one that adds lines', async () => {
    const withLog = hostOf([detail(9, { output: 'Error: gh api failed: HTTP 502\n    at run (~/cli.js:1:1)', details: { explain: 'Reactor could not rebase.', runLog: true } })]);
    const { unmount } = render(<NoticeDetails host={withLog.host} ids={['status:o/r#9']} onClose={() => undefined} now={NOW} />);
    const fly = await screen.findByRole('dialog');
    await within(fly).findByText('Reactor could not rebase.');
    expect(within(fly).queryAllByRole('button', { name: /run log|full log/i }).length + within(fly).queryAllByText(/open full log/i).length).toBe(1);
    const more = fly.querySelector('.rx-nd-out') as HTMLElement;
    expect(more).not.toBeNull();
    expect(more.querySelector('[aria-expanded]')).toHaveAttribute('aria-expanded', 'false');
    unmount();
    const same = hostOf([detail(8, { output: 'catalyst pr 8 failed: Error: gh api failed: HTTP 502.' })]);
    render(<NoticeDetails host={same.host} ids={['status:o/r#8']} onClose={() => undefined} now={NOW} />);
    const fly2 = await screen.findByRole('dialog');
    await within(fly2).findByText('Active');
    expect(fly2.querySelector('.rx-nd-out')).toBeNull();
  });

  /** @req FR:reactor/board-page/notify.details.fit */
  it('lets the header controls take clicks under the title bar, and wraps long text inside the flyout', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const fc = readFileSync(join(__dirname, '../src/flyout.css'), 'utf8');
    const nc = readFileSync(join(__dirname, '../src/notify.css'), 'utf8');
    expect(fc).toMatch(/\.rx-flyl[^{]*\{[^}]*-webkit-app-region: no-drag/);
    expect(nc).toMatch(/\.rx-nd[^{]*\{[^}]*overflow-wrap: anywhere/);
    expect(nc).toMatch(/\.rx-nd-step[^{]*\{[^}]*white-space: pre-wrap/);
  });
});
