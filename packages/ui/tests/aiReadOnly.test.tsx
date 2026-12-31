import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionKind, PageState } from '@xerilium/catalyst-queue/schema';
import { ActionMenu } from '../src/rows';
import { rig, mk as focusRow, show as focusShow } from './rig';
import { host, list, mk, show, rowOf } from './queueRig';
import './setup';

afterEach(cleanup);

const NOTE = 'AI can only read and comment. It cannot change the code.';
const menu = (own: boolean, detail: { adopted?: boolean } = {}) => render(<ActionMenu labels={['review', 'sweep', 'assist', 'snooze'] as ActionKind[] as never} hasComment={false} onOpen={vi.fn()} onPick={vi.fn()} open own={own} {...detail} />);

// @req FR:reactor/sweep-driver/switch.untrusted.tools.note
describe('a PR the owner did not write', () => {
  it('says beside Assist that AI only reads and comments', () => {
    menu(false);
    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });
  it('says nothing on a PR of the owner, or a bot PR they took over', () => {
    menu(true);
    expect(screen.queryByText(NOTE)).toBeNull();
    cleanup();
    menu(false, { adopted: true });
    expect(screen.queryByText(NOTE)).toBeNull();
  });
  it('says it under the Assign to AI button of Focus', async () => {
    const user = userEvent.setup();
    await focusShow(rig([focusRow(1, 'waiting', { mine: false, stalled: { since: '2026-12-01T00:00:00Z' } } as never, { author: 'bob' } as never)], { open: { waiting: true } } as never));
    await user.click(screen.getByTestId('focus-start'));
    expect(screen.getByTestId('focus-primary')).toHaveTextContent('Assign to AI');
    expect(screen.getByTestId('focus-readonly')).toHaveTextContent(NOTE);
  });
  for (const [what, detail, said] of [
    ['of another person', { author: 'bob', mine: false }, true],
    ['of a bot, which the owner takes over', { author: 'dependabot', mine: false, bot: true }, false],
  ] as const) {
    it(`${said ? 'says it' : 'does not say it'} in the Assign to me result on a PR ${what}`, async () => {
      const user = userEvent.setup();
      const setAction = vi.fn(async () => undefined) as never;
      await show(host(list([mk(1, 'approval', {}, detail)]), { actions: vi.fn(async () => ({ actions: [], comments: [] })), setAction, collaborators: vi.fn(async () => []), setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? ({ layout: 'flat', open: { approval: true } } as PageState)) } as never));
      await user.click(within(rowOf(1)).getByRole('button', { name: /action/i }));
      await user.click(await screen.findByRole('menuitem', { name: 'Assign…' }));
      const dialog = await screen.findByRole('alertdialog', { name: /Assign/ });
      await user.click(within(dialog).getByRole('button', { name: 'Me' }));
      await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
      await waitFor(() => expect(setAction).toHaveBeenCalled());
      await screen.findAllByText(/Assign to me/);
      if (said) expect(await screen.findAllByText(new RegExp(NOTE))).not.toHaveLength(0);
      else expect(document.body.textContent).not.toContain(NOTE);
    });
  }
});
