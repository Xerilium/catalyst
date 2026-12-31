/**
 * The pane's native menus. Pure, so a test can hold them without Electron.
 */
import type { MenuItemConstructorOptions } from 'electron';
import type { MenuIcon } from './menuicons';

export type PaneMenuCommand = 'copy' | 'copy-reactor' | 'browser' | 'find' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'sites' | 'signout' | 'back' | 'forward' | 'reload';
type Item = Omit<MenuItemConstructorOptions, 'click' | 'icon'> & { click?: () => void; /** The icon of the item, by name; the shell draws it. */ glyph?: MenuIcon };

/**
 * The More menu of the pane toolbar, with its shortcuts and an icon on each item.
 * @req FR:reactor/app/pane.toolbar.menu
 * @req FR:reactor/app/pane.toolbar.menu.reload
 * @req FR:reactor/app/pane.toolbar.menu.native
 * @req FR:reactor/app/link.copy
 */
export function paneMenuTemplate({ run, pr = false }: { run: (c: PaneMenuCommand) => void; /** The pane shows a PR. */ pr?: boolean }): Item[] {
  const item = (label: string, command: PaneMenuCommand, glyph: MenuIcon, accelerator?: string): Item => ({ label, glyph, click: () => run(command), ...(accelerator ? { accelerator, registerAccelerator: false } : {}) });
  return [
    item('Reload', 'reload', 'reload', 'CmdOrCtrl+R'),
    { type: 'separator' },
    item(pr ? 'Copy GitHub link' : 'Copy link', 'copy', 'copy', 'CmdOrCtrl+Shift+C'),
    ...(pr ? [item('Copy Reactor link', 'copy-reactor', 'copy')] : []),
    item('Open in browser', 'browser', 'browser', 'CmdOrCtrl+Shift+O'),
    { type: 'separator' },
    item('Find in page…', 'find', 'find', 'CmdOrCtrl+F'),
    item('Zoom in', 'zoom-in', 'zoom-in', 'CmdOrCtrl+Plus'),
    item('Zoom out', 'zoom-out', 'zoom-out', 'CmdOrCtrl+-'),
    item('Actual size', 'zoom-reset', 'zoom-reset', 'CmdOrCtrl+0'),
    { type: 'separator' },
    item('Allowed sign-in sites…', 'sites', 'sites'),
    item('Sign out of GitHub…', 'signout', 'signout'),
  ];
}

/**
 * The menu of a right-click inside the pane.
 * @req FR:reactor/app/pane.toolbar.menu
 * @req FR:reactor/app/link.copy
 */
export function contextMenuTemplate({ canBack, canForward, run, pr = false }: { canBack: boolean; canForward: boolean; run: (c: PaneMenuCommand) => void; pr?: boolean }): Item[] {
  return [
    { label: 'Back', enabled: canBack, click: () => run('back') },
    { label: 'Forward', enabled: canForward, click: () => run('forward') },
    { label: 'Reload', click: () => run('reload') },
    { type: 'separator' },
    { label: pr ? 'Copy GitHub link' : 'Copy link', click: () => run('copy') },
    ...(pr ? [{ label: 'Copy Reactor link', click: () => run('copy-reactor') }] : []),
    { label: 'Open in browser', click: () => run('browser') },
  ];
}

/**
 * The shortcut of a key pressed in the pane, as a menu command, or null.
 * @req FR:reactor/app/pane.toolbar.menu
 */
export function paneShortcut(i: { key: string; meta: boolean; control: boolean; shift: boolean }, mac: boolean): PaneMenuCommand | null {
  if (!(mac ? i.meta : i.control)) return null;
  const k = i.key.toLowerCase();
  if (i.shift && k === 'c') return 'copy';
  if (i.shift && k === 'o') return 'browser';
  if (!i.shift && k === 'f') return 'find';
  if (!i.shift && k === 'r') return 'reload';
  if (k === '=' || k === '+') return 'zoom-in';
  if (k === '-') return 'zoom-out';
  if (k === '0') return 'zoom-reset';
  return null;
}
