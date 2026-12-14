/**
 * Window options, menu template, and About text of the shell. Pure, so a test can hold them without Electron.
 */
import type { BrowserWindowConstructorOptions, MenuItemConstructorOptions } from 'electron';

/** The commands the page hears through `window.reactor.onCommand`. */
export const COMMANDS = ['settings', 'toggle-sidebar', 'shortcuts', 'refresh'] as const;
export type BoardCommand = (typeof COMMANDS)[number];
/** The commands a menu item sends: the page commands, plus two the shell handles itself. */
export type ShellCommand = BoardCommand | 'about' | 'toggle-pane';

/** A page command, or null for anything else. */
export const parseCommand = (c: unknown): BoardCommand | null => ((COMMANDS as readonly unknown[]).includes(c) ? (c as BoardCommand) : null);

/** The menu item shape the template uses; `click` is set on items that send a command. */
export type MenuItem = Omit<MenuItemConstructorOptions, 'submenu' | 'click'> & { submenu?: MenuItem[]; click?: () => void };

const OVERLAY_HEIGHT = 40;

/**
 * The title bar overlay colors for the theme, from the Genesis surface and text values.
 * @req FR:reactor/app/native.theme
 * @req FR:reactor/app/native.titlebar.windows
 */
export const overlayColors = (dark: boolean) => (dark ? { color: '#1f1f1f', symbolColor: '#ffffff' } : { color: '#f5f5f5', symbolColor: '#242424' });

/**
 * Title bar of each platform: inset traffic lights on macOS, overlay on Windows, the default frame on Linux.
 * @req FR:reactor/app/native.titlebar
 * @req FR:reactor/app/native.titlebar.mac
 * @req FR:reactor/app/native.titlebar.windows
 * @req FR:reactor/app/native.menu.windows
 */
export function titleBar(platform: NodeJS.Platform, dark: boolean): BrowserWindowConstructorOptions {
  if (platform === 'darwin') return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 }, vibrancy: 'sidebar', backgroundColor: '#00000000' };
  if (platform === 'win32') return { titleBarStyle: 'hidden', titleBarOverlay: { ...overlayColors(dark), height: OVERLAY_HEIGHT }, autoHideMenuBar: true, backgroundColor: overlayColors(dark).color };
  return {};
}

/**
 * The board window.
 * @req FR:reactor/app/host.name
 */
export const windowOptions = (platform: NodeJS.Platform, dark: boolean): BrowserWindowConstructorOptions => ({ width: 1200, height: 800, title: 'Reactor', ...titleBar(platform, dark) });

/**
 * The Settings window: same chrome as the board.
 * @req FR:reactor/board-page/settings.@page
 */
export const settingsWindowOptions = (platform: NodeJS.Platform, dark: boolean): BrowserWindowConstructorOptions => ({ width: 880, height: 620, minWidth: 760, minHeight: 480, title: 'Settings', ...titleBar(platform, dark) });

/**
 * The native About panel.
 * @req FR:reactor/app/native.about.content
 */
export const aboutOptions = (version: string) => ({ applicationName: 'Reactor', applicationVersion: version, version, credits: 'Catalyst', copyright: 'Made by Xerilium.' });

/**
 * One menu template for every platform.
 * @req FR:reactor/app/native.menu
 * @req FR:reactor/app/native.menu.settings
 * @req FR:reactor/app/native.menu.edit
 * @req FR:reactor/app/native.menu.view
 * @req FR:reactor/app/native.menu.tools
 * @req FR:reactor/app/native.menu.help
 * @req FR:reactor/app/native.about
 * @req FR:reactor/board-page/settings.@page.keys
 * @req FR:reactor/board-page/settings.@page.close
 */
export function menuTemplate({ platform, packaged, run }: { platform: NodeJS.Platform; packaged: boolean; run: (c: ShellCommand) => void }): MenuItem[] {
  const mac = platform === 'darwin';
  const send = (label: string, command: ShellCommand, extra: Partial<MenuItem> = {}): MenuItem => ({ label, click: () => run(command), ...extra });
  const settings = send('Settings…', 'settings', { accelerator: 'CmdOrCtrl+,' });
  return [
    ...(mac ? [{ label: 'Reactor', submenu: [send('About Reactor', 'about'), { type: 'separator' }, settings, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] } as MenuItem] : []),
    { label: 'File', submenu: [...(mac ? [] : [settings, { type: 'separator' } as MenuItem]), { role: 'close', accelerator: 'CmdOrCtrl+W' }, ...(mac ? [] : [{ role: 'quit' } as MenuItem])] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        send('Refresh queue', 'refresh', { accelerator: 'CmdOrCtrl+Shift+R' }),
        { type: 'separator' },
        // The page owns this key, so the menu shows it without taking it.
        send('Toggle pane', 'toggle-pane', { accelerator: 'CmdOrCtrl+\\', registerAccelerator: false }),
        send('Hide Sidebar', 'toggle-sidebar', { accelerator: 'CmdOrCtrl+Alt+S' }),
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(packaged ? [] : [{ type: 'separator' } as MenuItem, { role: 'toggleDevTools' } as MenuItem]),
      ],
    },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, ...(mac ? [{ type: 'separator' } as MenuItem, { role: 'front' } as MenuItem] : [])] },
    { label: 'Help', submenu: [send('Keyboard shortcuts', 'shortcuts')] },
  ];
}
