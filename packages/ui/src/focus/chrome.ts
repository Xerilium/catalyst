/**
 * What Focus hands to the top bar and the command bar while it is on.
 * @req FR:reactor/focus/view.header
 * @req FR:reactor/focus/view.commands
 */
export interface FocusChrome {
  /** The position of the current card, and the count of cards. */
  n: number; m: number;
  /** Set while one milestone is in scope: the PRs cleared of the milestone. @req FR:reactor/focus/view.header.cleared */
  ship?: { n: number; m: number };
  /** The minutes left, from the current card on. */
  minutes: number;
  /** The `Show all` time filter: only the options that change the set. */
  filter: { value: string; options: { value: string; label: string }[]; pick: (v: string) => void };
  /** Set while the walkthrough holds progress. */
  startOver?: () => void;
  /** Opens the dialog with the key map. */
  keys: () => void;
  exit: () => void;
}
