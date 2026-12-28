import { readFileSync } from 'node:fs';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FOCUS_KEYS, focusKeyId, focusSheet } from '../src/focus/keys';
import { S } from '../src/strings';
import { mk, rig, show } from './rig';

const step = (n: number) => mk(n, 'approval', {}, { action: 'approve', minutes: 1 });
const go = async () => {
  const user = userEvent.setup();
  await show(rig([step(1), step(2), step(3)], { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never));
  await user.click(screen.getByTestId('focus-start'));
  await screen.findByTestId('focus-card');
  return user;
};
const at = () => screen.getByTestId('focus-progress').textContent;

const press = (key: string, mods: Partial<{ meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }> = {}) => ({ key, meta: false, ctrl: false, alt: false, shift: false, ...mods });

/** @req FR:reactor/focus/view.keys */
describe('the keys of Focus', () => {
  it('holds each key once in one registry, and lists only keys that exist', () => {
    const all = FOCUS_KEYS.map((k) => k.key);
    expect(new Set(all).size).toBe(all.length);
    for (const [, word] of focusSheet('darwin')) expect(S[word]).toBeTruthy();
  });
  // @req FR:reactor/focus/keys.mod
  it('reads nothing from any key without Cmd or Ctrl', () => {
    for (const k of ['Enter', 'ArrowRight', 'ArrowLeft', 'z', '/', 'j', 'k', 's', 'l', 'u', '1', '2', '?', ' ', 'Backspace']) expect(focusKeyId(press(k))).toBeUndefined();
    for (const k of FOCUS_KEYS) { expect(focusKeyId(press(k.key, { meta: true }))).toBe(k.id); expect(focusKeyId(press(k.key, { ctrl: true }))).toBe(k.id); }
    expect(focusKeyId(press('ArrowLeft', { meta: true, alt: true }))).toBeUndefined();
    expect(focusKeyId(press('z', { meta: true, shift: true }))).toBeUndefined();
  });
  it('writes the modifier of the platform in the sheet', () => {
    expect(focusSheet('darwin')[0]![0]).toBe('Cmd+Enter');
    expect(focusSheet('linux')[0]![0]).toBe('Ctrl+Enter');
  });
  it('reads every key from the registry: the handler holds no key of its own', () => {
    const src = readFileSync('src/focus/FocusView.tsx', 'utf8');
    expect(src).not.toMatch(/\bk === '[a-z?]'/);
    expect(src).toMatch(/focusKeyId\(\{ key: e\.key/);
  });
  // @req FR:reactor/focus/keys.mod
  it('does nothing on any single key: no move, no skip, no send, no choice', async () => {
    const user = await go();
    for (const k of ['j', 'k', 's', 'l', 'u', '1', '2', '?', 'o', 'f', '{ArrowRight}', '{ArrowLeft}', '{Enter}', ' ', '{Backspace}']) await user.keyboard(k);
    expect(at()).toBe('1 of 3 questions');
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
    expect(screen.queryByTestId('focus-sheet')).toBeNull();
  });
  // @req FR:reactor/focus/a11y.focus.title
  it('puts the keyboard focus on the title of a new card, so a stray Enter or Space does nothing', async () => {
    const user = await go();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('focus-title')));
    await user.keyboard('{Enter} ');
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
  });
  // @req FR:reactor/focus/keys.accept.mod
  // @req FR:reactor/focus/keys.move.mod
  // @req FR:reactor/focus/keys.undo
  it('moves on with Cmd+Right, goes back with Cmd+Left, runs the main action with Cmd+Enter, and undoes with Cmd+Z', async () => {
    const user = await go();
    await user.keyboard('{Control>}{ArrowRight}{/Control}');
    expect(at()).toBe('2 of 3 questions');
    await user.keyboard('{Control>}{ArrowLeft}{/Control}');
    expect(at()).toBe('1 of 3 questions');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(screen.getByTestId('focus-held-undo')).toBeInTheDocument();
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
  });
  // @req FR:reactor/focus/keys.sheet
  it('lists the keys of the registry in the sheet from Cmd+/', async () => {
    const user = await go();
    await user.keyboard('{Control>}/{/Control}');
    const sheet = await screen.findByTestId('focus-sheet');
    for (const [shown] of focusSheet('linux')) expect(sheet).toHaveTextContent(shown);
  });
});
