import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackDialog, issueOf } from '../src/feedback';
import type { QueueHost } from '../src';
import { mk, rig, show, wide } from './rig';

beforeEach(() => { history.replaceState(null, '', '#'); localStorage.clear(); wide(1440); });

const hostOf = (over: Record<string, unknown> = {}) => {
  const open = vi.fn();
  const createIssue = vi.fn(async (_i: { title: string; body: string }) => ({ number: 412, url: 'https://github.com/Xerilium/catalyst/issues/412' }));
  return { host: { open, createIssue, version: '1.2.3', platform: 'darwin', ...over } as unknown as QueueHost, open, createIssue };
};

const policy = vi.fn(async () => ({ file: '/x', values: { 'queue.owners': 'acme' }, repos: [] }));

describe('feedback issue', () => {
  /** @req FR:reactor/board-page/feedback.issue */
  it('titles a bug fix and a feature feat, with the scope reactor for Reactor and none for Catalyst, and writes no AI prefix', () => {
    const f = { product: 'reactor', type: 'bug', title: 'Rail jumps', steps: 'Open it', expected: 'Stays', actual: 'Jumps', problem: '', proposal: '', info: false } as const;
    expect(issueOf(f, { version: '1.2.3', os: 'macOS' }).title).toBe('fix(reactor): Rail jumps');
    expect(issueOf({ ...f, product: 'catalyst', type: 'feature', problem: 'P', proposal: 'Q' }, {}).title).toBe('feat: Rail jumps');
    const body = issueOf(f, { version: '1.2.3', os: 'macOS' }).body;
    expect(body).not.toMatch(/AI\]|🤖/);
    expect(body).toContain('### Steps\nOpen it');
    expect(body).toContain('### Expected\nStays');
    expect(body).toContain('### Actual\nJumps');
  });
});

describe('feedback form', () => {
  /** @req FR:reactor/board-page/feedback.form @req FR:reactor/board-page/feedback.send */
  it('asks product, type, title, and the fields of the type, confirms, creates the issue, and links it', async () => {
    const user = userEvent.setup();
    const h = hostOf();
    render(<FeedbackDialog host={h.host} onClose={vi.fn()} />);
    const dlg = await screen.findByRole('dialog', { name: 'Send feedback' });
    expect(within(dlg).getByRole('button', { name: 'Reactor' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dlg).getByRole('button', { name: 'Bug' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dlg).getByRole('textbox', { name: 'Steps' })).toBeInTheDocument();
    expect(within(dlg).queryByRole('textbox', { name: 'Problem' })).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: 'Feature request' }));
    expect(within(dlg).getByRole('textbox', { name: 'Problem' })).toBeInTheDocument();
    expect(within(dlg).queryByRole('textbox', { name: 'Steps' })).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: 'Bug' }));
    const send = within(dlg).getByRole('button', { name: 'Send' });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    await user.type(within(dlg).getByRole('textbox', { name: 'Title' }), 'Rail jumps');
    await user.type(within(dlg).getByRole('textbox', { name: 'Steps' }), 'Collapse the rail');
    await user.type(within(dlg).getByRole('textbox', { name: 'Expected' }), 'Icons stay');
    await user.type(within(dlg).getByRole('textbox', { name: 'Actual' }), 'Icons jump');
    expect(within(dlg).getByRole('checkbox', { name: /version and system/ })).toBeChecked();
    await user.click(send);
    expect(h.createIssue).not.toHaveBeenCalled();
    const ask = await screen.findByRole('alertdialog', { name: /Create this issue/ });
    expect(ask).toHaveTextContent('Xerilium/catalyst');
    await user.click(within(ask).getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(h.createIssue).toHaveBeenCalledTimes(1));
    const sent = h.createIssue.mock.calls[0]![0];
    expect(sent.title).toBe('fix(reactor): Rail jumps');
    expect(sent.body).toContain('Collapse the rail');
    expect(sent.body).toMatch(/Reactor 1\.2\.3/);
    expect(sent.body).not.toMatch(/AI\]|🤖/);
    const link = await screen.findByRole('link', { name: 'Issue #412' });
    await user.click(link);
    expect(h.open).toHaveBeenCalledWith('https://github.com/Xerilium/catalyst/issues/412');
  });
  /** @req FR:reactor/board-page/feedback.form */
  it('leaves the version and system out when the owner clears the box', async () => {
    const user = userEvent.setup();
    const h = hostOf();
    render(<FeedbackDialog host={h.host} onClose={vi.fn()} />);
    const dlg = await screen.findByRole('dialog', { name: 'Send feedback' });
    await user.click(within(dlg).getByRole('button', { name: 'Feature request' }));
    await user.type(within(dlg).getByRole('textbox', { name: 'Title' }), 'Dark rail');
    await user.type(within(dlg).getByRole('textbox', { name: 'Problem' }), 'Too bright');
    await user.type(within(dlg).getByRole('textbox', { name: 'Proposal' }), 'Dim it');
    await user.click(within(dlg).getByRole('checkbox', { name: /version and system/ }));
    await user.click(within(dlg).getByRole('button', { name: 'Send' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(h.createIssue).toHaveBeenCalled());
    expect(h.createIssue.mock.calls[0]![0].body).not.toMatch(/1\.2\.3|macOS/);
    expect(h.createIssue.mock.calls[0]![0].title).toBe('feat(reactor): Dark rail');
  });
  /** @req FR:reactor/board-page/feedback.send */
  it('says why the issue was not created and keeps the form', async () => {
    const user = userEvent.setup();
    const h = hostOf({ createIssue: vi.fn(async () => { throw new Error('Sign in to the GitHub CLI.'); }) });
    render(<FeedbackDialog host={h.host} onClose={vi.fn()} />);
    const dlg = await screen.findByRole('dialog', { name: 'Send feedback' });
    await user.click(within(dlg).getByRole('button', { name: 'Feature request' }));
    await user.type(within(dlg).getByRole('textbox', { name: 'Title' }), 'X');
    await user.type(within(dlg).getByRole('textbox', { name: 'Problem' }), 'P');
    await user.type(within(dlg).getByRole('textbox', { name: 'Proposal' }), 'Q');
    await user.click(within(dlg).getByRole('button', { name: 'Send' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Create issue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to the GitHub CLI.');
    expect(within(await screen.findByRole('dialog', { name: 'Send feedback' })).getByRole('textbox', { name: 'Title' })).toHaveValue('X');
  });
});

describe('feedback button', () => {
  /** @req FR:reactor/board-page/feedback */
  it('sits in the bottom controls of the rail before Settings, and opens the form', async () => {
    const user = userEvent.setup();
    const createIssue = vi.fn();
    await show(rig([mk(1, 'approval')], {}, {}, { createIssue, policy }));
    const rail = screen.getByRole('navigation', { name: 'Scope' });
    const names = [...rail.querySelectorAll('button[data-tile]')].map((b) => b.getAttribute('aria-label'));
    expect(names.at(-1)).toBe('Settings');
    expect(names.at(-2)).toBe('Feedback');
    await user.click(within(rail).getByRole('button', { name: 'Feedback' }));
    expect(await screen.findByRole('dialog', { name: 'Send feedback' })).toBeInTheDocument();
  });
  it('offers no Feedback button when the host cannot create issues', async () => {
    await show(rig([mk(1, 'approval')], {}, {}, { policy }));
    expect(within(screen.getByRole('navigation', { name: 'Scope' })).queryByRole('button', { name: 'Feedback' })).toBeNull();
  });
});
