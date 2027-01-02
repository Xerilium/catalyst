import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

/** A simulated click needs no real pause between its events, so every user session runs with no delay. */
vi.mock('@testing-library/user-event', async (orig) => {
  const m = await orig<typeof import('@testing-library/user-event')>();
  const patched = { ...m.default, setup: (o?: Parameters<typeof m.default.setup>[0]) => m.default.setup({ delay: null, ...o }) };
  return { ...m, default: patched, userEvent: patched };
});

/** A full parallel run slows each jsdom worker, and Fluent dialogs mount slowly, so each `find` and `waitFor` waits up to 5 s. */
configure({ asyncUtilTimeout: 10000 });

/** jsdom has no `matchMedia`; the Genesis theme hooks read it. A test sets `dark` to flip the OS mode. */
export const media = { dark: false };
vi.stubGlobal('matchMedia', (query: string) => ({
  matches: query.includes('prefers-color-scheme: dark') ? media.dark : false,
  media: query, onchange: null,
  addEventListener: () => undefined, removeEventListener: () => undefined,
  addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
}));

/** jsdom has no `ResizeObserver`; Fluent's message bar reads it. */
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

afterEach(() => { cleanup(); vi.useRealTimers(); media.dark = false; try { localStorage.removeItem('rx-chat-draft:c1'); Object.keys(localStorage).filter((k) => k.startsWith('rx-chat-draft:')).forEach((k) => localStorage.removeItem(k)); } catch { /* no storage */ } });

/**
 * jsdom has no layout: the body has a 0 x 0 box and each `offsetParent` is null.
 * Tabster (in Fluent) then finds no visible control in a dialog, so the dialog focuses its own surface and its modalizer never becomes active.
 * 250 ms later, Tabster sets `aria-hidden` on the dialog, and a role query fails when it runs late.
 * Give the body the box of a window, and give each connected element its parent as `offsetParent`, as a browser does.
 */
Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get(this: HTMLElement) { return this.isConnected && this !== document.body ? this.parentElement : null; } });
const boxOf = HTMLElement.prototype.getBoundingClientRect;
HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
  return this === document.body ? ({ x: 0, y: 0, top: 0, left: 0, right: 1440, bottom: 900, width: 1440, height: 900, toJSON: () => ({}) } as DOMRect) : boxOf.call(this);
};

/** jsdom has no canvas context; the About ribbons ask for one, and show nothing without it. */
HTMLCanvasElement.prototype.getContext = (() => null) as never;
