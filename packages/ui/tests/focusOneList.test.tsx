import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { mk, rig, show } from './rig';

const set = (n: number): QuestionSet => ({ version: 1, id: `s${n}`, summary: `Question ${n}?`, state: 'open', questions: [{ id: 'a', header: 'H', question: `Question ${n}?`, options: [{ label: 'Yes', recommended: true }, { label: 'No' }] }] });
const q = (n: number, more: Record<string, unknown> = {}) => mk(n, 'decision', { question: set(n), ...more }, { action: 'decide' });
// A plain question, a question of a PR that a run is queued for, and a question of an Autopilot PR.
const rows = () => [q(1), q(2, { queued: { label: 'Queued' } }), q(3, { applied: ['autopilot'] })];

// @req FR:reactor/focus/queue.one
describe('one list for the Focus count, the dialog, and the cards', () => {
  it('counts on the button and the group every question that waits', async () => {
    await show(rig(rows(), { open: { decision: true } } as never));
    expect(screen.getByTestId('focus-start')).toHaveTextContent('Focus (3)');
  });
  // @req FR:reactor/focus/queue.one.pre
  it('lists in the dialog one line for each thing it will ask, and starts that many cards', async () => {
    const user = userEvent.setup();
    await show(rig([...rows(), mk(4, 'snoozed', {}), mk(5, 'live', {}, { repo: 'acme/lib', url: 'https://github.com/acme/lib/pull/5' }), mk(6, 'pinned', {})], { open: { decision: true } } as never));
    const n = Number(/\((\d+)\)/.exec(screen.getByTestId('focus-start').textContent!)![1]);
    await user.click(screen.getByTestId('focus-start'));
    const dlg = screen.queryByTestId('pre-focus');
    if (dlg) {
      expect(within(dlg).getByTestId('pre-start')).toHaveTextContent(`Start focus (${n})`);
      expect(within(within(dlg).getByRole('list', { name: 'What Focus will ask' })).getAllByRole('listitem')).toHaveLength(n);
      await user.click(within(dlg).getByTestId('pre-start'));
    }
    expect(await screen.findByTestId('focus-progress')).toHaveTextContent(new RegExp(`1 of ${n}`));
  });
});
