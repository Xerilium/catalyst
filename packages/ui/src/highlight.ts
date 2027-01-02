/**
 * The tile a callout action points at: lit for 2 seconds. A view that is not open yet takes the request when it opens.
 * @req FR:reactor/board-page/look.callout.cta.target
 */
export const HIGHLIGHT_MS = 2000;
let pending: string | undefined;

/** Asks the open view, or the next one to open, to light the tile with this id. */
export function requestHighlight(id: string): void {
  pending = id;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('rx-hl', { detail: id }));
}

/** The id waiting to be lit, once. */
export function takeHighlight(): string | undefined {
  const id = pending;
  pending = undefined;
  return id;
}
