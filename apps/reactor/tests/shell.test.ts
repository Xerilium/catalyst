import { describe, expect, it } from 'vitest';
import { allowedExternal, allowedNavigation, badgeOf, windowPrefs } from '../electron/policy';

describe('shell policy', () => {
  // @req FR:reactor/app/host.bridge
  // @req FR:reactor/app/host.bridge.external
  it('opens only github.com https addresses', () => {
    expect(allowedExternal('https://github.com/acme/app/pull/1')).toBe(true);
    expect(allowedExternal('http://github.com/acme/app/pull/1')).toBe(false);
    expect(allowedExternal('https://github.com.evil.example/x')).toBe(false);
    expect(allowedExternal('https://evil.example/https://github.com/')).toBe(false);
    expect(allowedExternal('file:///etc/passwd')).toBe(false);
    expect(allowedExternal('javascript:alert(1)')).toBe(false);
    expect(allowedExternal('not a url')).toBe(false);
    expect(allowedExternal(42)).toBe(false);
  });
  // @req FR:reactor/app/host.navigate
  it('allows navigation only inside the host address', () => {
    expect(allowedNavigation('http://127.0.0.1:4173/', 'http://127.0.0.1:4173')).toBe(true);
    expect(allowedNavigation('http://127.0.0.1:4173/x?y=1', 'http://127.0.0.1:4173')).toBe(true);
    expect(allowedNavigation('http://127.0.0.1:9999/', 'http://127.0.0.1:4173')).toBe(false);
    expect(allowedNavigation('https://github.com/', 'http://127.0.0.1:4173')).toBe(false);
  });
  /**
   * @req FR:reactor/app/host.badge
   * @req FR:reactor/app/host.badge.zero
   */
  it('takes the dock badge from the page title', () => {
    expect(badgeOf('Reactor (4 need you)')).toBe(4);
    expect(badgeOf('Reactor (12 need you)')).toBe(12);
    expect(badgeOf('Reactor (0 need you)')).toBe(0);
    expect(badgeOf('Reactor')).toBe(0);
    expect(badgeOf('PR board (4 need you)')).toBe(0);
  });
  /**
   * @req FR:reactor/app/host.isolation
   * @req FR:reactor/app/host.isolation.context
   * @req FR:reactor/app/host.isolation.node
   * @req FR:reactor/app/host.isolation.sandbox
   */
  it('locks the window down', () => {
    expect(windowPrefs('/p/preload.cjs')).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true, preload: '/p/preload.cjs' });
  });
});
