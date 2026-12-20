import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devBundle, DEV_APP, DEV_EXE, nameBundle } from '../electron/devname';
import { aboutOptions, COMMANDS, HELP_LINKS, menuTemplate, overlayColors, parseCommand, windowOptions, type MenuItem } from '../electron/chrome';

const labels = (items: MenuItem[]) => items.map((i) => i.label ?? i.role ?? i.type);
const top = (platform: NodeJS.Platform, packaged = true) => menuTemplate({ platform, packaged, run: () => {} });
const find = (items: MenuItem[], label: string): MenuItem | undefined => items.flatMap((i) => [i, ...(i.submenu ?? [])]).find((i) => i.label === label);

describe('window options', () => {
  /** @req FR:reactor/app/native.titlebar.mac */
  it('insets the traffic lights on macOS', () => {
    expect(windowOptions('darwin', false)).toMatchObject({ titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 }, vibrancy: 'sidebar', title: 'Reactor' });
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
    expect(view.map((i) => i.label ?? i.role)).toEqual(expect.arrayContaining(['Reload', 'Toggle developer tools', 'Refresh queue', 'Toggle pane', 'Filter by Scope…', 'zoomIn', 'zoomOut', 'resetZoom', 'togglefullscreen']));
    expect(find(top('linux'), 'Toggle pane')?.accelerator).toBe('CmdOrCtrl+\\');
  });
  /** @req FR:reactor/app/native.menu.devtools */
  it('offers Toggle developer tools in every build', () => {
    for (const packaged of [false, true]) {
      const item = top('linux', packaged).find((m) => m.label === 'View')!.submenu!.find((i) => i.role === 'toggleDevTools');
      expect(item?.label).toBe('Toggle developer tools');
    }
  });
  /** @req FR:reactor/app/native.menu.help */
  it('offers Keyboard shortcuts in Help', () => {
    expect(find(top('win32'), 'Keyboard shortcuts')).toBeDefined();
  });
  /** @req FR:reactor/app/native.menu.help.role */
  it('uses the help role so macOS adds its search field', () => {
    expect(top('darwin').find((m) => m.label === 'Help')?.role).toBe('help');
  });
  /** @req FR:reactor/app/native.menu.help.links */
  it('offers the three help links as commands', () => {
    const sent: string[] = [];
    const t = menuTemplate({ platform: 'win32', packaged: true, run: (c) => sent.push(c) });
    for (const l of ['Reactor on GitHub', 'Documentation', 'Report an issue']) find(t, l)!.click!();
    expect(sent).toEqual(['help-github', 'help-docs', 'help-issues']);
    expect(Object.keys(HELP_LINKS)).toEqual(['help-github', 'help-docs', 'help-issues']);
    for (const u of Object.values(HELP_LINKS)) expect(u).toMatch(/^https:\/\/github\.com\/Xerilium\/catalyst/);
  });
  /**
   * @req FR:reactor/board-page/filter.scope.state.menu
   * @req FR:reactor/app/native.menu.view
   */
  it('offers the navigation items in View, with their keys, as page commands', () => {
    const sent: string[] = [];
    const t = menuTemplate({ platform: 'darwin', packaged: true, run: (c) => sent.push(c) });
    expect(find(t, 'Toggle Navigation')?.accelerator).toBe('CmdOrCtrl+B');
    expect(find(t, 'Expand or Collapse Navigation')?.accelerator).toBe('CmdOrCtrl+Alt+B');
    find(t, 'Toggle Navigation')!.click!();
    find(t, 'Expand or Collapse Navigation')!.click!();
    expect(sent).toEqual(['nav', 'nav-size']);
    expect(parseCommand('nav')).toBe('nav');
    expect(parseCommand('nav-size')).toBe('nav-size');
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
    expect([...COMMANDS]).toEqual(['settings', 'scope', 'shortcuts', 'refresh', 'nav', 'nav-size']);
    expect(parseCommand('settings')).toBe('settings');
    expect(parseCommand('about')).toBeNull();
    expect(parseCommand({})).toBeNull();
  });
  /** @req FR:reactor/app/native.about.content */
  it('fills the About panel', () => {
    const year = new Date().getFullYear();
    expect(aboutOptions('1.2.3')).toMatchObject({ applicationName: 'Reactor', applicationVersion: '1.2.3', credits: 'Catalyst\nDevelopment in perpetual motion.', copyright: `© ${year} Xerilium LLC` });
  });
  /** @req FR:reactor/app/host.icon */
  it('gives the About panel the Reactor icon', () => {
    expect(aboutOptions('1.2.3', '/app/icon.png')).toMatchObject({ iconPath: '/app/icon.png' });
    expect(aboutOptions('1.2.3')).not.toHaveProperty('iconPath');
  });
});

describe('dev bundle name', () => {
  /** @req FR:reactor/app/host.name.dev */
  it('sets the bundle name and display name to Reactor', () => {
    const plist = '<dict><key>CFBundleName</key><string>Electron</string><key>CFBundleDisplayName</key><string>Electron</string></dict>';
    const out = nameBundle(plist);
    expect(out).toContain('<key>CFBundleName</key><string>Reactor</string>');
    expect(out).toContain('<key>CFBundleDisplayName</key><string>Reactor</string>');
    expect(nameBundle(out)).toBe(out);
  });
  /** @req FR:reactor/app/host.name.dev */
  it('adds the display name when the plist has none', () => {
    expect(nameBundle('<dict><key>CFBundleName</key><string>Electron</string></dict>')).toContain('<key>CFBundleDisplayName</key><string>Reactor</string>');
  });
});

describe('full screen bridge', () => {
  const read = (f: string) => readFileSync(join(__dirname, '..', 'electron', f), 'utf8');
  /** @req FR:reactor/app/native.titlebar.lights */
  it('sends the full screen state to the page and answers its question', () => {
    expect(read('main.ts')).toMatch(/win\.on\('enter-full-screen'/);
    expect(read('main.ts')).toMatch(/win\.on\('leave-full-screen'/);
    expect(read('main.ts')).toMatch(/ipcMain\.handle\('reactor:fullscreen'/);
    expect(read('preload.ts')).toMatch(/fullscreen: \(\): Promise<boolean> => ipcRenderer\.invoke\('reactor:fullscreen'\)/);
    expect(read('preload.ts')).toMatch(/onFullscreen:/);
  });
});

describe('dev bundle copy', () => {
  const plist = '<dict><key>CFBundleExecutable</key><string>Electron</string><key>CFBundleIconFile</key><string>electron.icns</string><key>CFBundleIdentifier</key><string>com.github.Electron</string><key>CFBundleName</key><string>Electron</string></dict>';
  /** @req FR:reactor/app/host.name.dev.bundle */
  it('names the copy, its program, and its icon Reactor', () => {
    const out = devBundle(plist);
    expect(out).toContain('<key>CFBundleName</key><string>Reactor</string>');
    expect(out).toContain('<key>CFBundleDisplayName</key><string>Reactor</string>');
    expect(out).toContain(`<key>CFBundleExecutable</key><string>${DEV_EXE}</string>`);
    expect(out).toContain('<key>CFBundleIconFile</key><string>reactor.icns</string>');
    expect(out).toContain('<key>CFBundleIdentifier</key><string>com.xerilium.catalyst.reactor.dev</string>');
    expect(devBundle(out)).toBe(out);
  });
  /** @req FR:reactor/app/host.name.dev.bundle */
  it('keeps the copy under the cache, not in the installed Electron', () => {
    expect(DEV_APP).toMatch(/^node_modules\/\.cache\/.+\/Reactor\.app$/);
    expect(DEV_EXE).toBe('Reactor');
  });
});
