/**
 * The keys of Focus, in one registry: the handler reads it and the shortcut sheet lists from it, so the two cannot drift.
 * @req FR:reactor/focus/view.keys
 */
import type { S } from '../strings';

export type FocusKeyId = 'primary' | 'digit' | 'next' | 'prev' | 'skip' | 'snooze' | 'undo' | 'help';
export const FOCUS_KEYS: readonly { id: FocusKeyId; keys: readonly string[] }[] = [
  { id: 'primary', keys: ['Enter'] },
  { id: 'digit', keys: ['1', '2', '3', '4'] },
  { id: 'next', keys: ['j', 'ArrowRight'] },
  { id: 'prev', keys: ['k', 'ArrowLeft'] },
  { id: 'skip', keys: ['s'] },
  { id: 'snooze', keys: ['l'] },
  { id: 'undo', keys: ['u'] },
  { id: 'help', keys: ['?'] },
];
/** What a key asks of Focus, or nothing. */
export const focusKeyId = (key: string): FocusKeyId | undefined => FOCUS_KEYS.find((k) => k.keys.includes(key))?.id;
/** The rows of the sheet: the keys as shown and the words for them. Esc leaves; the handler of Esc is apart because it also closes a popover first. */
export const FOCUS_SHEET: readonly (readonly [string, keyof typeof S])[] = [['Enter', 'focusKeyEnter'], ['1-4', 'focusKeyDigits'], ['j / k', 'focusKeyMove'], ['s', 'focusSkip'], ['l', 'focusSnooze'], ['u', 'focusUndo'], ['?', 'focusKeyHelp'], ['Esc', 'focusKeyEsc']];
