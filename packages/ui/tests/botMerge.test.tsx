import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { cardActions } from '../src/focus/actions';
import { ActionMenu } from '../src/rows';
import { mk } from './rig';
import './setup';

afterEach(cleanup);

const items = () => screen.queryAllByRole('menuitem').map((e) => e.textContent ?? '');

describe('a bot PR', () => {
  // @req FR:reactor/board-page/act.bot
  it.each([['not taken over', false], ['taken over', true]])('lists Approve and merge first, then Approve only, and no Autopilot: %s', (_n, own) => {
    render(<ActionMenu labels={['autopilot']} hasComment={false} onOpen={vi.fn()} onPick={vi.fn()} open own={own} bot />);
    const t = items();
    expect(t.indexOf('Approve and merge')).toBeGreaterThanOrEqual(0);
    expect(t.indexOf('Approve only')).toBeGreaterThan(t.indexOf('Approve and merge'));
    expect(t).not.toContain('Autopilot');
    expect(t).not.toContain('Approve');
  });

  // @req FR:reactor/board-page/act.bot
  it('keeps the plain Approve on the PR of a person', () => {
    render(<ActionMenu labels={['autopilot']} hasComment={false} onOpen={vi.fn()} onPick={vi.fn()} open own={false} />);
    expect(items()).toContain('Approve');
    expect(items()).not.toContain('Approve and merge');
  });

  // @req FR:reactor/board-page/act.bot
  it('leads the Focus card with Approve and merge and keeps Approve only beside it', () => {
    const r = mk(1, 'approval', { bot: true, verdict: 'Safe to approve', validActions: ['approve', 'approve-merge', 'request-changes'] } as never, { action: 'approve' }) as QueueRow;
    const c = cardActions(r, false);
    expect(c.primary.label).toBe('Approve and merge');
    expect(c.alternatives[0]!.label).toBe('Approve only');
  });
});
