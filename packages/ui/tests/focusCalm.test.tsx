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
  // @req FR:reactor/focus/enter.button.menu
  // @req FR:reactor/focus/enter.button.line
  // @req FR:reactor/focus/enter.button.scope
  it('offers this view and all repos, each with its count and a line of what it covers', async () => {
    const user = userEvent.setup();
    const r = [mk(1, 'approval', {}, { action: 'approve' }), mk(2, 'approval', {}, { action: 'approve' }), mk(3, 'approval', {}, { action: 'approve', repo: 'acme/lib', url: 'https://github.com/acme/lib/pull/3' })];
    await show(rig(r, { open: { approval: true }, repos: ['acme/app'] } as never));
    expect(screen.getByTestId('focus-start')).toHaveTextContent('2');
    await user.click(screen.getByTestId('focus-menu'));
    const view = await screen.findByTestId('focus-this-view');
    expect(view).toHaveTextContent('Focus this view (2)');
    expect(view).toHaveTextContent('app');
    const all = screen.getByTestId('focus-all');
    expect(all).toHaveTextContent('Focus all repos (3)');
    await user.click(all);
    expect(document.querySelector('.rx-fo-prog')?.textContent).toMatch(/1 of 3/);
  });
  // @req FR:reactor/focus/enter.button.one
  it('offers one item when the view covers every repo', async () => {
    const { user } = await go();
    await user.click(screen.getByTestId('focus-menu'));
    expect(await screen.findByTestId('focus-this-view')).toBeInTheDocument();
    expect(screen.queryByTestId('focus-all')).toBeNull();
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
  it('opens when Focus starts and follows each card', async () => {
    const open = vi.fn();
    const { user, saves } = await go({}, { pane: pane(), open });
    await user.keyboard('f');
    expect(open).toHaveBeenLastCalledWith('https://github.com/acme/app/pull/1');
    await waitFor(() => expect(saves.at(-1)?.pane?.open).toBe(true));
    await user.keyboard('j');
    expect(open).toHaveBeenLastCalledWith('https://github.com/acme/app/pull/3');
  });
});

// @req FR:reactor/focus/view.exit
describe('the calm card', () => {
  it('has a clear Exit Focus button, and shows the progress in the header', async () => {
    const { user } = await go();
    await user.keyboard('f');
    expect(screen.getByRole('button', { name: 'Exit Focus' })).toHaveAttribute('data-testid', 'focus-exit');
    // @req FR:reactor/focus/view.header
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('1 of 3 · ~6 min left');
    await user.click(screen.getByTestId('focus-exit'));
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
  });
  // @req FR:reactor/focus/view.scope
  it('has one compact scope and mode control with the counts, and no Take row', async () => {
    const { user } = await go();
    await user.keyboard('f');
    const sel = screen.getByTestId('focus-scope');
    expect(sel).toHaveAccessibleName('Focus scope');
    expect(sel.querySelector('option:checked')?.textContent).toBe('All · 3');
    expect(screen.queryByText('Take')).toBeNull();
  });
  // @req FR:reactor/focus/view.text
  it('derives the lines from structured fields, with no joined labels and no stray marks', async () => {
    const { user } = await go();
    await user.keyboard('f');
    expect(card()).not.toHaveTextContent('Needs review:');
    expect(card()).not.toHaveTextContent(/Needs review: Recommend/);
    expect(within(card()).queryByText('?')).toBeNull();
    expect(within(card()).queryByRole('button', { name: /Show the scores/ })).toBeNull();
    expect(screen.getByTestId('focus-title')).toHaveTextContent('Subject 1');
    expect(screen.getByTestId('focus-ref')).toHaveTextContent('app #1');
    expect(screen.getByTestId('focus-why')).toHaveTextContent('Blocker · 1 min');
    expect(screen.getByTestId('focus-rec')).toHaveTextContent('Safe to approve');
  });
  // @req FR:reactor/focus/order.why.detail
  it('opens the three scores from the why line', async () => {
    const { user } = await go();
    await user.keyboard('f');
    await user.click(screen.getByTestId('focus-why'));
    expect(screen.getByRole('note')).toHaveTextContent('Tier 0, unblock 0, effort 1 min');
  });
  // @req FR:reactor/focus/view.alt
  // @req FR:reactor/focus/view.skip
  it('has one primary button, a quiet row of alternatives, and Skip and Later', async () => {
    const { user } = await go();
    await user.keyboard('f');
    expect(document.querySelectorAll('[data-testid="focus-card"] [data-primary]')).toHaveLength(1);
    expect(screen.getByTestId('focus-primary')).toHaveTextContent('Approve');
    expect(screen.getByTestId('focus-alt-request-changes')).toBeInTheDocument();
    expect(screen.getByTestId('focus-skip')).toBeInTheDocument();
    expect(screen.getByTestId('focus-later')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/view.keys
  it('hides the key hints until hover, and opens the cheat sheet on ?', async () => {
    const { user } = await go();
    await user.keyboard('f');
    expect(css).toMatch(/\.rx-fo-card kbd \{[^}]*opacity: 0/);
    expect(css).toMatch(/\.rx-fo-card (button|\[data-hint\])?:?(hover|focus-visible)[^{]*kbd[^{]*\{[^}]*opacity: \.?\d/);
    await user.keyboard('?');
    const sheet = screen.getByRole('dialog', { name: 'Focus shortcuts' });
    expect(within(sheet).getByText('Skip')).toBeInTheDocument();
    // @req FR:reactor/focus/keys.exit
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Focus shortcuts' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Focus' })).toBeInTheDocument();
  });
  // @req FR:reactor/focus/progress.next
  it('collapses the upcoming cards to Up next (n), and opens them on a click', async () => {
    const { user } = await go();
    await user.keyboard('f');
    const b = screen.getByTestId('focus-upnext');
    expect(b).toHaveTextContent('Up next (2)');
    expect(b).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Next cards')).toBeNull();
    await user.click(b);
    expect(within(screen.getByLabelText('Next cards')).getAllByRole('listitem')).toHaveLength(2);
  });
});

// @req FR:reactor/focus/agent.ui
describe('agent ready', () => {
  it('gives each control a stable name, role, and test id', async () => {
    const { user } = await go();
    await user.keyboard('f');
    for (const id of ['focus-view', 'focus-exit', 'focus-progress', 'focus-scope', 'focus-card', 'focus-title', 'focus-why', 'focus-primary', 'focus-skip', 'focus-later', 'focus-open', 'focus-pin', 'focus-undo', 'focus-help']) expect(screen.getByTestId(id), id).toBeInTheDocument();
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
    await user.keyboard('f');
    const s = a.last();
    expect(s).toMatchObject({ on: true, position: 1, total: 3, current: { pr: 'acme/app#1', title: 'Subject 1', why: 'Blocker · 1 min', recommendation: 'Safe to approve', primary: { id: 'approve', label: 'Approve' } } });
    expect(s.queue!.map((c) => c.pr)).toEqual(['acme/app#1', 'acme/app#3', 'acme/app#2']);
    // @req FR:reactor/focus/agent.read.card
    expect(s.current!.alternatives.map((x) => x.id)).toEqual(expect.arrayContaining(['request-changes', 'skip', 'later']));
  });
  it('publishes on: false when Focus ends', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.keyboard('f');
    await user.keyboard('{Escape}');
    expect(a.last().on).toBe(false);
  });
  // @req FR:reactor/focus/agent.act.same
  it('runs skip, next, prev, pin, and exit as the controls do', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.keyboard('f');
    await a.send({ type: 'skip' });
    expect(card()).toHaveTextContent('Subject 3');
    await a.send({ type: 'next' });
    expect(card()).toHaveTextContent('Subject 2');
    await a.send({ type: 'prev' });
    expect(card()).toHaveTextContent('Subject 3');
    await a.send({ type: 'pin' });
    expect(within(card()).getByTestId('focus-pin')).toHaveTextContent('Unpin');
    await a.send({ type: 'exit' });
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
  });
  it('runs an action by id through the same hold and undo as the button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const a = agent();
    const { user, setAction } = await go({}, { focus: a.focus });
    await user.keyboard('f');
    await a.send({ type: 'run', action: 'request-changes' });
    expect(setAction).not.toHaveBeenCalled();
    await a.send({ type: 'undo' });
    expect(card()).toHaveTextContent('Subject 1');
    await a.send({ type: 'run' });
    await act(async () => { vi.advanceTimersByTime(8100); });
    expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'approve' }));
  });
  it('sets Later through the same path', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.keyboard('f');
    await a.send({ type: 'later' });
    expect(card()).toHaveTextContent('Subject 3');
    expect(screen.getByText(/Later on app 1/)).toBeInTheDocument();
  });
  it('answers a decision by option and button', async () => {
    const a = agent();
    const { user } = await go({}, { focus: a.focus });
    await user.keyboard('f');
    await a.send({ type: 'skip' });
    expect(card()).toHaveTextContent('Subject 3');
    await a.send({ type: 'answer', option: 2 });
    expect((within(card()).getAllByRole('radio')[1] as HTMLInputElement).checked).toBe(true);
    expect(a.last().current).toMatchObject({ pr: 'acme/app#3', question: true });
  });
});
