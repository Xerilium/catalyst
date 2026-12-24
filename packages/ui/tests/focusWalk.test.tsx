import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { FocusSaved, PageState } from '@xerilium/catalyst-queue/schema';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { list, mk, NOW, rig, show } from './rig';

const q: QuestionSet = { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which way?', options: [{ label: 'One', recommended: true }, { label: 'Two' }] }] };
const rows = () => [
  mk(1, 'approval', { importance: 'blocker' }, { action: 'approve', minutes: 1, reason: 'Waits for your approval' }),
  mk(2, 'approval', {}, { action: 'approve', minutes: 4 }),
  mk(3, 'decision', { ask: 'Pick', tag: 'Decide', question: q }, { action: 'decide', minutes: 1 }),
  mk(4, 'pending', {}, { action: 'sweep' }),
];
const css = readFileSync(resolve(process.cwd(), 'src/page.css'), 'utf8');
const saved = (o: Partial<FocusSaved> = {}): FocusSaved => ({ on: true, mode: 'all', skipped: [], snoozed: [], done: [], pinned: [], usedMin: 0, startedAt: new Date(NOW).toISOString(), spentMs: 0, savedAt: new Date(NOW).toISOString(), ...o });
const go = async (state: PageState = {}, host: Record<string, unknown> = {}) => {
  const user = userEvent.setup();
  const setAction = vi.fn(async () => undefined);
  const r = await show(rig(rows(), { open: { approval: true, decision: true }, ...state } as never, {}, { setAction, confirm: vi.fn(async () => true), ...host } as never));
  return { user, setAction, ...r };
};
const start = async (state: PageState = {}) => { const g = await go(state); await g.user.keyboard('f'); return g; };
const card = () => screen.getByRole('article');
const prog = () => [screen.queryByTestId('focus-progress')?.textContent?.replace(/ questions?/, ''), screen.queryByTestId('focus-time')?.textContent].filter(Boolean).join(' · ');
const last = (saves: PageState[]) => saves.at(-1)?.focus;
afterEach(() => { vi.useRealTimers(); });

// @req FR:reactor/focus/enter.nav
describe('entry points', () => {
  it('shows a Focus item in the navigation that selects while Focus is on', async () => {
    const { user } = await go();
    const tile = document.querySelector<HTMLElement>('.rx-rail [data-tile][aria-label^="Focus"]')!;
    expect(tile).toHaveAttribute('aria-pressed', 'false');
    await user.click(tile);
    expect(screen.getByRole('region', { name: 'Focus' })).toBeInTheDocument();
    // @req FR:reactor/focus/enter.nav.on
    expect(document.querySelector('.rx-rail [data-tile][aria-label^="Focus"]')).toHaveAttribute('aria-pressed', 'true');
  });
  // @req FR:reactor/focus/enter.tile
  it('starts Focus on every card from the play icon of the Needs me tile', async () => {
    const { user } = await go();
    const wrap = document.querySelector('.rx-rail [data-tile][aria-label^="Needs me"]')!.closest('.rx-cw') as HTMLElement;
    await user.click(within(wrap).getByRole('button', { name: 'Focus these' }));
    expect(screen.getByRole('region', { name: 'Focus' })).toBeInTheDocument();
    expect(prog()).toMatch(/1 of 3/);
  });
  // @req FR:reactor/focus/enter.tile.hover
  // @req FR:reactor/focus/enter.tile.count
  // @req FR:reactor/focus/enter.group.hover
  // @req FR:reactor/focus/enter.group.count
  it('shows the play icons on hover and keyboard focus only, and keeps the count', () => {
    expect(css).toMatch(/\.rx-fb\s*\{[^}]*display: none/);
    expect(css).toMatch(/\.rx-cw:hover \.rx-fb, \.rx-cw:has\(:focus-visible\) \.rx-fb \{ display: grid; \}/);
    expect(css).toMatch(/\.rx-cw:hover \.rx-tc[^{]*\{ margin-inline-end: 28px; \}/);
    expect(css).toMatch(/\.rx-gfocus \{ opacity: 0; \}/);
    expect(css).toMatch(/\.rx-gt:hover \.rx-gfocus[^{]*\{ opacity: 1; \}/);
  });
  // @req FR:reactor/focus/enter.group.other
  it('shows a play icon in the header of every group that waits on the owner, and in no other', async () => {
    await go();
    for (const id of ['approval', 'decision']) expect(within(document.querySelector(`section[data-group-id="${id}"]`) as HTMLElement).getAllByRole('button', { name: 'Focus these' }).length).toBeGreaterThan(0);
    expect(within(document.querySelector('section[data-group-id="pending"]') as HTMLElement).queryByRole('button', { name: 'Focus these' })).toBeNull();
  });
  it('starts Focus on the groups of a layer from the header of the layer', async () => {
    const { user } = await go();
    const parent = document.querySelector('section[data-group-id="grp-review"]') as HTMLElement;
    await user.click(within(parent.querySelector('.rx-gt') as HTMLElement).getByRole('button', { name: 'Focus these' }));
    expect(prog()).toMatch(/1 of 2/);
  });
  // @req FR:reactor/board-page/cta.group
  it('gives Needs review no text button in its header and none in its rows', async () => {
    const r = [mk(1, 'review', {}, { action: 'signoff', minutes: 2 }), mk(2, 'review', {}, { action: 'signoff', minutes: 2 })];
    await show(rig(r, { open: { review: true } } as never));
    const sec = document.querySelector('section[data-group-id="review"]') as HTMLElement;
    expect(within(sec).queryByRole('button', { name: 'Review next' })).toBeNull();
    expect(sec.querySelectorAll('.rx-row .rx-next-cta, .rx-row [class*=primary]')).toHaveLength(0);
  });
  it('keeps the quiet Answer of a row hidden until hover, focus, or selection', () => {
    expect(css).toMatch(/li:not\(:hover\):not\(:focus-within\):not\(\[aria-selected=true\]\) \.rx-answer \{ opacity: 0; \}/);
  });
});

// @req FR:reactor/focus/enter.exit
describe('leave and resume', () => {
  it('leaves on Esc and puts the focus on the row of the last card', async () => {
    const { user } = await start();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('li.rx-row[data-key="acme/app#1"]')));
  });
  // @req FR:reactor/focus/keys.exit
  it('closes the shortcuts dialog on the first Esc and leaves on the second', async () => {
    const { user } = await start();
    await user.keyboard('?');
    expect(screen.getByRole('dialog', { name: 'Focus shortcuts' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Focus' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
  });
  // @req FR:reactor/focus/enter.resume
  it('saves the position, the skips, and the mode with the page state', async () => {
    const { user, saves } = await start();
    await user.keyboard('s');
    await waitFor(() => expect(last(saves)).toMatchObject({ on: true, mode: 'all', current: 'acme/app#3', skipped: ['acme/app#1'] }));
  });
  // @req FR:reactor/focus/enter.exit.keep
  it('keeps the position and the skips when the owner leaves and returns', async () => {
    const { user, saves } = await start();
    await user.keyboard('s');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(last(saves)).toMatchObject({ on: false, current: 'acme/app#3', skipped: ['acme/app#1'] }));
    await user.keyboard('f');
    expect(card()).toHaveTextContent('Subject 3');
    await user.keyboard('j');
    expect(card()).toHaveTextContent('Subject 2');
  });
  // @req FR:reactor/focus/enter.resume.card
  // @req FR:reactor/focus/enter.resume.open
  it('reopens Focus at the saved card after a restart, with the skips', async () => {
    await go({ focus: saved({ current: 'acme/app#2', skipped: ['acme/app#1'] }) });
    expect(await screen.findByRole('region', { name: 'Focus' })).toBeInTheDocument();
    expect(card()).toHaveTextContent('Subject 2');
    await waitFor(() => expect(prog()).toMatch(/2 of 2/));
  });
  it('shows the list after a restart when the owner had left Focus', async () => {
    await go({ focus: saved({ on: false, current: 'acme/app#2' }) });
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
  });
  // @req FR:reactor/focus/enter.resume.stale
  it('continues at the next card when the saved card no longer waits on the owner', async () => {
    await go({ focus: saved({ current: 'acme/app#4' }) });
    expect(await screen.findByRole('region', { name: 'Focus' })).toBeInTheDocument();
    expect(card()).toHaveTextContent('Subject 1');
  });
  // @req FR:reactor/focus/enter.resume.expire
  it('drops a walkthrough that sat idle for 12 hours', async () => {
    await go({ focus: saved({ current: 'acme/app#2', savedAt: new Date(NOW - 13 * 3_600_000).toISOString() }) });
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
  });
  // @req FR:reactor/focus/enter.resume.reset
  // @req FR:reactor/focus/enter.resume.clear
  it('clears the skips and the pins on Start over', async () => {
    const { user, saves } = await start();
    await user.keyboard('s');
    expect(card()).toHaveTextContent('Subject 3');
    await user.click(screen.getByRole('button', { name: 'Shortcuts' }));
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(card()).toHaveTextContent('Subject 1');
    await waitFor(() => expect(last(saves)).toMatchObject({ skipped: [], pinned: [], done: [] }));
  });
  // @req FR:reactor/focus/undo.hold.send
  it('sends a held action once when the owner leaves', async () => {
    const { user, setAction } = await start();
    await user.keyboard('{Enter}');
    await user.keyboard('{Escape}');
    await vi.waitFor(() => expect(setAction).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(setAction).toHaveBeenCalledTimes(1);
  });
  it('sends a held action when the page closes', async () => {
    const { user, setAction } = await start();
    await user.keyboard('{Enter}');
    expect(setAction).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await vi.waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'approve' })));
  });
});

// @req FR:reactor/focus/batch.choose
describe('time fit', () => {
  const pick = async (user: ReturnType<typeof userEvent.setup>, value: string) => user.selectOptions(screen.getByTestId('focus-scope'), value);
  const trows = () => [1, 2, 2, 2, 9].map((m, i) => mk(i + 1, 'approval', {}, { action: 'approve', minutes: m }));
  const startT = async () => {
    const user = userEvent.setup();
    await show(rig(trows(), { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined) } as never));
    await user.keyboard('f');
    return { user };
  };
  // @req FR:reactor/focus/view.commands.show
  it('offers only the options that change the set, in the command bar', async () => {
    await startT();
    const sel = screen.getByTestId('focus-scope');
    expect(within(screen.getByRole('toolbar')).getByTestId('focus-scope')).toBe(sel);
    expect([...sel.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Show all · 5', 'Quick wins only (≤2 min) · 4', 'I have 5 min · 3']);
  });
  // @req FR:reactor/focus/view.commands.one
  it('disables the filter when only one option remains', async () => {
    const user = userEvent.setup();
    await show(rig([mk(1, 'approval', {}, { action: 'approve', minutes: 1 })], { open: { approval: true } } as never));
    await user.keyboard('f');
    expect(screen.getByTestId('focus-scope')).toBeDisabled();
  });
  // @req FR:reactor/focus/batch.quick
  it('keeps the cards of at most 2 minutes in quick mode', async () => {
    const { user } = await startT();
    await pick(user, 'quick');
    expect(prog()).toBe('1 of 4 · ~7 min left');
  });
  // @req FR:reactor/focus/batch.box
  // @req FR:reactor/focus/batch.box.left
  it('fills a box with the cards that fit and shows the time left', async () => {
    const { user } = await startT();
    await pick(user, 'box5');
    expect(prog()).toBe('1 of 3 · ~5 min left');
    expect(screen.queryByText('Subject 5')).toBeNull();
  });
  // @req FR:reactor/focus/batch.box.used
  it('counts the effort of the done cards against the box', async () => {
    const { user } = await startT();
    await pick(user, 'box5');
    await user.keyboard('{Enter}');
    expect(card()).not.toHaveTextContent('Subject 1');
    expect(prog()).toMatch(/2 of 3/);
  });
  // @req FR:reactor/focus/batch.choose.remember
  it('starts the next walkthrough with the last choice', async () => {
    const { user } = await start();
    await pick(user, 'quick');
    await user.keyboard('{Escape}');
    await user.keyboard('f');
    expect(screen.getByTestId('focus-scope')).toHaveValue('quick');
  });
  // @req FR:reactor/focus/progress.summary
  it('ends with a summary of done, skipped, snoozed, and time', async () => {
    const { user } = await start();
    await user.keyboard('s');
    await user.keyboard('l');
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    const box = screen.getByTestId('focus-summary');
    expect(within(box).getByText('1 PR done')).toBeInTheDocument();
    expect(within(box).getByText('1 PR skipped')).toBeInTheDocument();
    expect(within(box).getByText('1 PR snoozed')).toBeInTheDocument();
    expect(within(box).getByText(/min spent/)).toBeInTheDocument();
    // @req FR:reactor/focus/progress.summary.saved
    expect(within(box).getByText(/min saved/)).toBeInTheDocument();
    // @req FR:reactor/focus/progress.summary.back
    expect(within(box).getByRole('button', { name: 'Back to the list' })).toBeInTheDocument();
  });
  // @req FR:reactor/focus/batch.box.over
  it('offers more time when the box ends and cards remain', async () => {
    const user = userEvent.setup();
    const r = [mk(1, 'approval', { importance: 'blocker' }, { action: 'approve', minutes: 1 }), mk(2, 'approval', {}, { action: 'approve', minutes: 4 }), mk(3, 'approval', {}, { action: 'approve', minutes: 4 })];
    await show(rig(r, { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined) } as never));
    await user.keyboard('f');
    await user.selectOptions(screen.getByTestId('focus-scope'), 'box5');
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    const box = document.querySelector('.rx-fo-sum') as HTMLElement;
    await user.click(within(box).getByRole('button', { name: 'Add more time' }));
    expect(card()).toHaveTextContent('Subject 3');
  });
});

// @req FR:reactor/focus/queue.live.chip
describe('new cards', () => {
  it('shows a +n new chip and leaves the card alone, then folds the new card in as next on a click', async () => {
    const { user, h } = await start();
    const next = mk(5, 'autopilot-approved', { importance: 'blocker' }, { action: 'autopilot', minutes: 1 });
    (h.queue as unknown as Mock).mockResolvedValue(list([...rows(), next]));
    await act(async () => { ((h.subscribe as unknown as Mock).mock.calls[0]![0] as () => void)(); });
    const chip = await screen.findByRole('button', { name: '+1 new' });
    expect(card()).toHaveTextContent('Subject 1');
    expect(prog()).toMatch(/1 of 3/);
    await user.click(chip);
    expect(card()).toHaveTextContent('Subject 1');
    expect(screen.queryByRole('button', { name: '+1 new' })).toBeNull();
    await user.keyboard('j');
    expect(card()).toHaveTextContent('Subject 5');
  });
});

// @req FR:reactor/focus/order.steer.later
describe('the steering controls', () => {
  it('offers no Pin first, Later, or Open in browser button', async () => {
    await start();
    for (const id of ['focus-pin', 'focus-later', 'focus-open']) expect(screen.queryByTestId(id)).toBeNull();
  });
});
