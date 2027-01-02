import { describe, expect, it } from 'vitest';
import { DEFAULT_SIZE, parseWindowState, placeWindow } from '../electron/windowstate';
import { confirmOptions, parseTheme } from '../electron/bridge';
import { contextMenuTemplate, paneMenuTemplate, paneShortcut } from '../electron/panemenu';

const display = { x: 0, y: 0, width: 1920, height: 1080 };
const second = { x: 1920, y: 0, width: 1280, height: 720 };

describe('window state', () => {
  /** @req FR:reactor/app/native.window */
  it('reads a saved state and refuses anything else', () => {
    expect(parseWindowState('{"x":10,"y":20,"width":1000,"height":700,"maximized":true}')).toEqual({ x: 10, y: 20, width: 1000, height: 700, maximized: true });
    expect(parseWindowState('{"width":1000,"height":700}')).toEqual({ width: 1000, height: 700, maximized: false });
    expect(parseWindowState('not json')).toBeNull();
    expect(parseWindowState('{"width":"a","height":2}')).toBeNull();
    expect(parseWindowState('[]')).toBeNull();
  });
  /** @req FR:reactor/app/native.window */
  it('uses the default size with no saved state', () => {
    expect(placeWindow(null, [display])).toEqual({ ...DEFAULT_SIZE, maximized: false });
    expect(DEFAULT_SIZE).toEqual({ width: 1280, height: 820 });
  });
  /** @req FR:reactor/app/native.window */
  it('keeps a saved window where it was, and raises one that is too small to the minimum', () => {
    expect(placeWindow({ x: 100, y: 50, width: 1400, height: 900, maximized: false }, [display])).toEqual({ x: 100, y: 50, width: 1400, height: 900, maximized: false });
    expect(placeWindow({ x: 100, y: 50, width: 300, height: 200, maximized: true }, [display])).toMatchObject({ width: 800, height: 520, maximized: true });
  });
  /** @req FR:reactor/app/native.window */
  it('moves a window that left every display back onto one, and clamps it to the display', () => {
    const off = placeWindow({ x: 5000, y: 5000, width: 1000, height: 700, maximized: false }, [display, second]);
    expect(off.x).toBeUndefined();
    expect(off.width).toBe(1000);
    const big = placeWindow({ x: 0, y: 0, width: 4000, height: 3000, maximized: false }, [display]);
    expect(big).toMatchObject({ width: 1920, height: 1080 });
    expect(placeWindow({ x: 2000, y: 10, width: 1000, height: 700, maximized: false }, [display, second])).toMatchObject({ x: 2000, y: 10 });
  });
});

describe('bridge calls', () => {
  /**
   * @req FR:reactor/app/host.bridge
   * @req FR:reactor/app/host.bridge.confirm
   */
  it('accepts a confirm request with plain text only', () => {
    expect(confirmOptions({ message: 'Run 2?', confirm: 'Run', cancel: 'Cancel' })).toEqual({ message: 'Run 2?', confirm: 'Run', cancel: 'Cancel' });
    expect(confirmOptions({ message: 'Run?', detail: 'Two PRs', confirm: 'Run', cancel: 'Cancel' })).toEqual({ message: 'Run?', detail: 'Two PRs', confirm: 'Run', cancel: 'Cancel' });
    expect(confirmOptions({ message: '', confirm: 'Run', cancel: 'Cancel' })).toBeNull();
    expect(confirmOptions({ message: 'x', confirm: 3, cancel: 'Cancel' })).toBeNull();
    expect(confirmOptions('x')).toBeNull();
    expect(confirmOptions({ message: 'x'.repeat(5000), confirm: 'a', cancel: 'b' })?.message.length).toBe(1000);
  });
  /**
   * @req FR:reactor/app/native.theme
   * @req FR:reactor/app/host.bridge.theme
   */
  it('accepts only system, light, or dark as a theme', () => {
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme('system')).toBe('system');
    expect(parseTheme('sepia')).toBeNull();
    expect(parseTheme(undefined)).toBeNull();
  });
});

describe('pane menus', () => {
  const labels = (m: { label?: string; type?: string }[]) => m.map((i) => i.label ?? i.type);
  /** @req FR:reactor/app/pane.toolbar.menu */
  it('lists the pane menu with its shortcuts', () => {
    const items = paneMenuTemplate({ run: () => undefined });
    expect(labels(items)).toEqual(['Reload', 'separator', 'Copy link', 'Open in browser', 'separator', 'Find in page…', 'Zoom in', 'Zoom out', 'Actual size', 'separator', 'Allowed sign-in sites…', 'Sign out of GitHub…']);
    const acc = Object.fromEntries(items.filter((i) => i.label).map((i) => [i.label, i.accelerator]));
    expect(acc).toMatchObject({ Reload: 'CmdOrCtrl+R', 'Copy link': 'CmdOrCtrl+Shift+C', 'Open in browser': 'CmdOrCtrl+Shift+O', 'Find in page…': 'CmdOrCtrl+F', 'Zoom in': 'CmdOrCtrl+Plus', 'Zoom out': 'CmdOrCtrl+-', 'Actual size': 'CmdOrCtrl+0' });
  });
  /** @req FR:reactor/app/pane.toolbar.menu */
  it('gives every command item an icon', () => {
    const items = paneMenuTemplate({ run: () => undefined }).filter((i) => i.type !== 'separator');
    expect(items.every((i) => !!i.glyph)).toBe(true);
    expect(items.find((i) => i.label === 'Reload')?.glyph).toBe('reload');
  });
  /** @req FR:reactor/app/pane.toolbar.menu.reload */
  it('holds Reload with Cmd+R or Ctrl+R', () => {
    expect(paneMenuTemplate({ run: () => undefined })[0]).toMatchObject({ label: 'Reload', accelerator: 'CmdOrCtrl+R' });
  });
  /** @req FR:reactor/app/pane.toolbar.menu */
  it('runs one command for each item', () => {
    const sent: string[] = [];
    for (const i of paneMenuTemplate({ run: (c) => sent.push(c) })) i.click?.();
    expect(sent).toEqual(['reload', 'copy', 'browser', 'find', 'zoom-in', 'zoom-out', 'zoom-reset', 'sites', 'signout']);
  });
  /** @req FR:reactor/app/pane.toolbar.menu */
  it('offers a context menu inside the pane, with Back and Forward off when there is no history', () => {
    const items = contextMenuTemplate({ canBack: false, canForward: true, run: () => undefined });
    expect(labels(items)).toEqual(['Back', 'Forward', 'Reload', 'separator', 'Copy link', 'Open in browser']);
    expect(items.find((i) => i.label === 'Back')?.enabled).toBe(false);
    expect(items.find((i) => i.label === 'Forward')?.enabled).toBe(true);
  });
});

describe('pane shortcuts', () => {
  const key = (k: string, o: { shift?: boolean } = {}) => ({ key: k, meta: true, control: false, shift: !!o.shift });
  /** @req FR:reactor/app/pane.toolbar.menu */
  it('maps the menu shortcuts of the pane', () => {
    expect(paneShortcut(key('C', { shift: true }), true)).toBe('copy');
    expect(paneShortcut(key('o', { shift: true }), true)).toBe('browser');
    expect(paneShortcut(key('f'), true)).toBe('find');
    expect(paneShortcut(key('='), true)).toBe('zoom-in');
    expect(paneShortcut(key('-'), true)).toBe('zoom-out');
    expect(paneShortcut(key('0'), true)).toBe('zoom-reset');
    expect(paneShortcut(key('r'), true)).toBe('reload');
    expect(paneShortcut({ key: 'r', meta: false, control: true, shift: false }, false)).toBe('reload');
    expect(paneShortcut(key('R', { shift: true }), true)).toBeNull();
    expect(paneShortcut({ ...key('f'), meta: false }, true)).toBeNull();
    expect(paneShortcut({ key: 'f', meta: false, control: true, shift: false }, false)).toBe('find');
    expect(paneShortcut(key('x'), true)).toBeNull();
  });
});
