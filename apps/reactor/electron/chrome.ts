/**
 * Window options, menu template, and About text of the shell. Pure, so a test can hold them without Electron.
 */
import type { BrowserWindowConstructorOptions, MenuItemConstructorOptions } from 'electron';
import { DEFAULT_SIZE, MIN_SIZE } from './windowstate';

/** The commands the page hears through `window.reactor.onCommand`. `settings` opens the Settings view in the board window. */
export const COMMANDS = ['settings', 'scope', 'shortcuts', 'refresh', 'nav', 'nav-size'] as const;
export type BoardCommand = (typeof COMMANDS)[number];
/** The commands a menu item sends: the page commands, plus two the shell handles itself. */
export type ShellCommand = BoardCommand | 'about' | 'toggle-pane' | HelpCommand;
export type HelpCommand = keyof typeof HELP_LINKS;

/** The Help menu links; the shell opens each in the default browser. @req FR:reactor/app/native.menu.help.links */
export const HELP_LINKS = {
  'help-github': 'https://github.com/Xerilium/catalyst',
  'help-docs': 'https://github.com/Xerilium/catalyst/tree/main/apps/reactor',
  'help-issues': 'https://github.com/Xerilium/catalyst/issues',
} as const;

/** A page command, or null for anything else. */
export const parseCommand = (c: unknown): BoardCommand | null => ((COMMANDS as readonly unknown[]).includes(c) ? (c as BoardCommand) : null);

/** The menu item shape the template uses; `click` is set on items that send a command. */
export type MenuItem = Omit<MenuItemConstructorOptions, 'submenu' | 'click'> & { submenu?: MenuItem[]; click?: () => void };

/** The Windows overlay and the top bar share this height. */
export const OVERLAY_HEIGHT = 48;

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
 * @req FR:reactor/app/native.titlebar.full
 * @req FR:reactor/app/native.titlebar.lights
 */
export function titleBar(platform: NodeJS.Platform, dark: boolean): BrowserWindowConstructorOptions {
  if (platform === 'darwin') return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 20 }, vibrancy: 'sidebar', backgroundColor: '#00000000' };
  if (platform === 'win32') return { titleBarStyle: 'hidden', titleBarOverlay: { ...overlayColors(dark), height: OVERLAY_HEIGHT }, autoHideMenuBar: true, backgroundMaterial: 'mica', backgroundColor: overlayColors(dark).color };
  return {};
}

/**
 * The board window.
 * @req FR:reactor/app/host.name
 * @req FR:reactor/app/native.window
 */
export const windowOptions = (platform: NodeJS.Platform, dark: boolean): BrowserWindowConstructorOptions => ({ ...DEFAULT_SIZE, minWidth: MIN_SIZE.width, minHeight: MIN_SIZE.height, title: 'Reactor', ...titleBar(platform, dark) });

/**
 * The native About panel. macOS reads the icon from the bundle; Windows and Linux read `iconPath`.
 * @req FR:reactor/app/native.about.content
 * @req FR:reactor/app/host.icon
 */
export const aboutOptions = (version: string, iconPath?: string) => ({ applicationName: 'Reactor', applicationVersion: version, version, credits: 'Catalyst\nDevelopment in perpetual motion.', copyright: `© ${new Date().getFullYear()} Xerilium LLC`, ...(iconPath ? { iconPath } : {}) });

/**
 * One menu template for every platform.
 * @req FR:reactor/app/native.menu
 * @req FR:reactor/app/native.menu.settings
 * @req FR:reactor/app/native.menu.view
 * @req FR:reactor/board-page/filter.scope.state.menu
 * @req FR:reactor/app/native.menu.edit
 * @req FR:reactor/app/native.menu.view
 * @req FR:reactor/app/native.menu.devtools
 * @req FR:reactor/app/native.menu.help.role
 * @req FR:reactor/app/native.menu.help.links
 * @req FR:reactor/app/native.menu.help
 * @req FR:reactor/app/native.about
 * @req FR:reactor/board-page/settings.@page.keys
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
        { role: 'reload', label: 'Reload' },
        send('Refresh queue', 'refresh', { accelerator: 'CmdOrCtrl+Shift+R' }),
        { type: 'separator' },
        // The page owns this key, so the menu shows it without taking it.
        send('Toggle pane', 'toggle-pane', { accelerator: 'CmdOrCtrl+\\', registerAccelerator: false }),
        send('Toggle Navigation', 'nav', { accelerator: 'CmdOrCtrl+B' }),
        send('Expand or Collapse Navigation', 'nav-size', { accelerator: 'CmdOrCtrl+Alt+B' }),
        send('Filter by Scope…', 'scope', { accelerator: 'CmdOrCtrl+Alt+S' }),
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Toggle developer tools' },
      ],
    },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, ...(mac ? [{ type: 'separator' } as MenuItem, { role: 'front' } as MenuItem] : [])] },
    { label: 'Help', role: 'help', submenu: [send('Keyboard shortcuts', 'shortcuts'), { type: 'separator' }, send('Reactor on GitHub', 'help-github'), send('Documentation', 'help-docs'), send('Report an issue', 'help-issues')] },
  ];
}
