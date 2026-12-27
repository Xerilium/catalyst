import { readFileSync } from 'node:fs';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FOCUS_KEYS, FOCUS_SHEET, focusKeyId } from '../src/focus/keys';
import { S } from '../src/strings';
import { mk, rig, show } from './rig';

const step = (n: number) => mk(n, 'approval', {}, { action: 'approve', minutes: 1 });
const go = async () => {
  const user = userEvent.setup();
  await show(rig([step(1), step(2), step(3)], { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never));
  await user.keyboard('f');
  await screen.findByTestId('focus-card');
  return user;
};
const at = () => screen.getByTestId('focus-progress').textContent;

/** @req FR:reactor/focus/view.keys */
describe('the keys of Focus', () => {
  it('holds each key once in one registry, and lists only keys that exist', () => {
    const all = FOCUS_KEYS.flatMap((k) => k.keys);
    expect(new Set(all).size).toBe(all.length);
    expect(focusKeyId('j')).toBe('next');
    expect(focusKeyId('ArrowLeft')).toBe('prev');
    expect(focusKeyId('x')).toBeUndefined();
    for (const [, word] of FOCUS_SHEET) expect(S[word]).toBeTruthy();
  });
  it('reads every key from the registry: the handler holds no key of its own', () => {
    const src = readFileSync('src/focus/FocusView.tsx', 'utf8');
    expect(src).not.toMatch(/\bk === '[a-z?]'/);
    expect(src).toMatch(/focusKeyId\(e\.key\)/);
  });
  it('moves next and back with j and k and the arrows, skips with s, and runs the main action with Enter, each from the keyboard alone', async () => {
    const user = await go();
    expect(at()).toBe('1 of 3 questions');
    await user.keyboard('j');
    expect(at()).toBe('2 of 3 questions');
    await user.keyboard('{ArrowRight}');
    expect(at()).toBe('3 of 3 questions');
    await user.keyboard('k');
    expect(at()).toBe('2 of 3 questions');
    await user.keyboard('{ArrowLeft}');
    expect(at()).toBe('1 of 3 questions');
    await user.keyboard('s');
    await waitFor(() => expect(at()).toBe('2 of 3 questions'));
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('focus-held-undo')).toBeInTheDocument();
    await user.keyboard('u');
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
  });
  it('lists the keys of the registry in the sheet from ?', async () => {
    const user = await go();
    await user.keyboard('?');
    const sheet = await screen.findByTestId('focus-sheet');
    for (const [shown] of FOCUS_SHEET) expect(sheet).toHaveTextContent(shown);
  });
});
