import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QueuePage } from '../src';
import { mk, NOW, rig, ready } from './rig';
import { stepText } from '../src/strings';

/**
 * The count of PRs read, and the mark on rows kept from the last session.
 * @req FR:reactor/board-page/state.loading.step
 */
describe('the count of PRs read', () => {
  it('says how many PRs are read of the PRs to read, with the digits grouped', () => {
    expect(stepText({ step: 'detail', n: 1200, of: 6000 })).toBe('Reading 1,200 of 6,000');
    expect(stepText({ step: 'detail', n: 0, of: 600 })).toBe('Reading 0 of 600');
  });
  it('keeps the old line when the host sends no count', () => {
    expect(stepText({ step: 'detail', of: 1 })).toBe('Reading comments, files, and checks of 1 PR…');
  });
  it('shows the count on the loading board', async () => {
    const r = rig([mk(1, 'approval')]);
    r.h.queue = vi.fn(() => new Promise<never>(() => undefined));
    render(<QueuePage host={{ ...r.h, status: async () => ({ step: { step: 'detail', n: 120, of: 600 } }) }} now={() => NOW} />);
    expect(await screen.findByText('Reading 120 of 600')).toBeInTheDocument();
  });
});

describe('rows kept from the last session', () => {
  const show = async (over: Record<string, unknown>, status: object = {}) => {
    const r = rig([mk(1, 'approval')], {}, over as never);
    render(<QueuePage host={{ ...r.h, status: async () => status }} now={() => NOW} />);
    await ready();
  };
  it('marks them with a quiet Last session line, and the count while the read goes on', async () => {
    await show({ cached: true }, { step: { step: 'detail', n: 120, of: 600 } });
    const line = await screen.findByTestId('read-line');
    await waitFor(() => expect(line.textContent).toBe('Last session · Reading 120 of 600'));
    expect(line.getAttribute('role')).toBe('status');
    expect(line.querySelector('[role=progressbar]')).toBeNull();
  });
  it('says only Last session when the read has no count yet', async () => {
    await show({ cached: true });
    expect((await screen.findByTestId('read-line')).textContent).toBe('Last session');
  });
  it('shows nothing once a read confirms the rows', async () => {
    await show({}, { step: { step: 'detail', n: 120, of: 600 } });
    expect(screen.queryByTestId('read-line')).toBeNull();
  });
});
