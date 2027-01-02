// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boot } from '../src/renderer/boot';
import { httpHost } from '../src/renderer/host';

vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
const mount = () => { const el = document.createElement('div'); document.body.append(el); return el; };
const ok = (body: unknown) => vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));
// A root that boot made is not one of testing-library, so it is unmounted here. A live root renders after the test window is gone.
let off: (() => void) | undefined;
afterEach(async () => { off?.(); off = undefined; await new Promise((ok) => setImmediate(ok)); cleanup(); vi.unstubAllGlobals(); vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })); history.replaceState(null, '', '/'); document.body.innerHTML = ''; });

describe('policy calls', () => {
  /** @req FR:reactor/board-page/settings.input */
  it('reads the repo rules from GET /api/policy and saves the keys with PUT', async () => {
    const view = { file: '/p/reactor.json', values: { 'queue.owners': 'acme' }, repos: [] };
    const f = ok(view);
    vi.stubGlobal('fetch', f);
    const h = httpHost();
    expect(await h.policy!()).toEqual(view);
    expect(f).toHaveBeenLastCalledWith('/api/policy', undefined);
    await h.policy!({ 'queue.focus': 'acme/app' });
    expect(f).toHaveBeenLastCalledWith('/api/policy', { method: 'PUT', body: JSON.stringify({ 'queue.focus': 'acme/app' }) });
  });
  /** @req FR:reactor/board-page/settings.input */
  it('throws the host message when a save fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ message: 'Cannot save x.' }) })));
    await expect(httpHost().policy!({ x: 'y' })).rejects.toThrow('Cannot save x.');
  });
  /** @req FR:reactor/board-page/settings.input */
  it('searches repos on /api/policy/search with the text encoded, and gives an empty list on failure', async () => {
    const f = ok(['acme/app', 3]);
    vi.stubGlobal('fetch', f);
    expect(await httpHost().searchRepos!('a b&c')).toEqual(['acme/app']);
    expect(f).toHaveBeenLastCalledWith('/api/policy/search?q=a%20b%26c');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect(await httpHost().searchRepos!('x')).toEqual([]);
  });
});

describe('shell bridge', () => {
  /** @req FR:reactor/app/native.keys */
  it('gives the platform of the shell, and a guess from the browser without one', () => {
    vi.stubGlobal('reactor', { platform: 'win32' });
    expect(httpHost().platform).toBe('win32');
    vi.stubGlobal('reactor', undefined);
    expect(['darwin', 'win32', 'linux']).toContain(httpHost().platform);
  });
  /** @req FR:reactor/board-page/keys.settings */
  it('passes menu commands from the bridge, and tolerates a browser with none', () => {
    const off = vi.fn();
    const onCommand = vi.fn(() => off);
    vi.stubGlobal('reactor', { onCommand });
    const fn = vi.fn();
    expect(httpHost().onCommand!(fn)).toBe(off);
    expect(onCommand).toHaveBeenCalledWith(fn);
    vi.stubGlobal('reactor', undefined);
    expect(() => httpHost().onCommand!(fn)()).not.toThrow();
  });
  /** @req FR:reactor/app/native.titlebar.lights */
  it('passes the full screen state of the window from the bridge, and offers none in a browser', async () => {
    vi.stubGlobal('reactor', undefined);
    expect(httpHost().fullscreen).toBeUndefined();
    expect(httpHost().onFullscreen).toBeUndefined();
    const off = vi.fn();
    const onFullscreen = vi.fn(() => off);
    vi.stubGlobal('reactor', { fullscreen: vi.fn(async () => true), onFullscreen });
    await expect(httpHost().fullscreen!()).resolves.toBe(true);
    const fn = vi.fn();
    expect(httpHost().onFullscreen!(fn)).toBe(off);
    expect(onFullscreen).toHaveBeenCalledWith(fn);
  });
  /** @req FR:reactor/app/native.about */
  it('offers About only when the bridge has it', () => {
    vi.stubGlobal('reactor', {});
    expect(httpHost().about).toBeUndefined();
    const about = vi.fn();
    vi.stubGlobal('reactor', { about });
    httpHost().about!();
    expect(about).toHaveBeenCalledOnce();
  });
});

describe('version', () => {
  /** @req FR:reactor/app/host.version */
  it('gives the Catalyst version of the repo root, in a browser and in the shell', () => {
    const root = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../package.json'), 'utf8')) as { version: string };
    vi.stubGlobal('reactor', undefined);
    expect(httpHost().version).toBe(root.version);
    vi.stubGlobal('reactor', { version: '9.9.9' });
    expect(httpHost().version).toBe(root.version);
  });
});

describe('routes', () => {
  const host = { queue: async () => ({ v: 1, at: new Date().toISOString(), rows: [], pendingLive: [], stalled: 0, hidden: 0 }) as never, subscribe: () => () => undefined, act: async () => undefined, open: () => undefined, policy: async () => ({ file: '/p/reactor.json', values: {}, repos: [] }) };
  /** @req FR:reactor/board-page/settings.@view */
  it('mounts one page, which shows Settings in its own window on #/settings, with no separate Settings route', async () => {
    history.replaceState(null, '', '/#/settings');
    off = await boot(mount(), host);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Settings');
    expect(await screen.findByRole('heading', { level: 2, name: 'Settings' })).toBeInTheDocument();
    history.replaceState(null, '', '/');
    expect(httpHost()).not.toHaveProperty('openSettings');
  });
});

describe('font', () => {
  /** @req FR:reactor/app/native.font */
  it('sets every family to the system font through Genesis values, with no bundled font', () => {
    const css = readFileSync(`${__dirname}/../src/renderer/shell.css`, 'utf8');
    expect(css).toMatch(/--gen-type-family: system-ui/);
    expect(css).toMatch(/--gen-type-title1-family: var\(--gen-type-family\)/);
    expect(css).not.toMatch(/Inter|Grotesk|@font-face/);
    expect(readFileSync(`${__dirname}/../src/renderer/main.tsx`, 'utf8')).not.toMatch(/font/i);
  });
});
