import { describe, expect, it, vi } from 'vitest';
import { claimScheme, createLinkGate, linkInArgv } from '../electron/link';
import { devAppStub, devBundle } from '../electron/devname';
import { builderConfig } from '../electron/release';
import { contextMenuTemplate, paneMenuTemplate } from '../electron/panemenu';
import { jumpsToReview } from '../electron/pane';

const PR = { owner: 'acme', repo: 'app', number: 1 };

describe('a link that arrives', () => {
  const gate = () => { const send = vi.fn(); const log = vi.fn(); return { send, log, g: createLinkGate({ send, log }) }; };

  // @req FR:reactor/app/link.wait
  it('waits for the board, and the newest wins', () => {
    const { g, send } = gate();
    expect(g.receive('reactor://acme/app/9')).toBe(true);
    expect(g.receive('reactor://acme/app/1')).toBe(true);
    expect(send).not.toHaveBeenCalled();
    g.ready();
    expect(send.mock.calls).toEqual([[PR]]);
    g.ready();
    expect(send).toHaveBeenCalledTimes(1);
  });

  // @req FR:reactor/app/link.wait
  it('goes at once to a ready board, and waits again after the board loads again', () => {
    const { g, send } = gate();
    g.ready();
    g.receive('reactor://acme/app/1');
    expect(send).toHaveBeenCalledTimes(1);
    g.reset();
    g.receive('reactor://acme/app/1');
    expect(send).toHaveBeenCalledTimes(1);
    g.ready();
    expect(send).toHaveBeenCalledTimes(2);
  });

  // @req FR:reactor/app/link.parse
  it('drops a bad link and keeps its text out of the log', () => {
    const { g, send, log } = gate();
    g.ready();
    expect(g.receive('reactor://acme/app/1?token=abc')).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain('abc');
  });
});

describe('the start arguments', () => {
  // @req FR:reactor/app/link.scheme
  it('finds the link among them', () => {
    expect(linkInArgv(['C:\\Reactor.exe', '--allow-file-access-from-files', 'reactor://acme/app/1'])).toBe('reactor://acme/app/1');
    expect(linkInArgv(['electron', '.'])).toBeNull();
  });
});

describe('the scheme', () => {
  const app = (holder: string) => ({ setAsDefaultProtocolClient: vi.fn(() => true), getApplicationNameForProtocol: vi.fn(() => holder), getAppPath: () => '/src/reactor' });
  const installed = { execPath: 'C:\\Program Files\\Reactor\\Reactor.exe', defaultApp: false };

  // @req FR:reactor/app/link.scheme
  it('is taken by the installed app, whoever held it', () => {
    const a = app('Reactor dev');
    claimScheme(a, installed);
    expect(a.setAsDefaultProtocolClient).toHaveBeenCalledWith('reactor');
  });

  // @req FR:reactor/app/link.scheme.dev
  it('is left to its holder by a run from source', () => {
    for (const run of [{ execPath: 'C:\\src\\node_modules\\electron\\dist\\electron.exe', defaultApp: true }, { execPath: '/src/node_modules/.cache/reactor-dev/Reactor.app/Contents/MacOS/Reactor', defaultApp: false }]) {
      const a = app('Reactor');
      claimScheme(a, run);
      expect(a.setAsDefaultProtocolClient).not.toHaveBeenCalled();
    }
  });

  // @req FR:reactor/app/link.scheme.dev
  it('is taken by a run from source when nobody holds it, with the app folder for the stock Electron', () => {
    const stock = app('');
    claimScheme(stock, { execPath: '/src/node_modules/electron/dist/electron', defaultApp: true });
    expect(stock.setAsDefaultProtocolClient).toHaveBeenCalledWith('reactor', '/src/node_modules/electron/dist/electron', ['/src/reactor']);
    const copy = app('');
    claimScheme(copy, { execPath: '/src/node_modules/.cache/reactor-dev/Reactor.app/Contents/MacOS/Reactor', defaultApp: false });
    expect(copy.setAsDefaultProtocolClient).toHaveBeenCalledWith('reactor');
  });

  // @req FR:reactor/app/link.scheme
  it('is declared by the installer', () => {
    expect(builderConfig({}).protocols).toEqual([{ name: 'Reactor link', schemes: ['reactor'] }]);
  });

  // @req FR:reactor/app/link.scheme.dev.bundle
  it('is declared once by the dev copy, at the end of the top plist dictionary', () => {
    const plist = '<plist><dict><key>Inner</key><dict></dict><key>CFBundleName</key><string>Electron</string></dict></plist>';
    const out = devBundle(plist);
    expect(out).toContain('<key>CFBundleURLSchemes</key><array><string>reactor</string></array>');
    expect(out.endsWith('</dict></array></dict></plist>')).toBe(true);
    expect(devBundle(out).match(/CFBundleURLTypes/g)).toHaveLength(1);
  });

  // @req FR:reactor/app/link.scheme.dev.bundle
  it('starts Reactor from the dev copy with no argument, under the same name and version', () => {
    const files = devAppStub({ name: '@x/reactor', version: '1.2.3' }, '/src/a b/dist/electron/main.cjs');
    expect(JSON.parse(files['package.json']!)).toEqual({ name: '@x/reactor', version: '1.2.3', main: 'main.cjs' });
    expect(files['main.cjs']).toBe('require("/src/a b/dist/electron/main.cjs");\n');
  });
});

describe('a link to one review', () => {
  // @req FR:reactor/followups/facts.review.open
  it('moves the pane that already shows the PR', () => {
    const pr = 'https://github.com/acme/app/pull/1';
    expect(jumpsToReview(pr, `${pr}#pullrequestreview-9`)).toBe(true);
    expect(jumpsToReview(`${pr}#pullrequestreview-9`, `${pr}#pullrequestreview-9`)).toBe(false);
    expect(jumpsToReview(`${pr}/files`, pr)).toBe(false);
  });
});

describe('the pane menus', () => {
  const labels = (m: { label?: string }[]) => m.map((i) => i.label);

  // @req FR:reactor/app/link.copy
  it('offer the Reactor link after Copy GitHub link, for a PR only', () => {
    const run = vi.fn();
    for (const items of [paneMenuTemplate({ run, pr: true }), contextMenuTemplate({ canBack: false, canForward: false, run, pr: true })]) {
      const at = labels(items).indexOf('Copy GitHub link');
      expect(labels(items)[at + 1]).toBe('Copy Reactor link');
      items[at + 1]!.click!();
      expect(run).toHaveBeenLastCalledWith('copy-reactor');
    }
    expect(labels(paneMenuTemplate({ run }))).not.toContain('Copy Reactor link');
    expect(labels(contextMenuTemplate({ canBack: false, canForward: false, run }))).not.toContain('Copy Reactor link');
  });
});
