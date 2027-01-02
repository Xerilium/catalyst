/**
 * The keys of Focus, in one registry: the handler reads it and the shortcut sheet lists from it, so the two cannot drift.
 * Every key needs `Cmd` (`Ctrl` off macOS): a key pressed by accident never acts, moves, or opens anything.
 * @req FR:reactor/focus/view.keys
 * @req FR:reactor/focus/keys.mod
 */
import { shortcut, type Platform } from '../platform';
import type { S } from '../strings';

export type FocusKeyId = 'primary' | 'next' | 'back' | 'undo' | 'help';
export const FOCUS_KEYS: readonly { id: FocusKeyId; key: string; shown: string; word: keyof typeof S }[] = [
  { id: 'primary', key: 'Enter', shown: 'Enter', word: 'focusKeyEnter' },
  { id: 'next', key: 'ArrowRight', shown: 'Right', word: 'focusKeyNext' },
  { id: 'back', key: 'ArrowLeft', shown: 'Left', word: 'focusKeyBack' },
  { id: 'undo', key: 'z', shown: 'Z', word: 'focusUndo' },
  { id: 'help', key: '/', shown: '/', word: 'focusKeyHelp' },
];
/** What a key press asks of Focus, or nothing. A key with no modifier asks nothing. */
export const focusKeyId = (e: { key: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }): FocusKeyId | undefined =>
  (!(e.meta || e.ctrl) || e.alt || (e.shift && e.key !== '/') ? undefined : FOCUS_KEYS.find((k) => k.key === e.key)?.id);
/** The rows of the sheet. Esc leaves; the handler of Esc is apart because it also closes a popover first. */
export const focusSheet = (platform: Platform): readonly (readonly [string, keyof typeof S])[] => [...FOCUS_KEYS.map((k) => [shortcut(platform, k.shown), k.word] as const), ['Esc', 'focusKeyEsc']];
