import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import { foldReport } from '../src/reportFold';
import type { ChatView } from '../src/chat';
import './setup';

afterEach(cleanup);
const REPORT = [
  'I fixed the build and pushed.',
  '',
  '## Decisions',
  '- Use a rebase',
  '- Keep the flag',
  '- Drop the shim',
  '',
  '## Open threads',
  '- Ask Ada about CI',
  '- Check the docs',
  '',
  '## Suggested tasks',
  '1. Add a test',
  '2. Remove the flag',
  '3. Update docs',
  '4. Tag a release',
].join('\n');

// @req FR:reactor/chat/read.report
describe('a long report folds the sections Reactor already shows', () => {
  it('splits Decisions, Open threads and Suggested tasks from the summary and counts their items', () => {
    const r = foldReport(REPORT);
    expect(r.kept).toBe('I fixed the build and pushed.');
    expect(r.sections.map((s) => [s.title, s.count])).toEqual([['Decisions', 3], ['Open threads', 2], ['Suggested tasks', 4]]);
  });
  it('never hides the first paragraph, and leaves a heading with no list alone', () => {
    expect(foldReport('## Decisions\n- a\n- b').sections).toHaveLength(0);
    const plain = 'Intro.\n\n## Decisions\nWe talked about it.';
    expect(foldReport(plain)).toEqual({ kept: plain, sections: [] });
  });
  it('shows one summary line in the message that opens in place', async () => {
    const user = userEvent.setup();
    const v = { chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [{ id: 'a', role: 'agent', text: REPORT, at: Date.parse('2026-03-01T10:00:00') }], queued: [], plan: false, commands: [], spawned: [], c: 0 } as unknown as ChatView;
    const host = { open: vi.fn(async () => v), openReactor: vi.fn(async () => v), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined) } as never;
    render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} />);
    const art = within(await screen.findByRole('feed')).getAllByRole('article')[0]!;
    expect(within(art).getByText('I fixed the build and pushed.')).toBeInTheDocument();
    expect(within(art).queryByText('Use a rebase')).toBeNull();
    const sum = within(art).getByRole('button', { name: 'Decisions (3) · Open threads (2) · Suggested tasks (4)' });
    expect(sum).toHaveAttribute('aria-expanded', 'false');
    await user.click(sum);
    expect(within(art).getByText('Use a rebase')).toBeInTheDocument();
    expect(sum).toHaveAttribute('aria-expanded', 'true');
  });
});
