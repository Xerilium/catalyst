import { describe, expect, it } from 'vitest';
import { aboutOptions, COMMANDS, menuTemplate, overlayColors, parseCommand, windowOptions, type MenuItem } from '../electron/chrome';

const labels = (items: MenuItem[]) => items.map((i) => i.label ?? i.role ?? i.type);
const top = (platform: NodeJS.Platform, packaged = true) => menuTemplate({ platform, packaged, run: () => {} });
const find = (items: MenuItem[], label: string): MenuItem | undefined => items.flatMap((i) => [i, ...(i.submenu ?? [])]).find((i) => i.label === label);

describe('window options', () => {
  /** @req FR:reactor/app/native.titlebar.mac */
  it('insets the traffic lights on macOS', () => {
    expect(windowOptions('darwin', false)).toMatchObject({ titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 20 }, vibrancy: 'sidebar', title: 'Reactor' });
  });
  /**
   * @req FR:reactor/app/native.titlebar.windows
   * @req FR:reactor/app/native.theme
   * @req FR:reactor/app/native.menu.windows
   */
  it('uses the title bar overlay on Windows, colored from the theme, and hides the menu until Alt', () => {
    const light = windowOptions('win32', false);
    const dark = windowOptions('win32', true);
    expect(light).toMatchObject({ titleBarStyle: 'hidden', autoHideMenuBar: true });
    expect(light.titleBarOverlay).toEqual({ ...overlayColors(false), height: 48 });
    expect(dark.titleBarOverlay).toEqual({ ...overlayColors(true), height: 48 });
    expect(overlayColors(true)).not.toEqual(overlayColors(false));
  });
  /** @req FR:reactor/app/native.titlebar */
  it('keeps the default frame on Linux', () => {
    const o = windowOptions('linux', false);
    expect(o).not.toHaveProperty('titleBarStyle');
    expect(o).not.toHaveProperty('titleBarOverlay');
  });
  /** @req FR:reactor/app/host.name */
  it('names the window Reactor', () => {
    for (const p of ['darwin', 'win32', 'linux'] as const) expect(windowOptions(p, false).title).toBe('Reactor');
  });
  /** @req FR:reactor/app/native.titlebar.full */
  it('lets the macOS frame show through, and gives Windows Mica over an opaque fallback', () => {
    expect(windowOptions('darwin', false)).toMatchObject({ vibrancy: 'sidebar', backgroundColor: '#00000000' });
    expect(windowOptions('win32', true)).toMatchObject({ backgroundMaterial: 'mica', backgroundColor: overlayColors(true).color });
  });
  /** @req FR:reactor/app/native.window */
  it('opens at 1280x820 and never below 800x520', () => {
    for (const p of ['darwin', 'win32', 'linux'] as const) expect(windowOptions(p, false)).toMatchObject({ width: 1280, height: 820, minWidth: 800, minHeight: 520 });
  });
});

describe('menu', () => {
  /** @req FR:reactor/app/native.menu */
  it('has an App menu on macOS only', () => {
    expect(labels(top('darwin'))).toEqual(['Reactor', 'File', 'Edit', 'View', 'Window', 'Help']);
    expect(labels(top('win32'))).toEqual(['File', 'Edit', 'View', 'Window', 'Help']);
    expect(labels(top('linux'))).toEqual(['File', 'Edit', 'View', 'Window', 'Help']);
  });
  /**
   * @req FR:reactor/app/native.menu.settings
   * @req FR:reactor/board-page/settings.@page.keys
   */
  it('binds Settings to CmdOrCtrl+, in the App menu or the File menu', () => {
    const mac = find(top('darwin'), 'Settings…');
    expect(mac?.accelerator).toBe('CmdOrCtrl+,');
    expect(top('darwin').find((m) => m.label === 'File')?.submenu?.some((i) => i.label === 'Settings…')).toBe(false);
    expect(top('win32').find((m) => m.label === 'File')?.submenu?.some((i) => i.label === 'Settings…')).toBe(true);
  });
  /** @req FR:reactor/board-page/settings.@view.done */
  it('closes the focused window with CmdOrCtrl+W on every platform', () => {
    for (const p of ['darwin', 'win32', 'linux'] as const) {
      const close = top(p).find((m) => m.label === 'File')?.submenu?.find((i) => i.role === 'close');
      expect(close?.accelerator).toBe('CmdOrCtrl+W');
    }
  });
  /** @req FR:reactor/app/native.about */
  it('offers About Reactor in the App menu', () => {
    expect(find(top('darwin'), 'About Reactor')).toBeDefined();
  });
  /** @req FR:reactor/app/native.menu.edit */
  it('offers the standard edit roles', () => {
    const edit = top('linux').find((m) => m.label === 'Edit')!.submenu!.map((i) => i.role);
    for (const r of ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']) expect(edit).toContain(r);
  });
  /** @req FR:reactor/app/native.menu.view */
  it('offers the View items', () => {
    const view = top('linux').find((m) => m.label === 'View')!.submenu!;
    expect(view.map((i) => i.label ?? i.role)).toEqual(expect.arrayContaining(['reload', 'Refresh queue', 'Toggle pane', 'Filter by Scope…', 'zoomIn', 'zoomOut', 'resetZoom', 'togglefullscreen']));
    expect(find(top('linux'), 'Toggle pane')?.accelerator).toBe('CmdOrCtrl+\\');
  });
  /** @req FR:reactor/app/native.menu.tools */
  it('offers DevTools only when unpackaged', () => {
    const has = (packaged: boolean) => top('linux', packaged).find((m) => m.label === 'View')!.submenu!.some((i) => i.role === 'toggleDevTools');
    expect(has(false)).toBe(true);
    expect(has(true)).toBe(false);
  });
  /** @req FR:reactor/app/native.menu.help */
  it('offers Keyboard shortcuts in Help', () => {
    expect(find(top('win32'), 'Keyboard shortcuts')).toBeDefined();
  });
  /** @req FR:reactor/app/native.menu */
  it('sends each custom item as a command through run', () => {
    const sent: string[] = [];
    const t = menuTemplate({ platform: 'darwin', packaged: true, run: (c) => sent.push(c) });
    for (const l of ['About Reactor', 'Settings…', 'Refresh queue', 'Toggle pane', 'Filter by Scope…', 'Keyboard shortcuts']) find(t, l)!.click!();
    expect(sent).toEqual(['about', 'settings', 'refresh', 'toggle-pane', 'scope', 'shortcuts']);
  });
  /** @req FR:reactor/app/native.keys */
  it('uses CmdOrCtrl in every accelerator', () => {
    const all = (items: MenuItem[]): MenuItem[] => items.flatMap((i) => [i, ...all(i.submenu ?? [])]);
    for (const p of ['darwin', 'win32'] as const) for (const i of all(top(p, false))) if (i.accelerator) expect(i.accelerator).not.toMatch(/\b(Cmd|Command|Ctrl|Control)\+/);
  });
});

describe('commands and about', () => {
  /** @req FR:reactor/app/host.bridge */
  it('passes only the known page commands', () => {
    expect([...COMMANDS]).toEqual(['settings', 'scope', 'shortcuts', 'refresh']);
    expect(parseCommand('settings')).toBe('settings');
    expect(parseCommand('about')).toBeNull();
    expect(parseCommand({})).toBeNull();
  });
  /** @req FR:reactor/app/native.about.content */
  it('fills the About panel', () => {
    expect(aboutOptions('1.2.3')).toMatchObject({ applicationName: 'Reactor', applicationVersion: '1.2.3', credits: 'Catalyst', copyright: 'Made by Xerilium.' });
  });
});
