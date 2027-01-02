import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusCommand, FocusSnapshot } from '@xerilium/catalyst-queue/focus';
import type { PageState } from '@xerilium/catalyst-queue/schema';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { mk, rig, show } from './rig';

const q: QuestionSet = { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which way?', options: [{ label: 'One', recommended: true }, { label: 'Two' }] }] };
const rows = () => [
  mk(1, 'approval', { importance: 'blocker', verdict: 'Safe to approve' }, { action: 'approve', minutes: 1, reason: 'Needs review: Recommend: Request changes' }),
  mk(2, 'approval', {}, { action: 'approve', minutes: 4 }),
  mk(3, 'decision', { ask: 'Pick', tag: 'Decide', question: q }, { action: 'decide', minutes: 1 }),
  mk(4, 'pending', {}, { action: 'sweep' }),
];
const css = readFileSync(resolve(process.cwd(), 'src/focus/focus.css'), 'utf8');
const go = async (state: PageState = {}, host: Record<string, unknown> = {}, r = rows()) => {
  const user = userEvent.setup();
  const setAction = vi.fn(async () => undefined);
  const g = await show(rig(r, { open: { approval: true, decision: true }, ...state } as never, {}, { setAction, ...host } as never));
  return { user, setAction, ...g };
};
const card = () => screen.getByTestId('focus-card');
afterEach(() => { vi.useRealTimers(); });

// @req FR:reactor/focus/enter.button
describe('the Focus split button', () => {
  // @req FR:reactor/focus/enter.button.place
  it('sits in the command bar next to Refresh list, with the count of the view', async () => {
    await go();
    const bar = screen.getByRole('toolbar');
    const split = within(bar).getByRole('group', { name: 'Focus' });
    expect(split).toHaveAttribute('data-testid', 'focus-split');
    expect(within(split).getByTestId('focus-start')).toHaveTextContent('3');
    // @req FR:reactor/focus/enter.button.place
    expect(split.parentElement?.querySelector('.rx-rf')).not.toBeNull();
    expect(document.querySelector('.rx-fbar')).toBeNull();
  });
  // @req FR:reactor/focus/pre.skip
  it('starts at once when the view offers no choice', async () => {
    const { user } = await go();
    expect(screen.queryByTestId('focus-menu')).toBeNull();
  });
  // @req FR:reactor/focus/enter.button.hidden
  it('is off, with the reason in its tooltip, while nothing waits', async () => {
    await go({}, {}, [mk(4, 'pending', {}, { action: 'sweep' })]);
    expect(screen.getByTestId('focus-start')).toBeDisabled();
    expect(screen.getByTestId('focus-start')).toHaveAttribute('title', 'Nothing waits on you');
  });
});

// @req FR:reactor/focus/enter.group.tip
describe('the group icon', () => {
  it('shows the tooltip with the count, and no text button for Focus in any group header', async () => {
    await go();
    const sec = document.querySelector('section[data-group-id="approval"]') as HTMLElement;
    expect(within(sec).getByRole('button', { name: 'Focus these' })).toHaveAttribute('title', 'Focus these (2)');
    expect(screen.queryByRole('button', { name: /Answer next|Review next/ })).toBeNull();
  });
});

// @req FR:reactor/focus/enter.@page.open
describe('the pane', () => {
  const pane = () => ({ command: vi.fn(), onState: vi.fn(() => () => undefined) });
  // @req FR:reactor/focus/card.advance.pane
  it('opens when Focus starts and follows each card', async () => {
    const open = vi.fn();
    const { user, saves } = await go({}, { pane: pane(), open });
    await user.click(screen.getByTestId('focus-start'));
    expect(open).toHaveBeenLastCalledWith('https://github.com/acme/app/pull/1');
    await waitFor(() => expect(saves.at(-1)?.pane?.open).toBe(true));
    await user.keyboard('{Control>}{ArrowRight}{/Control}');
    expect(open).toHaveBeenLastCalledWith('https://github.com/acme/app/pull/3');
  });
});

// @req FR:reactor/focus/view.exit
describe('the calm card', () => {
  // @req FR:reactor/focus/enter.button.count
  // @req FR:reactor/focus/view.header.sub
  // @req FR:reactor/focus/view.commands
  it('has a Leave focus command, no close button, and shows the progress in the header', async () => {
    const { user } = await go();
    await user.click(screen.getByTestId('focus-start'));
    // @req FR:reactor/focus/view.exit
    expect(screen.queryByRole('button', { name: 'Exit Focus' })).toBeNull();
    expect(document.querySelector('.rx-head [data-testid=focus-exit]')).toBeNull();
    // @req FR:reactor/focus/view.header
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('1 of 3 questions');
    expect(screen.getByTestId('focus-time')).toHaveTextContent('~6 min left');
    await user.click(screen.getByTestId('focus-leave'));
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
    expect(screen.getByTestId('focus-start')).toHaveTextContent('Focus (3)');
  });
  // @req FR:reactor/focus/view.scope
  it('has one compact scope and mode control with the counts, and no Take row', async () => {
    const { user } = await go();
    await user.click(screen.getByTestId('focus-start'));
    const sel = screen.getByTestId('focus-scope');
    expect(sel).toHaveAccessibleName('Show all');
    expect(sel.querySelector('option:checked')?.textContent).toBe('Show all · 3');
    expect(within(screen.getByRole('toolbar')).getByTestId('focus-scope')).toBe(sel);
    expect(screen.queryByText('Take')).toBeNull();
  });
  // @req FR:reactor/focus/view.text
  it('derives the lines from structured fields, with no joined labels and no stray marks', async () => {
    const { user } = await go();
    await user.click(screen.getByTestId('focus-start'));
    expect(card()).not.toHaveTextContent('Needs review:');
    expect(card()).not.toHaveTextContent(/Needs review: Recommend/);
    expect(within(card()).queryByText('?')).toBeNull();
    expect(within(card()).queryByRole('button', { name: /Show the scores/ })).toBeNull();
    expect(screen.getByTestId('focus-title')).toHaveTextContent('Subject 1');
    expect(screen.getByTestId('focus-ref')).toHaveTextContent('app 1');
    expect(screen.getByTestId('focus-why')).not.toHaveTextContent('min');
    expect(screen.getByTestId('focus-next')).toHaveTextContent(/· 1 min$/);
    expect(card()).not.toHaveTextContent(/tier|No recommendation yet/i);
    expect(screen.getByTestId('focus-brief')).toHaveTextContent('Looks fine.');
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('The AI recommends approving');
  });
  // @req FR:reactor/focus/card.alternatives
  // @req FR:reactor/focus/card.always
  // @req FR:reactor/focus/card.primary.one
  // @req FR:reactor/focus/card.alternatives
  it('has one primary button, one alternative, Skip, and an overflow menu with Snooze', async () => {
    const { user } = await go();
    await user.click(screen.getByTestId('focus-start'));
    expect(document.querySelectorAll('[data-testid="focus-card"] [data-primary]')).toHaveLength(1);
    expect(screen.getByTestId('focus-primary')).toHaveTextContent('Approve');
    expect(screen.getByTestId('focus-alt-request-changes')).toBeInTheDocument();
    expect(screen.getByTestId('focus-skip')).toBeInTheDocument();
    for (const id of ['focus-later', 'focus-open', 'focus-pin', 'focus-undo']) expect(screen.queryByTestId(id)).toBeNull();
    await user.click(screen.getByTestId('focus-overflow'));
    expect(await screen.findByTestId('focus-snooze')).toHaveTextContent('Snooze until Monday');
  });
  // @req FR:reactor/focus/view.keys
  // @req FR:reactor/focus/view.keys.hint
  it('shows no key on a button, and opens the cheat sheet on Cmd+/', async () => {
    const { user } = await go();
    await user.click(screen.getByTestId('focus-start'));
    // @req FR:reactor/focus/view.keys.hint
    expect(screen.getByTestId('focus-primary').querySelector('kbd')).toBeNull();
    expect(screen.getByTestId('focus-skip')).toHaveAttribute('title', 'Skip');
    await user.keyboard('{Control>}/{/Control}');
    const sheet = screen.getByRole('dialog', { name: 'Focus shortcuts' });
    expect(within(sheet).getByText('Next card')).toBeInTheDocument();
    // @req FR:reactor/focus/keys.exit
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Focus shortcuts' })).toBeNull();
    expect(await screen.findByRole('region', { name: 'Focus' })).toBeInTheDocument();
  });
});

// @req FR:reactor/focus/agent.ui
describe('agent ready', () => {
  it('gives each control a stable name, role, and test id', async () => {
    const { user } = await go();
    await user.click(screen.getByTestId('focus-start'));
    for (const id of ['focus-view', 'focus-progress', 'focus-scope', 'focus-card', 'focus-title', 'focus-why', 'focus-primary', 'focus-skip', 'focus-overflow']) expect(screen.getByTestId(id), id).toBeInTheDocument();
    for (const el of document.querySelectorAll('[data-testid^="focus-"]')) {
      if (el.tagName === 'BUTTON') expect(el, el.getAttribute('data-testid') ?? '').toHaveAccessibleName();
    }
    expect(screen.getByRole('region', { name: 'Focus' })).toHaveAttribute('data-testid', 'focus-view');
  });

  const agent = () => {
    let fn: ((c: FocusCommand) => void) | undefined;
    const publish = vi.fn((_s: FocusSnapshot) => undefined);
    return { publish, send: (c: FocusCommand) => act(() => { fn!(c); }), focus: { publish, onCommand: (f: (c: FocusCommand) => void) => { fn = f; return () => { fn = undefined; }; } }, last: () => publish.mock.calls.at(-1)![0] };
  };
  // @req FR:reactor/focus/agent.read
  it('publishes the queue, the current card, and why it is next', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.click(screen.getByTestId('focus-start'));
    const s = a.last();
    expect(s).toMatchObject({ on: true, position: 1, total: 3, current: { pr: 'acme/app#1', title: 'Subject 1', why: 'Blocker · 1 min', recommendation: 'Safe to approve', primary: { id: 'approve', label: 'Approve' } } });
    expect(s.queue!.map((c) => c.pr)).toEqual(['acme/app#1', 'acme/app#3', 'acme/app#2']);
    // @req FR:reactor/focus/agent.read.card
    expect(s.current!.alternatives.map((x) => x.id)).toEqual(expect.arrayContaining(['request-changes', 'skip', 'snooze']));
  });
  // @req FR:reactor/focus/agent.read.off
  it('publishes on: false when Focus ends', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.click(screen.getByTestId('focus-start'));
    await user.keyboard('{Escape}');
    expect(a.last().on).toBe(false);
  });
  // @req FR:reactor/focus/agent.act.same
  it('runs skip, next, prev, and exit as the controls do', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.click(screen.getByTestId('focus-start'));
    await a.send({ type: 'skip' });
    expect(card()).toHaveTextContent('Subject 3');
    await a.send({ type: 'next' });
    expect(card()).toHaveTextContent('Subject 2');
    await a.send({ type: 'prev' });
    expect(card()).toHaveTextContent('Subject 3');
    await a.send({ type: 'exit' });
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
  });
  it('runs an action by id through the same hold and undo as the button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const a = agent();
    const { user, setAction } = await go({}, { focus: a.focus });
    await user.click(screen.getByTestId('focus-start'));
    await a.send({ type: 'run', action: 'request-changes' });
    expect(setAction).not.toHaveBeenCalled();
    await a.send({ type: 'undo' });
    expect(card()).toHaveTextContent('Subject 1');
    await a.send({ type: 'run' });
    await act(async () => { vi.advanceTimersByTime(8100); });
    expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'approve' }));
  });
  it('snoozes through the same path', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.click(screen.getByTestId('focus-start'));
    await a.send({ type: 'later' });
    expect(card()).toHaveTextContent('Subject 3');
    expect(screen.getByText(/Snooze on app 1/)).toBeInTheDocument();
  });
  it('answers a decision by option and button', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.click(screen.getByTestId('focus-start'));
    await a.send({ type: 'skip' });
    expect(card()).toHaveTextContent('Subject 3');
    await a.send({ type: 'answer', option: 2 });
    expect((within(card()).getAllByRole('radio')[1] as HTMLInputElement).checked).toBe(true);
    expect(a.last().current).toMatchObject({ pr: 'acme/app#3', question: true });
  });
});
