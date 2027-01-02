import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionKind, PageState } from '@xerilium/catalyst-queue/schema';
import { ActionMenu } from '../src/rows';
import { rig, mk as focusRow, show as focusShow } from './rig';
import { host, list, mk, show, rowOf } from './queueRig';
import './setup';

afterEach(cleanup);

const NOTE = 'AI reviews and comments only. Assign to me to let it change code.';
const menu = (own: boolean, detail: { adopted?: boolean } = {}) => render(<ActionMenu labels={['review', 'sweep', 'assist', 'snooze'] as ActionKind[] as never} hasComment={false} onOpen={vi.fn()} onPick={vi.fn()} open own={own} {...detail} />);

// @req FR:reactor/sweep-driver/switch.untrusted.tools.note
describe('a PR the owner did not write', () => {
  const hint = () => screen.getByRole('menuitem', { name: 'Assist' }).getAttribute('title');
  it('says on the Assist item that AI only reads and comments, with no text in the menu', () => {
    menu(false);
    expect(hint()).toBe(NOTE);
    expect(screen.queryByText(NOTE)).toBeNull();
  });
  it('gives no such hint on a PR of the owner, or one they took over', () => {
    menu(true);
    expect(hint()).not.toBe(NOTE);
    cleanup();
    menu(false, { adopted: true });
    expect(hint()).not.toBe(NOTE);
  });
  it('says it on the Assign to AI button of Focus', async () => {
    const user = userEvent.setup();
    await focusShow(rig([focusRow(1, 'waiting', { mine: false, stalled: { since: '2026-12-01T00:00:00Z' } } as never, { author: 'bob' } as never)], { open: { waiting: true } } as never));
    await user.click(screen.getByTestId('focus-start'));
    expect(screen.getByTestId('focus-primary')).toHaveAttribute('title', NOTE);
  });
});
