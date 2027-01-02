/**
 * The one way a link opens: a plain click inside Reactor, and Shift-, Ctrl-, or Cmd-click, or middle-click, in the default browser.
 * @req FR:reactor/board-page/link.external
 */
import type { MouseEvent } from 'react';
import type { OpenOptions } from './pane';

export type Open = (url: string, options?: OpenOptions) => void;

/** True when the click asks for the default browser. */
export const wantsBrowser = (e: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }): boolean => !!(e.metaKey || e.ctrlKey || e.shiftKey);

/** The click handlers of a link; `options` apply to a plain click only. It never swallows the click. */
export const linkOpen = (url: string, open: Open, options?: OpenOptions) => ({
  onClick: (e: MouseEvent) => { e.preventDefault(); if (wantsBrowser(e)) open(url, options?.server ? { ...options, external: true } : { external: true }); else if (options) open(url, options); else open(url); },
  onAuxClick: (e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); open(url, options?.server ? { ...options, external: true } : { external: true }); } },
});
