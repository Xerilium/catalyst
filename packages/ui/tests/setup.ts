import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

/** A full parallel run slows each jsdom worker, and Fluent dialogs mount slowly, so each `find` and `waitFor` waits up to 5 s. */
configure({ asyncUtilTimeout: 5000 });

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

afterEach(() => { cleanup(); media.dark = false; });

/** jsdom has no canvas context; the About ribbons ask for one, and show nothing without it. */
HTMLCanvasElement.prototype.getContext = (() => null) as never;
