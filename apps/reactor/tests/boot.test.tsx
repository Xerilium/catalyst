// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boot } from '../src/renderer/boot';

// jsdom has no canvas; the ribbons draw nothing here.
HTMLCanvasElement.prototype.getContext = (() => null) as never;
vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
const host = { queue: async () => ({ v: 1, at: new Date().toISOString(), rows: [], pendingLive: [], stalled: 0, hidden: 0 }) as never, subscribe: () => () => undefined, act: async () => undefined, open: () => undefined };
const mount = () => { const el = document.createElement('div'); document.body.append(el); return el; };

// A root that boot made is not one of testing-library, so it is unmounted here. A live root renders after the test window is gone.
let mounted: (() => void)[] = [];
const start = async (el: HTMLElement) => { mounted.push(await boot(el, host)); };
afterEach(async () => { for (const off of mounted) off(); mounted = []; await new Promise((ok) => setImmediate(ok)); cleanup(); history.replaceState(null, '', '/'); document.body.innerHTML = ''; sessionStorage.clear(); document.documentElement.removeAttribute('data-gen-theme'); document.documentElement.removeAttribute('data-gen-mode'); });

// @req FR:reactor/app/host.genesis
describe('boot', () => {
  it('registers the page words, then mounts the page', async () => {
    const { getActiveI18n } = await import('@xerilium/genesis-core');
    await start(mount());
    expect(getActiveI18n()).not.toBeNull();
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Reactor');
  });
  // @req FR:reactor/app/host.genesis.theme
  it('reads ui.theme from the address query', async () => {
    history.replaceState(null, '', '/?ui.theme=genesis-dark');
    await start(mount());
    await screen.findByRole('heading', { level: 1 });
    expect(document.documentElement).toHaveAttribute('data-gen-mode', 'dark');
  });
  it('falls back to the app default theme', async () => {
    await start(mount());
    await screen.findByRole('heading', { level: 1 });
    expect(document.documentElement).toHaveAttribute('data-gen-mode', 'light');
  });
});
