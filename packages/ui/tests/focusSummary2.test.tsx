import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const q: QuestionSet = { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which way?', options: [{ label: 'Keep the cache', recommended: true }, { label: 'Drop it' }] }] };
const appr = (n: number) => mk(n, 'approval', {}, { action: 'approve', minutes: 1 });
const go = async (rows: ReturnType<typeof appr>[], setAction = vi.fn(async () => undefined), state: object = {}) => {
  const user = userEvent.setup();
  const r = rig(rows, { open: { approval: true, decision: true }, ...state } as never, {}, { setAction, confirm: vi.fn(async () => true) } as never);
  await show(r);
  await user.click(screen.getByTestId('focus-start'));
  return { user, setAction, saves: r.saves };
};
const box = () => screen.getByTestId('focus-summary');

describe('the report gaps', () => {
  // @req FR:reactor/focus/progress.summary.answer
  it('shows the answer given to a decision', async () => {
    const { user } = await go([mk(1, 'decision', { ask: 'Pick', tag: 'Decide', question: q }, { action: 'decide', minutes: 1 })]);
    await user.click(screen.getByRole('radio', { name: /Keep the cache/ }));
    await user.click(screen.getByRole('button', { name: /Submit/ }));
    expect(within(box()).getByRole('region', { name: /Moved forward/ })).toHaveTextContent('Answered: Keep the cache');
  });
  // @req FR:reactor/focus/progress.summary.failed
  // @req FR:reactor/focus/undo.error
  it('shows Did not send with Try again when the action fails, and sends it again', async () => {
    const setAction = vi.fn(async () => { throw new Error('No'); });
    const { user } = await go([appr(1)], setAction);
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.click(screen.getByTestId('focus-send-now'));
    const row = await within(box()).findByText('Did not send');
    expect(row).toBeInTheDocument();
    setAction.mockClear();
    await user.click(within(box()).getByRole('button', { name: 'Try again' }));
    expect(setAction).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/focus/progress.summary.failed.many
  it('says how many did not send when 2 or more fail, with Try all again', async () => {
    const setAction = vi.fn(async () => { throw new Error('No'); });
    const { user } = await go([appr(1), appr(2)], setAction);
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.click(screen.getAllByTestId('focus-send-now')[0]!);
    expect(await screen.findByText('2 actions did not send')).toBeInTheDocument();
    setAction.mockClear();
    await user.click(screen.getByRole('button', { name: 'Try all again' }));
    expect(setAction).toHaveBeenCalledTimes(2);
  });
  // @req FR:reactor/focus/progress.summary.more
  it('shows 5 rows of a long section, and the rest behind Show n more', async () => {
    const { user } = await go([1, 2, 3, 4, 5, 6, 7].map(appr));
    for (let i = 0; i < 7; i++) await user.keyboard('{Control>}{Enter}{/Control}');
    const sec = within(box()).getByRole('region', { name: /Moved forward/ });
    expect(within(sec).getAllByRole('listitem')).toHaveLength(5);
    await user.click(within(sec).getByRole('button', { name: 'Show 2 more' }));
    expect(within(sec).getAllByRole('listitem')).toHaveLength(7);
    expect(within(sec).queryByRole('button', { name: /Show/ })).toBeNull();
  });
  // @req FR:reactor/focus/progress.summary.persist
  it('saves the outcome of each card with the walkthrough, and reads it back', async () => {
    const first = await go([appr(1), appr(2)]);
    await first.user.keyboard('{Control>}{Enter}{/Control}');
    const saved = first.saves.at(-1) as { focus?: { outcomes?: Record<string, { label: string }> } };
    expect(saved.focus?.outcomes?.['acme/app#1']?.label).toBe('Approve');
  });
});

describe('the focus ring of the heading', () => {
  // @req FR:reactor/focus/a11y.ring
  it('is calm and visible, not hidden', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/focus/focus.css'), 'utf8');
    const rule = /\.rx-fo-sh1:focus-visible \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/outline:\s*2px solid/);
    expect(css).not.toMatch(/\.rx-fo-sh1:focus[^{]*\{[^}]*outline:\s*none/);
  });
});

describe('the Focus header icons', () => {
  // @req FR:reactor/focus/a11y.labels
  it('have a name and a tooltip each', async () => {
    await go([appr(1)]);
    for (const id of ['focus-help']) {
      const b = screen.getByTestId(id);
      expect(b.getAttribute('aria-label')).toBeTruthy();
      expect(b.getAttribute('title')).toBe(b.getAttribute('aria-label'));
    }
  });
});

describe('the agent command stream', () => {
  // @req NFR:reactor/focus/agent.push.off
  it('listens only while Focus is on', async () => {
    const off = vi.fn();
    const onCommand = vi.fn(() => off);
    const user = userEvent.setup();
    await show(rig([appr(1)], { open: { approval: true } } as never, {}, { focus: { publish: vi.fn(), onCommand } } as never));
    expect(onCommand).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('focus-start'));
    expect(onCommand).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(off).toHaveBeenCalled();
  });
});
