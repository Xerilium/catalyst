import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmHost, askConfirm } from '../src/confirmPopover';
import './setup';

afterEach(cleanup);

function Rig({ onAnswer }: { onAnswer: (ok: boolean) => void }) {
  return <><button type="button" onClick={() => void askConfirm({ message: 'Delete it?', detail: 'No undo.', confirm: 'Delete', cancel: 'Keep' }).then(onAnswer)}>Trigger</button><ConfirmHost /></>;
}

/** @req FR:reactor/board-page/ui.confirm */
describe('the confirmation popover', () => {
  it('opens beside the control that asked, with the words, and answers true on the main button', async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    render(<Rig onAnswer={onAnswer} />);
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    const pop = await screen.findByTestId('confirm');
    expect(pop).toHaveAttribute('aria-label', 'Delete it?');
    expect(pop).toHaveTextContent('No undo.');
    expect(screen.queryByRole('dialog', { name: 'Delete it?' })).toBeNull();
    await user.click(screen.getByTestId('confirm-go'));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
    await waitFor(() => expect(screen.queryByTestId('confirm')).toBeNull());
  });
  it('cancels on Esc and on a click outside, and puts the focus back on the control', async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    render(<Rig onAnswer={onAnswer} />);
    const trigger = screen.getByRole('button', { name: 'Trigger' });
    await user.click(trigger);
    await screen.findByTestId('confirm');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith(false));
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.click(trigger);
    await screen.findByTestId('confirm');
    await user.click(document.body);
    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(2));
    expect(onAnswer).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe('one confirmation for every confirm', () => {
  // Each Dialog left is a form, a wizard, or a picker, with more to do than a yes or a no.
  const FORMS: Record<string, number> = { 'AgentSettings.tsx': 0, 'CloudSetup.tsx': 1, 'HandOff.tsx': 1, 'prEdits.tsx': 2, 'MonitoringView.tsx': 0, 'SetupDialog.tsx': 2, 'SweepCard.tsx': 1, 'keys.tsx': 1, 'autoRun.tsx': 1, 'feedback.tsx': 1, 'prompt.tsx': 1 };
  it('uses no Dialog for a confirm: a Dialog stays only in a form, a wizard, or a picker', () => {
    const over = readdirSync('src').filter((f) => f.endsWith('.tsx')).map((f) => [f, (readFileSync(join('src', f), 'utf8').match(/<Dialog\b/g) ?? []).length] as const).filter(([f, n]) => n > (FORMS[f] ?? 0)).map(([f, n]) => `${f}:${n}`);
    expect(over).toEqual([]);
  });
  it('asks no confirm through the native sheet of the host', () => {
    const bad = readdirSync('src').filter((f) => /\.tsx?$/.test(f) && f !== 'host.ts').filter((f) => /host\.confirm\b|globalThis\.confirm\b/.test(readFileSync(join('src', f), 'utf8')));
    expect(bad).toEqual([]);
  });
});
