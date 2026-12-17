/**
 * The pane's native menus. Pure, so a test can hold them without Electron.
 */
import type { MenuItemConstructorOptions } from 'electron';

export type PaneMenuCommand = 'copy' | 'browser' | 'find' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'sites' | 'signout' | 'back' | 'forward' | 'reload';
type Item = Omit<MenuItemConstructorOptions, 'click'> & { click?: () => void };

/**
 * The More menu of the pane toolbar, with its shortcuts.
 * @req FR:reactor/app/pane.toolbar.menu
 * @req FR:reactor/app/pane.toolbar.menu.native
 */
export function paneMenuTemplate({ run }: { run: (c: PaneMenuCommand) => void }): Item[] {
  const item = (label: string, command: PaneMenuCommand, accelerator?: string): Item => ({ label, click: () => run(command), ...(accelerator ? { accelerator, registerAccelerator: false } : {}) });
  return [
    item('Copy link', 'copy', 'CmdOrCtrl+Shift+C'),
    item('Open in browser', 'browser', 'CmdOrCtrl+Shift+O'),
    { type: 'separator' },
    item('Find in page…', 'find', 'CmdOrCtrl+F'),
    item('Zoom in', 'zoom-in', 'CmdOrCtrl+Plus'),
    item('Zoom out', 'zoom-out', 'CmdOrCtrl+-'),
    item('Actual size', 'zoom-reset', 'CmdOrCtrl+0'),
    { type: 'separator' },
    item('Allowed sign-in sites…', 'sites'),
    item('Sign out of GitHub…', 'signout'),
  ];
}

/**
 * The menu of a right-click inside the pane.
 * @req FR:reactor/app/pane.toolbar.menu
 */
export function contextMenuTemplate({ canBack, canForward, run }: { canBack: boolean; canForward: boolean; run: (c: PaneMenuCommand) => void }): Item[] {
  return [
    { label: 'Back', enabled: canBack, click: () => run('back') },
    { label: 'Forward', enabled: canForward, click: () => run('forward') },
    { label: 'Reload', click: () => run('reload') },
    { type: 'separator' },
    { label: 'Copy link', click: () => run('copy') },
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
  if (k === '=' || k === '+') return 'zoom-in';
  if (k === '-') return 'zoom-out';
  if (k === '0') return 'zoom-reset';
  return null;
}
