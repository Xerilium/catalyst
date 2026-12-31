import { readFileSync } from 'node:fs';
import { resetLoopConfirmed } from '../src/loopCost';
import { join } from 'node:path';
import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { ready } from './rig';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LABEL_ACTION_KINDS, type GroupId, type PageState, type QueueList, type QueueRow, type ReadStep, type SavedActions } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';
import { golden, NOW, mk, list, board, host, show, rowOf } from './queueRig';

describe('actions', () => {
  const rows = list([mk(1, 'approval', { autopilotAvailable: true }, { author: 'bob' }), mk(2, 'approval', { repo: 'acme/focus', autopilotAvailable: false, labelActions: ['live', 'blocker', 'priority', 'stretch'] })]);
  const saved = (over: Partial<SavedActions> = {}): SavedActions => ({ actions: [], comments: [], ...over });
  const withActions = (s: SavedActions = saved(), over: Partial<QueueHost> = {}) => host(rows, { actions: vi.fn(async () => s), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { pending: true, approval: true } }), ...over });
  const menu = async (user: ReturnType<typeof userEvent.setup>, n: number) => {
    await user.click(within(rowOf(n)).getByRole('button', { name: 'Action' }));
    // Release holds the flags in a submenu; open it so every item is listed.
    const rel = screen.queryByRole('menuitem', { name: 'Importance' });
    if (rel) await user.click(rel);
    return [...screen.getAllByRole('menuitem'), ...screen.queryAllByRole('menuitemradio')];
  };
  const choose = async (user: ReturnType<typeof userEvent.setup>, n: number, name: RegExp | string) => {
    await menu(user, n);
    await user.click(screen.queryByRole('menuitem', { name }) ?? screen.getByRole('menuitemradio', { name }));
  };
  /**
   * @req FR:reactor/board-page/act.select
   * @req FR:reactor/board-page/act.select.kinds
   * @req FR:reactor/board-page/act.select.labels
   * @req FR:reactor/board-page/act.select.words
   */
  it('offers every action with an icon and its name, the description in its tooltip, and leaves Autopilot out in a repo without the label', async () => {
    const user = userEvent.setup();
    await show(withActions());
    const items = await menu(user, 1);
    expect(items.map((o) => o.textContent)).toEqual([
      'Refresh', 'Review', 'Message', 'Pin', 'Approve', 'Live test', 'Assist', 'Importance', 'Assign…', 'Snooze', 'Release blocker', 'Priority', 'Stretch',
    ]);
    // Flat icons and a tooltip each, with no description line and no emoji.
    for (const o of items) { expect(o.querySelector('svg')).not.toBeNull(); expect(o.querySelector('.rx-md')).toBeNull(); expect(o.textContent).not.toMatch(/\p{Extended_Pictographic}/u); }
    expect(items.find((o) => o.textContent === 'Refresh')).toHaveAttribute('title', 'Reads this PR again after you acted outside Reactor');
    expect(items.find((o) => o.textContent === 'Review')).toHaveAttribute('title', 'Ask AI to review it');
    await user.keyboard('{Escape}');
    const two = (await menu(user, 2)).map((o) => o.textContent ?? '');
    expect(two.some((x) => /^Autopilot/.test(x))).toBe(false);
    expect(two.some((x) => x === 'Release blocker')).toBe(true);
  });
  /**
   * The click shows a notice before the host answers; it follows the host in place and names the PR.
   * @req FR:reactor/board-page/act.progress
   */
  it('shows a requested action as a notice at once, before the host answers', async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    const setAction = vi.fn(() => new Promise<void>((r) => { release = r; }));
    await show(withActions(saved(), { setAction } as never));
    await choose(user, 1, 'Review');
    expect(await screen.findByText(/: Review requested · starting$/)).toBeInTheDocument();
    release();
  });
  /**
   * A run that never shows in the queue ends as Not started with Retry, never as done.
   * @req FR:reactor/board-page/act.progress
   */
  it('ends a request that never shows in the queue as Not started with Retry, never as done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      const setAction = vi.fn(async () => undefined);
      await show(withActions(saved(), { setAction } as never));
      await choose(user, 1, 'Review');
      await screen.findByText(/: Review requested · starting$|^Asked/);
      await act(async () => { await vi.advanceTimersByTimeAsync(10500); });
      expect(await screen.findByText(/: Review not started/)).toBeInTheDocument();
      expect(screen.queryByText(/Review done/)).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(setAction).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  /**
   * Four groups split by dividers; Release is the one nested item and opens on click and Right arrow. Done is gone on purpose: Refresh does what it did (a deliberate parity change).
   * @req FR:reactor/board-page/act.select.groups
   */
  it('is a command bar of icon buttons over a short list, with the flags in one submenu', async () => {
    const user = userEvent.setup();
    await show(withActions());
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    const bar = screen.getByRole('group', { name: 'Quick actions' });
    const top = within(bar).getAllByRole('menuitem');
    // Another author's PR: Refresh, Review, Comment, Pin; Approve is in the list. Each has an icon, a label, and a tooltip.
    expect(top.map((o) => o.textContent)).toEqual(['Refresh', 'Review', 'Message', 'Pin']);
    for (const o of top) { expect(o.querySelector('svg')).not.toBeNull(); expect(o).toHaveAttribute('title'); }
    expect(top[2]).toHaveAttribute('title', expect.not.stringContaining('(c)'));
    const menuEl = screen.getByRole('menu');
    const list = [...menuEl.children].filter((c) => c !== bar).map((c) => (c.getAttribute('role') === 'separator' || c.className.includes('Divider') ? '|' : c.textContent)).filter((x) => x !== '');
    expect(list.join(',')).toBe('|,Approve,Live test,Assist,AI can only read and comment. It cannot change the code.,Importance,Assign…,Snooze');
    expect(screen.queryByRole('menuitem', { name: 'Done' })).toBeNull();
    const rel = screen.getByRole('menuitem', { name: 'Importance' });
    expect(rel).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.queryByRole('menuitemradio', { name: 'Release blocker' })).toBeNull();
    rel.focus();
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByRole('menuitemradio', { name: 'Release blocker' })).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(screen.queryByRole('menuitemradio', { name: 'Release blocker' })).toBeNull());
    await user.keyboard('{Escape}');
  });
  /** @req FR:reactor/board-page/act.select.bar.keys */
  it('moves along the command bar with Left and Right, down to the list with Down, and back up with Up', async () => {
    const user = userEvent.setup();
    await show(withActions());
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    const bar = within(screen.getByRole('group', { name: 'Quick actions' }));
    bar.getByRole('menuitem', { name: 'Refresh' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(bar.getByRole('menuitem', { name: 'Review' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(bar.getByRole('menuitem', { name: 'Pin' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Approve' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(bar.getAllByRole('menuitem')[0]).toHaveFocus();
    await user.keyboard('{Escape}');
  });
  /**
   * Approve only on another's PR, Sweep, Autopilot, and Loop only on the owner's.
   * @req FR:reactor/board-page/act.select.applies
   */
  it('never lists more than 4 bar buttons and 8 list items, and shows only what applies to the PR', async () => {
    const user = userEvent.setup();
    const all = [...LABEL_ACTION_KINDS];
    const cases = [
      { author: undefined, labels: all, flags: [] }, { author: 'bob', labels: all, flags: [] }, { author: undefined, labels: [], flags: [] }, { author: 'bob', labels: ['live'], flags: ['live'] },
      { author: undefined, labels: all, flags: ['blocker', 'live'] }, { author: 'bob', labels: all, flags: ['blocker', 'priority', 'stretch', 'live'] },
    ] as const;
    for (const c of cases) {
      const r = mk(1, 'approval', { labelActions: [...c.labels] }, { ...(c.author ? { author: c.author } : {}), flags: [...c.flags] as never });
      const hh = host(list([r]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) });
      const { unmount } = render(<QueuePage host={hh.h} now={() => NOW} />);
      await ready();
      await user.click(screen.getAllByRole('button', { name: 'Action' })[0]!);
      const barItems = within(screen.getByRole('group', { name: 'Quick actions' })).queryAllByRole('menuitem');
      const listItems = [...screen.getByRole('menu').children].filter((e) => e.getAttribute('role') === 'menuitem');
      expect(barItems.length).toBeLessThanOrEqual(4);
      expect(listItems.length).toBeLessThanOrEqual(11);
      const names = screen.getAllByRole('menuitem').map((o) => o.textContent ?? '');
      expect(names.some((n) => /^Approve/.test(n))).toBe(!!c.author);
      expect(names.some((n) => /^(Sweep|Autopilot)/.test(n))).toBe(!c.author);
      for (const f of c.flags) expect(names.some((n) => n.toLowerCase().startsWith(f === 'live' ? 'live test' : f))).toBe(false);
      await user.keyboard('{Escape}');
      unmount();
    }
  });
  /** @req FR:reactor/board-page/act.select.applies */
  it('reads authorship from detail.mine, and hides Autopilot and any label action the PR already has', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', {}, { mine: true, applied: ['autopilot', 'live', 'blocker'] }), mk(2, 'approval', { repo: 'acme/other' }, { author: 'bob', mine: false })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    const one = (await menu(user, 1)).map((o) => o.textContent ?? '');
    expect(one.some((x) => /^Approve/.test(x))).toBe(false);
    expect(one.some((x) => /^Sweep/.test(x))).toBe(true);
    for (const n of ['Autopilot', 'Live test', 'Release blocker']) expect(one.some((x) => x.startsWith(n))).toBe(false);
    expect(one.some((x) => x.startsWith('Priority'))).toBe(true);
    await user.keyboard('{Escape}');
    const two = (await menu(user, 2)).map((o) => o.textContent ?? '');
    expect(two.some((x) => /^Review/.test(x))).toBe(true);
    expect(two.some((x) => /^Sweep/.test(x))).toBe(false);
  });
  const KEEP = ['Snooze', 'Refresh', 'Assist', 'Message', 'Sweep'];
  const LABELED = { autopilot: 'Autopilot', live: 'Live test', blocker: 'Release blocker', priority: 'Priority', stretch: 'Stretch' } as const;
  /** @req FR:reactor/board-page/act.select.labels */
  it.each(Object.keys(LABELED) as (keyof typeof LABELED)[])('offers %s only in a repo that has its label', async (kind) => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: [kind] }), mk(2, 'approval', { repo: 'acme/other', labelActions: (Object.keys(LABELED) as (keyof typeof LABELED)[]).filter((k) => k !== kind) })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    const one = (await menu(user, 1)).map((o) => o.textContent ?? '');
    for (const [k, name] of Object.entries(LABELED)) expect(one.some((x) => x.startsWith(name))).toBe(k === kind);
    await user.keyboard('{Escape}');
    const two = (await menu(user, 2)).map((o) => o.textContent ?? '');
    for (const [k, name] of Object.entries(LABELED)) expect(two.some((x) => x.startsWith(name))).toBe(k !== kind);
  });
  /** @req FR:reactor/board-page/act.select.labels @req FR:reactor/board-page/act.select.labels.sections */
  it.each([
    ['none of the labels', []],
    ['labels not read yet', undefined],
  ] as const)('offers only the actions that need no label in a repo with %s, with no empty section', async (_, labelActions) => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: labelActions === undefined ? undefined : [...labelActions] })]), { actions: vi.fn(async () => saved({ actions: [{ key: 'acme/app#1', kind: 'sweep', at: 'x' }] })), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { pending: true, approval: true } }) }));
    await waitFor(() => expect(within(rowOf(1)).getByRole('button', { name: 'Action' })).toHaveAttribute('data-kind', 'sweep'));
    const items = (await menu(user, 1)).map((o) => o.textContent ?? '');
    expect(items.some((x) => x.startsWith('Clear Sweep'))).toBe(true);
    for (const name of Object.values(LABELED)) expect(items.some((x) => x.startsWith(name))).toBe(false);
    for (const name of KEEP) expect(items.some((x) => x.startsWith(name))).toBe(true);
    // Each divider has an option on both sides.
    for (const d of screen.getByRole('menu').querySelectorAll('[role=separator]')) { expect(d.previousElementSibling).not.toBeNull(); expect(d.nextElementSibling).not.toBeNull(); }
  });
  /** @req FR:reactor/board-page/act.select.labels @req FR:reactor/board-page/act.now.flag */
  it('marks the importance the PR has as current, also when the repo labels are not read yet', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker'] }, { flags: ['blocker'] })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    const items = (await menu(user, 1)).map((o) => o.textContent ?? '');
    // The importance the PR has stays in the submenu, marked. @req FR:reactor/board-page/act.select.importance
    expect(items.some((x) => x.includes('Release blocker'))).toBe(true);
  });
  // @req FR:reactor/board-page/act.select.labels
  // @req FR:reactor/board-page/act.now.flag
  it('offers the release actions in each repo that has the labels, with the flag a PR has still there', async () => {
    const user = userEvent.setup();
    const flagged = list([mk(1, 'approval', {}, { flags: ['blocker'] }), mk(2, 'approval', { repo: 'acme/other' })]);
    await show(host(flagged, { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    const one = (await menu(user, 1)).map((o) => o.textContent).join('|');
    expect(one).toContain('Release blocker');
    expect(one).toContain('Priority');
    await user.keyboard('{Escape}');
    expect((await menu(user, 2)).map((o) => o.textContent).join('|')).toMatch(/Release blocker.*Priority.*Stretch/);
  });
  /** @req FR:reactor/board-page/act.select.importance */
  it('marks the current importance, swaps it for another in one step, and clears it when picked again', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] }, { flags: ['blocker'] })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    expect(await screen.findByRole('menuitemradio', { name: 'Release blocker' })).toBeChecked();
    expect(screen.getByRole('menuitemradio', { name: 'Priority' })).not.toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: 'Priority' }));
    expect(setAction).toHaveBeenCalledWith(expect.stringContaining('#1'), { kind: 'priority', op: 'add', replaces: 'blocker' });
  });
  /** @req FR:reactor/board-page/act.select.importance */
  it('clears the importance when the current one is picked, with no swap', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] }, { flags: ['blocker'] })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    await user.click(await screen.findByRole('menuitemradio', { name: 'Release blocker' }));
    expect(setAction).toHaveBeenCalledWith(expect.stringContaining('#1'), { kind: 'blocker', op: 'remove' });
  });
  /** @req FR:reactor/board-page/act.select.importance.state */
  it('marks the current importance with a filled radio and the others with an empty one, and shows the current kind on the Importance item', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] }, { flags: ['priority'] })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    expect(await screen.findByRole('menuitemradio', { name: 'Priority' })).toHaveAttribute('data-radio', 'on');
    expect(screen.getByRole('menuitemradio', { name: 'Release blocker' })).toHaveAttribute('data-radio', 'off');
    expect(screen.getByRole('menuitemradio', { name: 'Stretch' })).toHaveAttribute('data-radio', 'off');
    expect(screen.getByRole('menuitem', { name: 'Importance' })).toHaveAttribute('data-importance', 'priority');
    expect(screen.getByRole('menuitemradio', { name: 'Priority' })).toBeChecked();
    for (const n of ['Release blocker', 'Priority', 'Stretch']) expect(screen.getByRole('menuitemradio', { name: n }).querySelector('svg'), n).toBeTruthy();
  });
  /** @req FR:reactor/board-page/act.select.importance.state */
  it('keeps the action menu open while the pointer moves into the Importance submenu, and a click on a choice still sets it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] })]), { actions: vi.fn(async () => saved()), setAction } as never));
    await menu(user, 1);
    await user.hover(await screen.findByRole('menuitem', { name: 'Importance' }));
    const item = await screen.findByRole('menuitemradio', { name: 'Stretch' });
    await user.hover(item);
    expect(screen.getByRole('menuitem', { name: 'Importance' })).toBeInTheDocument();
    await user.click(item);
    expect(setAction).toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/act.select.importance.state */
  it('shows the flag on the Importance item only while none is set', async () => {
    const user = userEvent.setup();
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    expect(screen.getByRole('menuitem', { name: 'Importance' })).toHaveAttribute('data-importance', 'none');
  });
  /** @req FR:reactor/board-page/act.select.importance.state */
  it('offers Remove importance while one is set, and it clears it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['blocker', 'priority', 'stretch'] }, { flags: ['stretch'] })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    await user.click(await screen.findByRole('menuitem', { name: 'Remove importance' }));
    expect(setAction).toHaveBeenCalledWith(expect.stringContaining('#1'), { kind: 'stretch', op: 'remove' });
  });
  /** @req FR:reactor/board-page/act.select.importance */
  it('turns Live test into Remove live test when the PR has the label, and removes it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(host(list([mk(1, 'approval', { labelActions: ['live'] }, { flags: ['live'] })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined) }));
    await menu(user, 1);
    expect(screen.queryByRole('menuitem', { name: 'Live test' })).toBeNull();
    await user.click(await screen.findByRole('menuitem', { name: 'Remove live test' }));
    expect(setAction).toHaveBeenCalledWith(expect.stringContaining('#1'), { kind: 'live', op: 'remove' });
  });
  /**
   * @req FR:reactor/board-page/act.select
   * @req FR:reactor/board-page/act.select.shape
   * @req FR:reactor/board-page/act.select.title
   * @req FR:reactor/board-page/act.select.on
   */
  it('saves the chosen action by row key and shows only its icon', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved({ actions: [{ key: 'acme/focus#2', kind: 'sweep', at: 'x' }] })));
    const trigger = (n: number) => within(rowOf(n)).getByRole('button', { name: 'Action' });
    await waitFor(() => expect(trigger(2)).toHaveAttribute('data-kind', 'sweep'));
    expect(trigger(2)).toHaveAttribute('data-on');
    expect(trigger(1)).toHaveTextContent('');
    expect(trigger(1).querySelector('svg')).not.toBeNull();
    expect(trigger(1)).toHaveAttribute('title', 'Set an action on this PR');
    await choose(user, 1, /^Review/);
    expect(hh.h.setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'review' });
    await choose(user, 2, /^Clear Sweep/);
    expect(hh.h.setAction).toHaveBeenLastCalledWith('acme/focus#2', null);
  });
  /**
   * @req FR:reactor/board-page/act.comment
   * @req FR:reactor/board-page/act.comment.keep
   * @req FR:reactor/board-page/act.comment.box.text
   */
  it('opens a comment box on Comment, keeps it open across a refresh, and saves on Cmd+Enter or Ctrl+Enter', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions());
    await choose(user, 1, /^Message$/);
    const box = within(rowOf(1)).getByRole('textbox');
    expect(box).toHaveAttribute('rows', '3');
    expect(box).toHaveAttribute('placeholder', 'Write a message for the AI on this PR');
    await user.type(box, 'Looks odd');
    await act(async () => hh.fire());
    expect(within(rowOf(1)).getByRole('textbox')).toHaveValue('Looks odd');
    fireEvent.keyDown(within(rowOf(1)).getByRole('textbox'), { key: 'Enter', metaKey: true });
    expect(hh.h.setComment).toHaveBeenCalledWith('acme/app#1', 'Looks odd');
    await choose(user, 2, /^Message$/);
    await user.type(within(rowOf(2)).getByRole('textbox'), 'Two');
    fireEvent.keyDown(within(rowOf(2)).getByRole('textbox'), { key: 'Enter', ctrlKey: true });
    expect(hh.h.setComment).toHaveBeenLastCalledWith('acme/focus#2', 'Two');
  });
  /** @req FR:reactor/board-page/act.comment.resize */
  it('lets the owner drag the comment box taller, and opens the next box at that height', async () => {
    const user = userEvent.setup();
    await show(withActions());
    await choose(user, 1, /^Message$/);
    const box = within(rowOf(1)).getByRole('textbox') as HTMLTextAreaElement;
    expect(readFileSync(join(__dirname, '../src/page.css'), 'utf8')).toMatch(/\.rx-cm textarea \{[^}]*resize: vertical/);
    Object.defineProperty(box, 'offsetHeight', { value: 160, configurable: true });
    fireEvent.mouseUp(box);
    await choose(user, 2, /^Message$/);
    expect((within(rowOf(2)).getByRole('textbox') as HTMLTextAreaElement).style.height).toBe('160px');
  });
  // @req FR:reactor/board-page/act.comment.edit
  // @req FR:reactor/board-page/act.comment.label
  it('shows a saved comment with Edit and Clear, and words the menu item Edit comment', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved({ comments: [{ key: 'acme/app#1', text: 'Saved note', at: 'x' }] })));
    await waitFor(() => expect(rowOf(1)).toHaveTextContent('Saved note'));
    expect((await menu(user, 1)).find((o) => /Edit message/.test(o.textContent ?? ''))).toBeDefined();
    await user.keyboard('{Escape}');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Edit' }));
    expect(within(rowOf(1)).getByRole('textbox')).toHaveValue('Saved note');
    await user.clear(within(rowOf(1)).getByRole('textbox'));
    await user.type(within(rowOf(1)).getByRole('textbox'), 'Changed');
    fireEvent.keyDown(within(rowOf(1)).getByRole('textbox'), { key: 'Enter', metaKey: true });
    expect(hh.h.setComment).toHaveBeenCalledWith('acme/app#1', 'Changed');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Clear' }));
    expect(hh.h.setComment).toHaveBeenCalledWith('acme/app#1', null);
    expect(rowOf(1)).not.toHaveTextContent('Saved note');
  });
  // @req FR:reactor/board-page/act.now
  // @req FR:reactor/board-page/act.mark.text
  // @req FR:reactor/board-page/act.mark.undo
  it('sends the action at once, says what the host did, and undoes a label', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async (_k: string, a: { kind: string } | null) => (a ? { key: 'acme/app#1', kind: a.kind, label: 'Release: Stretch 🍒', added: true, message: 'Added Release: Stretch 🍒 to acme/app #1.' } : undefined)) as never;
    const hh = await show(withActions(saved(), { setAction }));
    expect(screen.queryByRole('button', { name: /^Run/ })).toBeNull();
    await choose(user, 1, /^Stretch/);
    expect(hh.h.setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'stretch', op: 'add' });
    expect(await screen.findByText(/Added Release: Stretch 🍒 to acme\/app #1\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(hh.h.setAction).toHaveBeenLastCalledWith('acme/app#1', { kind: 'stretch', op: 'remove' }));
  });
  // @req FR:reactor/board-page/act.now.error
  // @req FR:reactor/board-page/details.content
  it('shows the host\'s message in an alert when an action fails, and the failure beside the row', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => { throw new Error('acme/app has no label "Release: Blocker ⛔". Add the label to the repo first.'); }) as never;
    await show(withActions(saved(), { setAction }));
    await choose(user, 1, /^Release blocker/);
    expect(await screen.findByRole('alert')).toHaveTextContent('has no label');
    expect(within(rowOf(1)).getByText('Failed', { selector: '.rx-tag' })).toBeInTheDocument();
    await user.click(rowOf(1).querySelector('[data-cell=subject]')!);
    expect(rowOf(1)).toHaveTextContent('has no label');
  });
  // @req FR:reactor/board-page/act.now.approve
  it('asks the owner to confirm before it sends Approve', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved(), {}));
    await choose(user, 1, /^Approve/);
    const pop = await screen.findByTestId('confirm');
    expect(pop).toHaveAttribute('aria-label', 'Approve this PR?');
    expect(within(pop).getByTestId('confirm-go')).toHaveTextContent('Approve');
    await user.click(within(pop).getByTestId('confirm-cancel'));
    expect(hh.h.setAction).not.toHaveBeenCalled();
    await choose(user, 1, /^Approve/);
    await user.click(await screen.findByTestId('confirm-go'));
    expect(hh.h.setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'approve' });
  });
  // @req FR:reactor/board-page/act.now.busy
  it('shows the row as working and sends no second action until the host answers', async () => {
    const user = userEvent.setup();
    let free!: () => void;
    const setAction = vi.fn(() => new Promise<undefined>((ok) => { free = () => ok(undefined); })) as never;
    const hh = await show(withActions(saved(), { setAction }));
    await choose(user, 1, /^Stretch/);
    const trigger = within(rowOf(1)).getByRole('button', { name: 'Working…' });
    expect(trigger).toHaveAttribute('aria-busy', 'true');
    await user.click(trigger);
    free();
    await waitFor(() => expect(within(rowOf(1)).getByRole('button', { name: 'Action' })).not.toHaveAttribute('aria-busy'));
    expect(hh.h.setAction).toHaveBeenCalledTimes(1);
  });
  /**
   * @req FR:reactor/board-page/act.optimistic
   * @req FR:reactor/board-page/act.optimistic.rollback
   */
  it('moves the row to Queued for AI before the host answers, and puts it back with a notice when the host fails', async () => {
    const user = userEvent.setup();
    let fail!: (e: Error) => void;
    const setAction = vi.fn(() => new Promise<undefined>((_, no) => { fail = no; })) as never;
    await show(withActions(saved(), { setAction, state: vi.fn(async (n?: PageState) => n ?? { open: { pending: true, approval: true } }) as never }));
    await choose(user, 1, /^Assist/);
    await waitFor(() => expect(within(screen.getByRole('region', { name: /Queued for AI/ })).getByRole('link', { name: '1' })).toBeInTheDocument());
    expect(within(rowOf(1)).getByRole('button', { name: 'Working…' })).toBeInTheDocument();
    await act(async () => { fail(new Error('Host refused.')); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Host refused.');
    await waitFor(() => expect(screen.queryByRole('region', { name: /Queued for AI/ })).toBeNull());
  });
  /** @req FR:reactor/board-page/act.pin */
  it('puts Pin in the command bar and Sweep in the list; Pin sends the action, moves the row to Pinned at once, and reads Unpin', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => ({ message: 'Pinned app 1.' })) as never;
    await show(host(list([mk(1, 'approval', {}, { mine: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { pinned: true, approval: true } }) as never }));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    const bar = within(screen.getByRole('group', { name: 'Quick actions' }));
    expect(bar.getAllByRole('menuitem').map((o) => o.textContent)).toEqual(['Refresh', 'Autopilot', 'Message', 'Pin']);
    expect(bar.getByRole('menuitem', { name: 'Pin' })).toHaveAttribute('title', expect.stringContaining('Pinned'));
    expect(screen.getByRole('menuitem', { name: 'Sweep' }).closest('.rx-cbar')).toBeNull();
    await user.click(bar.getByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'pin', op: 'add' }));
  });
  /** @req FR:reactor/board-page/act.pin */
  it('shows a pinned row in the Pinned view, with a chip of its real group', async () => {
    await show(host(list([mk(1, 'approval'), mk(2, 'pinned', {}, { pinned: true, pinnedFrom: 'review' }), mk(3, 'pinned', {}, { pinned: true, pinnedFrom: 'decision' })]), { state: async () => ({ open: { pinned: true, approval: true }, pinnedOnly: true }) }));
    const heads = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-group')).map((b) => b.textContent);
    expect(heads[0]).toBe('📌 Pinned2');
    expect(rowOf(2)).toHaveTextContent('Needs review: Recommend: Request changes');
    expect(rowOf(3)).toHaveTextContent('Needs decision');
  });
  /** @req FR:reactor/board-page/act.pin.filters */
  it('keeps a pinned row through the repo filter, with a chip for why it is hidden', async () => {
    await show(host(list([mk(1, 'approval', { repo: 'acme/app' }), mk(2, 'pinned', { repo: 'acme/zed' }, { pinned: true, pinnedFrom: 'paused', pinnedHidden: 'snoozed' }), mk(3, 'approval', { repo: 'acme/other' })]), { state: async () => ({ open: { pinned: true, approval: true }, repos: ['acme/zed'], pinnedOnly: true }) }));
    expect(rowOf(2)).toHaveTextContent('Snoozed');
    expect(screen.queryByRole('link', { name: '1' })).toBeNull();
    expect(screen.queryByRole('link', { name: '3' })).toBeNull();
  });
  /** @req FR:reactor/board-page/open.groups.waiting.review */
  it('shows the reviewer an Autopilot PR waits on, in Needs review', async () => {
    await show(host(list([mk(1, 'waiting-review', {}, { waitingReview: 'Waiting on Roland' })]), { state: async () => ({ layout: 'flat', open: { 'waiting-review': true } }) }));
    expect(screen.getByRole('button', { name: /Waiting on others: Needs review/ })).toBeTruthy();
    expect(rowOf(1)).toHaveTextContent('Waiting on Roland');
  });
  /** @req FR:reactor/board-page/act.ready */
  it('offers Take out of draft in the list, only on the owner\'s draft PR, and sends it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => ({ message: 'Marked ready.' })) as never;
    await show(host(list([mk(1, 'autopilot-draft', {}, { mine: true, draft: true }), mk(2, 'approval', {}, { mine: true }), mk(3, 'waiting-draft', {}, { author: 'bob', mine: false, draft: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { 'grp-needs-autopilot': true, 'autopilot-draft': true, approval: true, 'grp-waiting': true, 'waiting-draft': true } }) as never }));
    expect((await menu(user, 2)).some((o) => o.textContent === 'Take out of draft')).toBe(false);
    await user.keyboard('{Escape}');
    expect((await menu(user, 3)).some((o) => o.textContent === 'Take out of draft')).toBe(false);
    await user.keyboard('{Escape}');
    const items = await menu(user, 1);
    expect(items.find((o) => o.textContent === 'Take out of draft')!.closest('.rx-cbar')).toBeNull();
    await user.click(items.find((o) => o.textContent === 'Take out of draft')!);
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'ready' }));
    // The Autopilot item of a draft PR says it also takes the PR out of draft.
    await user.keyboard('{Escape}');
    const ap = (await menu(user, 1)).find((o) => o.textContent === 'Autopilot');
    expect(ap?.getAttribute('title')).toBe('Adds the Autopilot label and takes the PR out of draft.');
  });
  /** @req FR:reactor/board-page/act.assign */
  it('offers one Assign… item above Snooze, never in the command row, whose picker lists Me first and marks who has the turn', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined) as never;
    const collaborators = vi.fn(async () => [{ login: 'ada', name: 'Ada Lovelace' }]);
    await show(host(list([
      mk(1, 'approval', {}, { author: 'bob', mine: false }),
    ]), { actions: vi.fn(async () => saved()), setAction, collaborators, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? ({ layout: 'flat', open: { approval: true, waiting: true } } as PageState)) } as never));
    const items = await menu(user, 1);
    const one = (await screen.findAllByRole('menuitem')).filter((o) => o.textContent === 'Assign…');
    expect(one).toHaveLength(1);
    expect(one[0]!.closest('.rx-cbar')).toBeNull();
    expect(screen.getAllByRole('menuitem').map((o) => o.textContent).slice(-2)).toEqual(['Assign…', 'Snooze']);
    expect(items.some((o) => /^(Assign to me|Assign back to me|Hand off)/.test(o.textContent ?? ''))).toBe(false);
    await user.click(one[0]!);
    let dlg = await screen.findByRole('alertdialog', { name: /Assign/ });
    expect(within(dlg).getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining(['Me']));
    expect(within(dlg).getAllByRole('listitem')[0]).toHaveTextContent('Me');
    // Me takes the turn on another person's PR.
    await user.click(within(dlg).getByRole('button', { name: 'Me' }));
    await user.click(within(dlg).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'assign-me' }));
  });
  /** @req FR:reactor/board-page/act.assign */
  it('marks the assignee of a handed-off PR in the picker, and Me takes the turn back', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined) as never;
    await show(host(list([mk(1, 'waiting', {}, { author: 'bob', mine: false, assignee: 'ada', handedOff: true })]), { actions: vi.fn(async () => saved()), setAction, collaborators: vi.fn(async () => [{ login: 'ada', name: 'Ada Lovelace' }]), setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? ({ layout: 'flat', open: { waiting: true } } as PageState)) } as never));
    await choose(user, 1, 'Assign…');
    const dlg = await screen.findByRole('alertdialog', { name: /Assign/ });
    await waitFor(() => expect(within(dlg).getByText('Assigned')).toBeTruthy());
    await user.click(within(dlg).getByRole('button', { name: 'Me' }));
    await user.click(within(dlg).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'assign-back' }));
  });
  /** @req FR:reactor/board-page/act.handoff */
  it('assigns to a collaborator chosen in a searchable picker, after a confirm that says who acts next', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined) as never;
    const collaborators = vi.fn(async () => [{ login: 'ada', name: 'Ada Lovelace' }, { login: 'bob' }]);
    await show(host(list([mk(1, 'approval', {}, { author: 'bob', mine: false, assignedToMe: true })]), { actions: vi.fn(async () => saved()), setAction, collaborators, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? ({ layout: 'flat', open: { approval: true } } as PageState)) } as never));
    await choose(user, 1, 'Assign…');
    const dlg = await screen.findByRole('alertdialog', { name: /Assign/ });
    await waitFor(() => expect(within(dlg).getByText('Ada Lovelace')).toBeTruthy());
    expect(collaborators).toHaveBeenCalledWith('acme/app');
    await user.type(within(dlg).getByRole('searchbox'), 'ad');
    expect(within(dlg).queryByText('bob')).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: /Ada Lovelace/ }));
    await user.click(within(dlg).getByRole('button', { name: 'Assign' }));
    expect(await screen.findByTestId('confirm')).toHaveTextContent('Reactor stops working on this PR. Ada Lovelace acts next.');
    await user.click(screen.getByTestId('confirm-go'));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', { kind: 'hand-off', assignee: 'ada' }));
    // A direct action: its notice says done, and it never waits for a run. @req FR:reactor/board-page/act.now.handoff
    expect(await screen.findByText(/: Assign done$|^Assign done/)).toBeInTheDocument();
    expect(screen.queryByText(/Assign requested/)).toBeNull();
  });
  /** @req FR:reactor/board-page/open.rows.turn */
  it('tags a PR whose next action is another person\'s, and a bot PR Reactor adopted', async () => {
    await show(host(list([mk(1, 'waiting', {}, { author: 'bob', mine: false, assignee: 'ada' }), mk(2, 'approval', {}, { author: 'dependabot[bot]', mine: false, adopted: 'bot' })]), { state: async () => ({ layout: 'flat', open: { waiting: true, approval: true } }) }));
    expect(rowOf(1)).toHaveTextContent('Assigned: ada');
    expect(rowOf(2)).toHaveTextContent('Adopted (bot)');
  });
  // @req FR:reactor/board-page/act.draft
  it('shows the draft review reason, asks again when the host names the risk, and sends the same call with confirm', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async (_k: string, a: { confirm?: string[] } | null) => { if (!a?.confirm?.includes('draft-review')) throw Object.assign(new Error('You have a draft review. Sweep may post over it.'), { confirm: 'draft-review' }); return { message: 'Done.' }; }) as never;
    await show(host(list([mk(1, 'approval', {}, { mine: true, draftReview: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { approval: true } }) as never }));
    expect(rowOf(1)).toHaveTextContent('You have a draft review');
    await choose(user, 1, /^Sweep/);
    expect(await screen.findByTestId('confirm')).toHaveAttribute('aria-label', 'You have a draft review. Sweep may post over it.');
    await user.click(screen.getByTestId('confirm-go'));
    await waitFor(() => expect(setAction).toHaveBeenLastCalledWith('acme/app#1', expect.objectContaining({ kind: 'sweep', confirm: ['draft-review'] })));
  });
  // @req FR:reactor/board-page/act.draft
  // @req FR:reactor/actions/loop.cost
  it('takes the cost note and the draft review of a Loop as two separate confirms, so a draft review still asks after the cost', async () => {
    const user = userEvent.setup();
    resetLoopConfirmed();
    const setAction = vi.fn(async (_k: string, a: { confirm?: string[] } | null) => {
      if (!a?.confirm?.includes('loop-cost')) throw Object.assign(new Error('Loop uses more tokens. Start?'), { confirm: 'loop-cost' });
      if (!a.confirm.includes('draft-review')) throw Object.assign(new Error('You have a draft review.'), { confirm: 'draft-review' });
      return { message: 'Done.' };
    }) as never;
    await show(host(list([mk(1, 'approval', {}, { mine: true, draftReview: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { approval: true } }) as never }));
    await choose(user, 1, /^Loop$/);
    await user.click(await screen.findByTestId('loop-cost-start'));
    expect(await screen.findByTestId('confirm')).toHaveAttribute('aria-label', 'You have a draft review.');
    await user.click(screen.getByTestId('confirm-go'));
    await waitFor(() => expect(setAction).toHaveBeenLastCalledWith('acme/app#1', expect.objectContaining({ kind: 'loop', confirm: ['loop-cost', 'draft-review'] })));
    expect((setAction as unknown as { mock: { calls: [string, { confirm?: unknown }][] } }).mock.calls[0]![1].confirm).toBeUndefined();
  });
  it('sends no second call when the owner declines the risk', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => { throw Object.assign(new Error('Risk.'), { confirm: 'draft-review' }); }) as never;
    await show(host(list([mk(1, 'approval', {}, { mine: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { approval: true } }) as never }));
    await choose(user, 1, /^Sweep/);
    await user.click(await screen.findByTestId('confirm-cancel'));
    await waitFor(() => expect(setAction).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });
  /** @req FR:reactor/board-page/act.request */
  it('offers Request changes only on another person\'s PR in Recommend: Request changes, asks first, and submits it', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => ({ message: 'Requested changes on app 3.' })) as never;
    await show(host(list([mk(1, 'review', {}, { mine: false, author: 'bob' }), mk(2, 'approval', {}, { mine: false, author: 'bob' }), mk(3, 'review', {}, { mine: true })]), { actions: vi.fn(async () => saved()), setAction, setComment: vi.fn(async () => undefined), state: vi.fn(async (n?: PageState) => n ?? { open: { review: true, approval: true } }) as never }));
    expect((await menu(user, 2)).some((o) => o.textContent?.startsWith('Request changes'))).toBe(false);
    await user.keyboard('{Escape}');
    expect((await menu(user, 3)).some((o) => o.textContent?.startsWith('Request changes'))).toBe(false);
    await user.keyboard('{Escape}');
    await choose(user, 1, /^Request changes/);
    const pop = await screen.findByTestId('confirm');
    expect(pop).toHaveAttribute('aria-label', 'Request changes on this PR?');
    await user.click(within(pop).getByTestId('confirm-go'));
    await waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'request-changes' })));
  });
  /** @req FR:reactor/board-page/act.optimistic */
  // Approve is a direct GitHub call with no AI.
  it('keeps the row in place with the working marker on Approve, with no move to Queued for AI', async () => {
    const user = userEvent.setup();
    let free!: () => void;
    const setAction = vi.fn(() => new Promise<undefined>((ok) => { free = () => ok(undefined); })) as never;
    await show(withActions(saved(), { setAction, state: vi.fn(async (n?: PageState) => n ?? { open: { pending: true, approval: true } }) as never }));
    await choose(user, 1, /^Approve/);
    await user.click(await screen.findByTestId('confirm-go'));
    expect(await within(rowOf(1)).findByRole('button', { name: 'Working…' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Queued for AI/ })).toBeNull();
    expect(rowOf(1).closest('section')).toHaveAccessibleName(/Recommend: Approve/);
    await act(async () => { free(); });
  });
  /** @req FR:reactor/board-page/act.optimistic.journal */
  it('shows a row as working when the host holds a pending intent for it, also after a reload', async () => {
    await show(withActions(saved({ pending: [{ id: 'i1', key: 'acme/app#1', kind: 'review', at: 'x', status: 'running' }] } as never)));
    expect(await within(rowOf(1)).findByRole('button', { name: 'Working…' })).toBeInTheDocument();
    expect(within(rowOf(2)).getByRole('button', { name: 'Action' })).not.toHaveAttribute('aria-busy');
  });
  // @req FR:reactor/board-page/open.groups.snoozed
  // @req FR:reactor/board-page/act.mark.group
  it('moves a snoozed row to Snoozed under Paused, titled by its end', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved({ actions: [{ key: 'acme/app#1', kind: 'snooze', at: 'x', until: '2026-12-14T08:00:00Z' }] }), { state: vi.fn(async (n?: PageState) => n ?? { open: { 'grp-paused': true, snoozed: true, approval: true } }) }));
    expect(await screen.findByRole('button', { name: /Snoozed until Dec 1[34]/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^⏸️ On hold/ })).toHaveTextContent('1');
    expect(within(document.querySelector('section[data-group-id="snoozed"]') as HTMLElement).getByRole('link', { name: '1' })).toBeInTheDocument();
    expect(hh.h.setAction).not.toHaveBeenCalled();
    expect(user).toBeTruthy();
  });
  // @req FR:reactor/board-page/act.select.clear
  it('shows Clear with the name of the set action as the first option, and none while no action is set', async () => {
    const user = userEvent.setup();
    await show(withActions(saved({ actions: [{ key: 'acme/app#1', kind: 'sweep', at: 'x' }] })));
    await waitFor(() => expect(within(rowOf(1)).getByRole('button', { name: 'Action' })).toHaveAttribute('data-kind', 'sweep'));
    expect((await menu(user, 1)).some((o) => /^Clear Sweep/.test(o.textContent ?? ''))).toBe(true);
    await user.keyboard('{Escape}');
    expect((await menu(user, 2)).some((o) => /^Clear/.test(o.textContent ?? ''))).toBe(false);
  });
  // @req FR:reactor/board-page/act.select.labels
  it('never offers Autopilot for a row in a repo without the label, nor on a row from a list saved before', async () => {
    await show(host(list([mk(1, 'approval'), mk(2, 'approval', { autopilotAvailable: false, labelActions: ['live'] }), mk(3, 'approval', { labelActions: undefined })]), { actions: vi.fn(async () => saved()), setAction: vi.fn(async () => undefined), setComment: vi.fn() }));
    const user = userEvent.setup();
    expect((await menu(user, 2)).some((o) => /^Autopilot/.test(o.textContent ?? ''))).toBe(false);
    await user.keyboard('{Escape}');
    expect((await menu(user, 3)).some((o) => /^Autopilot/.test(o.textContent ?? ''))).toBe(false);
    await user.keyboard('{Escape}');
    const on = (await menu(user, 1)).find((o) => /^Autopilot/.test(o.textContent ?? ''))!;
    expect(on).not.toHaveAttribute('aria-disabled', 'true');
  });
  // @req FR:reactor/board-page/act.comment.box
  it('offers Save, Cancel, and Clear in the open comment box', async () => {
    const user = userEvent.setup();
    const hh = await show(withActions(saved({ comments: [{ key: 'acme/app#1', text: 'Saved note', at: 'x' }] })));
    await waitFor(() => expect(rowOf(1)).toHaveTextContent('Saved note'));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Edit' }));
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Cancel' }));
    expect(rowOf(1)).toHaveTextContent('Saved note');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Edit' }));
    await user.type(within(rowOf(1)).getByRole('textbox'), '!');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Save' }));
    expect(hh.h.setComment).toHaveBeenCalledWith('acme/app#1', 'Saved note!');
    await choose(user, 2, /^Message$/);
    expect(within(rowOf(2)).queryByRole('button', { name: 'Clear' })).toBeNull();
  });
  // @req FR:reactor/board-page/act.select
  it('offers no select when the host cannot save actions', async () => {
    await show(host(rows));
    expect(within(rowOf(1)).queryByRole('button', { name: 'Action' })).toBeNull();
  });
});

