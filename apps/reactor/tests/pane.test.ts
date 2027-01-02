import { describe, expect, it } from 'vitest';
import { allowedAgent, allowedExternal, trustedSender } from '../electron/policy';
import { readRequestAllowed, readViews, requestAllowed, paneFactor, PANE_PARTITION, missingNotice, noticeFor, scaleBounds, signinUrl, paneNavAllowed, paneRequestAllowed, paneWebPrefs, paneWindowOpen, parsePaneCommand, forwardedKey, sameAddress, sanitizeBounds, validHost } from '../electron/pane';

describe('pane policy', () => {
  /**
   * @req FR:reactor/app/pane.session
   * @req FR:reactor/app/pane.session.keep
   * @req FR:reactor/app/pane.secure.isolation
   */
  it('runs in its own persistent partition with no preload and the lock on', () => {
    expect(PANE_PARTITION).toBe('persist:github');
    expect(paneWebPrefs).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'persist:github' });
    expect(paneWebPrefs).not.toHaveProperty('preload');
  });
  // @req FR:reactor/app/pane.secure.allow
  it('allows navigation only to https github.com', () => {
    expect(paneNavAllowed('https://github.com/acme/app/pull/1')).toBe(true);
    expect(paneNavAllowed('https://login.microsoftonline.com/x')).toBe(false);
    expect(paneNavAllowed('http://github.com/')).toBe(false);
    expect(paneNavAllowed('https://github.com.evil.example/')).toBe(false);
    expect(paneNavAllowed('https://user@github.com/')).toBe(false);
    expect(paneNavAllowed(undefined)).toBe(false);
  });
  // @req FR:reactor/app/pane.secure.sub
  it('loads subresources from asset hosts but never navigates to them', () => {
    for (const u of ['https://avatars.githubusercontent.com/u/1', 'https://github.githubassets.com/a.js', 'https://camo.githubusercontent.com/x']) {
      expect(paneRequestAllowed(u, 'image')).toBe(true);
      expect(paneRequestAllowed(u, 'mainFrame')).toBe(false);
      expect(paneRequestAllowed(u, 'subFrame')).toBe(false);
    }
    expect(paneRequestAllowed('https://github.com/a', 'mainFrame')).toBe(true);
    expect(paneRequestAllowed('http://github.com/a.png', 'image')).toBe(false);
    expect(paneRequestAllowed('data:image/png;base64,AA', 'image')).toBe(true);
    expect(paneRequestAllowed('blob:https://github.com/1', 'script')).toBe(true);
  });
  // @req FR:reactor/app/pane.secure.popup
  // @req FR:reactor/app/host.navigate.popup
  it('loads a github window request in the pane and denies every other', () => {
    expect(paneWindowOpen('https://github.com/acme/app/pull/2')).toBe('pane');
    expect(paneWindowOpen('https://evil.example/')).toBe('deny');
    expect(paneWindowOpen('javascript:alert(1)')).toBe('deny');
  });
  // @req FR:reactor/app/host.bridge.agent
  it('opens a claude address in its handler app and no other scheme', () => {
    expect(allowedAgent('claude://session/1')).toBe(true);
    expect(allowedAgent('https://claude.ai/s/1')).toBe(false);
    expect(allowedAgent('file:///etc/passwd')).toBe(false);
    expect(allowedAgent(3)).toBe(false);
  });
  // @req FR:reactor/app/host.bridge.external
  it('still limits the default browser to github.com', () => {
    expect(allowedExternal('https://github.com/a/b/pull/1')).toBe(true);
    expect(allowedExternal('https://claude.ai/s/1')).toBe(false);
  });
  // @req FR:reactor/app/host.bridge.pane
  it('accepts exactly the pane commands', () => {
    for (const t of ['back', 'forward', 'reload', 'stop', 'close', 'clear', 'focus']) expect(parsePaneCommand({ type: t })).toEqual({ type: t });
    // A command the page sends but the shell refuses is silently lost: the menu-behind-the-browser bug.
    expect(parsePaneCommand({ type: 'cover', on: true, reason: 'open:menu' })).toEqual({ type: 'cover', on: true, reason: 'open:menu' });
    expect(parsePaneCommand({ type: 'cover', on: false })).toEqual({ type: 'cover', on: false });
    expect(parsePaneCommand({ type: 'cover', on: 'yes' })).toBeNull();
    expect(parsePaneCommand({ type: 'zoom', value: 'in' })).toEqual({ type: 'zoom', value: 'in' });
    expect(parsePaneCommand({ type: 'zoom', value: 'huge' })).toBeNull();
    expect(parsePaneCommand({ type: 'find', text: 'x', forward: false })).toEqual({ type: 'find', text: 'x', forward: false });
    expect(parsePaneCommand({ type: 'find', text: 3 })).toBeNull();
    expect(parsePaneCommand({ type: 'bounds', bounds: { x: 1.4, y: 2, width: 300, height: 400 } })).toEqual({ type: 'bounds', bounds: { x: 1, y: 2, width: 300, height: 400 } });
    expect(parsePaneCommand({ type: 'bounds', bounds: null })).toEqual({ type: 'bounds', bounds: null });
    expect(parsePaneCommand({ type: 'bounds', bounds: { x: 0, y: 0, width: -1, height: 5 } })).toBeNull();
    expect(parsePaneCommand({ type: 'exec' })).toBeNull();
    expect(parsePaneCommand('back')).toBeNull();
    expect(parsePaneCommand(null)).toBeNull();
  });
  // @req FR:reactor/app/host.bridge.pane
  it('refuses bounds that are not finite or are huge', () => {
    expect(sanitizeBounds({ x: NaN, y: 0, width: 1, height: 1 })).toBeNull();
    expect(sanitizeBounds({ x: 0, y: 0, width: 1e9, height: 1 })).toBeNull();
    expect(sanitizeBounds({ x: 10, y: 20, width: 0, height: 0 })).toEqual({ x: 10, y: 20, width: 0, height: 0 });
  });
  // @req FR:reactor/app/pane.load.same
  it('treats a hash or trailing slash as the same address', () => {
    expect(sameAddress('https://github.com/a/b/pull/1', 'https://github.com/a/b/pull/1/')).toBe(true);
    expect(sameAddress('https://github.com/a/b/pull/1#issuecomment-2', 'https://github.com/a/b/pull/1')).toBe(true);
    expect(sameAddress('https://github.com/a/b/pull/1', 'https://github.com/a/b/pull/2')).toBe(false);
    expect(sameAddress('', 'https://github.com/')).toBe(false);
  });
  // @req FR:reactor/app/pane.notice
  it('asks for sign-in on a GitHub login address', () => {
    expect(noticeFor('https://github.com/login?return_to=x')).toEqual({ kind: 'signin' });
    expect(noticeFor('https://github.com/session')).toEqual({ kind: 'signin' });
    expect(noticeFor('https://github.com/acme/app/pull/1')).toBeUndefined();
  });
  // @req FR:reactor/app/pane.secure.http
  it('refuses http addresses', () => {
    expect(paneRequestAllowed('http://github.com/', 'mainFrame')).toBe(false);
    expect(paneRequestAllowed('http://avatars.githubusercontent.com/u/1', 'image')).toBe(false);
    expect(paneRequestAllowed('ws://github.com/socket', 'webSocket')).toBe(false);
  });
  // @req FR:reactor/app/pane.bridge
  it('answers the bridge only to the window own origin', () => {
    expect(trustedSender('http://127.0.0.1:4173/', 'http://127.0.0.1:4173')).toBe(true);
    expect(trustedSender('https://github.com/acme/app', 'http://127.0.0.1:4173')).toBe(false);
    expect(trustedSender('http://127.0.0.1:4173/', '')).toBe(false);
    expect(trustedSender('', 'http://127.0.0.1:4173')).toBe(false);
  });
  // @req FR:reactor/app/pane.secure.auth
  it('allows a confirmed sign-in host over https, and never its port, user, or http form', () => {
    const extra = new Set(['login.microsoftonline.com']);
    expect(paneNavAllowed('https://login.microsoftonline.com/x', extra)).toBe(true);
    expect(paneNavAllowed('https://login.microsoftonline.com/x')).toBe(false);
    expect(paneNavAllowed('http://login.microsoftonline.com/x', extra)).toBe(false);
    expect(paneNavAllowed('https://login.microsoftonline.com:8443/x', extra)).toBe(false);
    expect(paneNavAllowed('https://u@login.microsoftonline.com/x', extra)).toBe(false);
    expect(paneNavAllowed('https://other.example/', extra)).toBe(false);
    expect(paneRequestAllowed('https://login.microsoftonline.com/x', 'mainFrame', extra)).toBe(true);
    expect(paneWindowOpen('https://login.microsoftonline.com/x', extra)).toBe('pane');
  });
  // @req FR:reactor/app/pane.secure.auth
  // @req FR:reactor/app/host.bridge.pane
  it('accepts an allow command for a plain host name only', () => {
    expect(parsePaneCommand({ type: 'allow', host: 'Login.MicrosoftOnline.com' })).toEqual({ type: 'allow', host: 'login.microsoftonline.com' });
    for (const host of ['github.com', 'https://x.example', 'x.example/path', '127.0.0.1', 'localhost', 'a b.example', '', 3, undefined]) expect(parsePaneCommand({ type: 'allow', host })).toBeNull();
    expect(validHost('sso.example.org')).toBe(true);
    expect(validHost('x'.repeat(300) + '.example')).toBe(false);
  });
  /** @req FR:reactor/app/pane.bounds.scale */
  it('scales the page rectangle by the page zoom', () => {
    expect(scaleBounds({ x: 10, y: 20, width: 300, height: 400 }, 1)).toEqual({ x: 10, y: 20, width: 300, height: 400 });
    expect(scaleBounds({ x: 10, y: 20, width: 300, height: 400 }, 1.2)).toEqual({ x: 12, y: 24, width: 360, height: 480 });
    expect(scaleBounds({ x: 10, y: 20, width: 300, height: 400 }, 0.5)).toEqual({ x: 5, y: 10, width: 150, height: 200 });
    expect(scaleBounds({ x: 1, y: 1, width: 1, height: 1 }, 0)).toEqual({ x: 1, y: 1, width: 1, height: 1 });
  });
  /** @req FR:reactor/app/pane.bounds.factor */
  it('takes the factor from the window width over the page CSS width, for every zoom', () => {
    for (const z of [0.5, 1, 1.25, 1.5, 2, 3]) {
      const content = 1440;
      const inner = Math.round(content / z);
      expect(paneFactor(content, inner, 99)).toBeCloseTo(z, 2);
      // A slot at 232 CSS px from the left edge lands at 232 x factor in the window.
      const b = scaleBounds({ x: 232, y: 88, width: 400, height: 300 }, paneFactor(content, inner, 99));
      expect(Math.abs(b.x - 232 * z)).toBeLessThanOrEqual(1);
      expect(Math.abs(b.y - 88 * z)).toBeLessThanOrEqual(1);
    }
  });
  /** @req FR:reactor/app/pane.bounds.factor */
  it('falls back to the zoom factor when the page sends no width, and refuses an absurd ratio', () => {
    expect(paneFactor(1440, 0, 1.5)).toBe(1.5);
    expect(paneFactor(1440, undefined, 2)).toBe(2);
    expect(paneFactor(1440, 5, 1.25)).toBe(1.25);
    expect(paneFactor(0, 1000, 1.25)).toBe(1.25);
  });
  /** @req FR:reactor/app/pane.bounds.factor */
  it('accepts the viewport of the page with its bounds', () => {
    expect(parsePaneCommand({ type: 'bounds', bounds: { x: 1, y: 2, width: 3, height: 4 }, viewport: { width: 1200.4, height: 800 } })).toEqual({ type: 'bounds', bounds: { x: 1, y: 2, width: 3, height: 4 }, viewport: { width: 1200, height: 800 } });
    expect(parsePaneCommand({ type: 'bounds', bounds: { x: 1, y: 2, width: 3, height: 4 }, viewport: { width: -1, height: 'x' } })).toEqual({ type: 'bounds', bounds: { x: 1, y: 2, width: 3, height: 4 } });
  });
  // @req FR:reactor/app/host.bridge.pane
  it('accepts the menu and signin commands', () => {
    expect(parsePaneCommand({ type: 'menu', x: 10.4, y: 20 })).toEqual({ type: 'menu', x: 10, y: 20 });
    expect(parsePaneCommand({ type: 'menu', x: -1, y: 20 })).toBeNull();
    expect(parsePaneCommand({ type: 'menu', x: NaN, y: 20 })).toBeNull();
    expect(parsePaneCommand({ type: 'menu' })).toBeNull();
    expect(parsePaneCommand({ type: 'signin' })).toEqual({ type: 'signin' });
  });
  /**
   * @req FR:reactor/app/pane.notice.signin
   * @req FR:reactor/app/pane.notice.hidden
   */
  it('reads a 404 on a PR address as sign-in needed, or as a PR the account cannot see', () => {
    const pr = 'https://github.com/acme-labs/hub/pull/773';
    expect(missingNotice(pr, 404, false)).toEqual({ kind: 'signin', missing: true });
    expect(missingNotice(pr, 404, true)).toEqual({ kind: 'hidden' });
    expect(missingNotice(pr, 200, false)).toBeUndefined();
    expect(missingNotice('https://github.com/acme-labs/hub/issues/1', 404, false)).toBeUndefined();
    expect(missingNotice('https://example.com/a/b/pull/1', 404, false)).toBeUndefined();
  });
  /** @req FR:reactor/app/pane.notice.signin */
  it('builds a sign-in address that returns to the PR', () => {
    expect(signinUrl('https://github.com/a/b/pull/1')).toBe('https://github.com/login?return_to=%2Fa%2Fb%2Fpull%2F1');
    expect(paneNavAllowed(signinUrl('https://github.com/a/b/pull/1'))).toBe(true);
    expect(signinUrl('https://evil.example/a/b/pull/1')).toBe('https://github.com/login');
  });
  /** @req FR:reactor/app/pane.secure.auth */
  it('shows an Allow notice for a single sign-on host, then lets it through', () => {
    const sso = 'https://login.microsoftonline.com/x';
    expect(paneNavAllowed(sso)).toBe(false);
    expect(paneNavAllowed(sso, new Set(['login.microsoftonline.com']))).toBe(true);
  });
  // @req FR:reactor/app/pane.@view — cannot be automated: the browser view needs a running Electron window
  it.skip('docks one browser view beside the board', () => undefined);
  // @req FR:reactor/app/pane.load.history — cannot be automated: history belongs to the Electron web contents
  it.skip('adds a new address to the pane history', () => undefined);
  // @req FR:reactor/app/pane.secure.permissions — cannot be automated: the handlers live on an Electron session
  it.skip('denies every permission request and every download', () => undefined);
  // @req FR:reactor/app/pane.secure.tools — cannot be automated: packaged builds need Electron
  it.skip('closes DevTools in a packaged build', () => undefined);
});

describe('where an open request goes', () => {
  // @req FR:reactor/app/pane.server.browser
  it('opens a local server address in the default browser when the page asks for it beside its PR, and never a bare local address', async () => {
    const { openRoute } = await import('../electron/pane');
    const pr = 'https://github.com/acme/app/pull/1';
    const url = 'http://localhost:5173/';
    expect(openRoute(url, { server: pr })).toBe('server');
    expect(openRoute(url, { server: pr, external: true })).toBe('browser');
    expect(openRoute(url, { external: true })).toBe('none');
    expect(openRoute(url, { server: 'http://evil.test/', external: true })).toBe('none');
    expect(openRoute('https://example.com/', { server: pr, external: true })).toBe('none');
    expect(openRoute('https://github.com/acme/app/pull/1', { external: true })).toBe('browser');
    expect(openRoute('https://github.com/acme/app/pull/1', undefined)).toBe('pane');
  });
});

describe('server tab policy', () => {
  // @req FR:reactor/app/pane.server
  it('allows only a local address with no sign-in, holds the tab to its origin, and parses the tab command', async () => {
    const { serverAddress, serverNavAllowed, parsePaneCommand } = await import('../electron/pane');
    expect(serverAddress('http://localhost:5173/x')).toBe(true);
    expect(serverAddress('http://[::1]:3000/')).toBe(true);
    expect(serverAddress('https://example.com/')).toBe(false);
    expect(serverAddress('http://u:p@localhost/')).toBe(false);
    expect(serverAddress('file:///etc/passwd')).toBe(false);
    expect(serverNavAllowed('http://localhost:5173/y', 'http://localhost:5173')).toBe(true);
    expect(serverNavAllowed('http://localhost:9999/', 'http://localhost:5173')).toBe(false);
    expect(parsePaneCommand({ type: 'tab', tab: 'server' })).toEqual({ type: 'tab', tab: 'server' });
    expect(parsePaneCommand({ type: 'tab', tab: 'x' })).toBeNull();
  });
});

describe('server tab sign-in', () => {
  // @req FR:reactor/app/pane.server.auth
  it('lets a server app reach the Microsoft sign-in hosts by popup, frame, and redirect, and nothing else', async () => {
    const { authHost, serverNavAllowed, serverWindowOpen } = await import('../electron/pane');
    const o = 'http://localhost:5173';
    expect(authHost('https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize')).toBe(true);
    expect(authHost('https://contoso.b2clogin.com/x')).toBe(true);
    expect(authHost('http://login.microsoftonline.com/')).toBe(false);
    expect(authHost('https://login.microsoftonline.com.evil.test/')).toBe(false);
    expect(authHost('https://evil.test/login.microsoftonline.com')).toBe(false);
    expect(serverNavAllowed('https://login.microsoftonline.com/x', o)).toBe(true);
    expect(serverNavAllowed('https://evil.test/', o)).toBe(false);
    expect(serverWindowOpen('about:blank', o)).toBe('child');
    expect(serverWindowOpen('https://login.microsoftonline.com/x', o)).toBe('child');
    expect(serverWindowOpen(`${o}/redirect`, o)).toBe('child');
    expect(serverWindowOpen('https://evil.test/', o)).toBe('deny');
  });
});

describe('server tab bar', () => {
  // @req FR:reactor/app/pane.server.bar
  it('resolves a typed path from the origin, keeps a full address on the origin, and parses the commands', async () => {
    const { serverTarget, parsePaneCommand } = await import('../electron/pane');
    const o = 'http://localhost:5173';
    expect(serverTarget('/a/b?x=1', o)).toBe('http://localhost:5173/a/b?x=1');
    expect(serverTarget('http://localhost:5173/z', o)).toBe('http://localhost:5173/z');
    expect(serverTarget('http://localhost:9/z', o)).toBeUndefined();
    expect(serverTarget('https://evil.test/', o)).toBeUndefined();
    expect(serverTarget('javascript:alert(1)', o)).toBeUndefined();
    // @req FR:reactor/app/pane.toolbar.address.focus
    const k = (key: string, o: object = {}) => ({ key, meta: false, control: false, alt: false, ...o });
    expect(forwardedKey(k('l', { meta: true }))).toBe(true);
    expect(forwardedKey(k('L', { control: true }))).toBe(true);
    expect(forwardedKey(k('d', { alt: true }))).toBe(true);
    expect(forwardedKey(k('Escape'))).toBe(true);
    expect(forwardedKey(k('[', { meta: true }))).toBe(true);
    expect(forwardedKey(k('l'))).toBe(false);
    expect(forwardedKey(k('d'))).toBe(false);
    expect(forwardedKey(k('d', { alt: true, control: true }))).toBe(false);
    expect(parsePaneCommand({ type: 'go', url: '/x' })).toEqual({ type: 'go', url: '/x' });
    expect(parsePaneCommand({ type: 'go', url: 5 })).toBeNull();
    expect(parsePaneCommand({ type: 'external' })).toEqual({ type: 'external' });
    expect(parsePaneCommand({ type: 'copy' })).toEqual({ type: 'copy' });
  });
});

// @req FR:reactor/chat/tori.web.view
describe('the request filter of the shared partition', () => {
  const listed = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' && x.hostname === 'docs.example.org'; } catch { return false; } };
  it('lets a read view load a listed host only, and keeps the GitHub-only lock for the pane', () => {
    readViews.set(7, listed);
    try {
      expect(requestAllowed('https://docs.example.org/a', 'mainFrame', 7)).toBe(true);
      expect(requestAllowed('https://other.example.org/a', 'mainFrame', 7)).toBe(false);
      expect(requestAllowed('https://github.com/a', 'mainFrame', 7)).toBe(false);
      expect(requestAllowed('http://docs.example.org/a', 'mainFrame', 7)).toBe(false);
      expect(requestAllowed('https://cdn.example.net/x.png', 'image', 7)).toBe(true);
      // The PR pane has another web contents: a listed non-GitHub host is still refused.
      expect(requestAllowed('https://docs.example.org/a', 'mainFrame', 8)).toBe(false);
      expect(requestAllowed('https://docs.example.org/a', 'subFrame', undefined)).toBe(false);
      expect(requestAllowed('https://github.com/a', 'mainFrame', 8)).toBe(true);
    } finally { readViews.delete(7); }
  });
  it('lets a redirect of a read view load only when its host is listed too', () => {
    expect(readRequestAllowed('https://login.example.org/', 'mainFrame', listed)).toBe(false);
    expect(readRequestAllowed('https://docs.example.org/b', 'mainFrame', listed)).toBe(true);
  });
});
