/**
 * The bridge. The page can open a link, command the pane, hear the pane, hear the menu, and ask for Settings; the main process decides.
 */
import { contextBridge, ipcRenderer } from 'electron';

/**
 * What the page sees as `window.reactor`: `platform`, `open(url)`, `pane(command)`, `onPane(listener)`, `onCommand(listener)`, `openSettings()`, `about()`, and `menu()`.
 * @req FR:reactor/app/host.bridge
 * @req FR:reactor/app/native.keys
 * @req FR:reactor/board-page/settings.@page.open
 */
const bridge = {
  platform: process.platform,
  openSettings: () => ipcRenderer.invoke('reactor:settings'),
  about: () => ipcRenderer.invoke('reactor:about'),
  menu: () => ipcRenderer.invoke('reactor:menu'),
  onCommand: (listener: (command: 'settings' | 'toggle-sidebar' | 'shortcuts' | 'refresh') => void) => {
    const on = (_e: unknown, command: 'settings' | 'toggle-sidebar' | 'shortcuts' | 'refresh') => listener(command);
    ipcRenderer.on('reactor:command', on);
    return () => { ipcRenderer.removeListener('reactor:command', on); };
  },
  open: (url: string, options?: { external?: boolean }) => ipcRenderer.invoke('reactor:open', url, options),
  pane: (command: unknown) => ipcRenderer.invoke('reactor:pane', command),
  onPane: (listener: (event: unknown) => void) => {
    const on = (_e: unknown, event: unknown) => listener(event);
    ipcRenderer.on('reactor:pane', on);
    return () => { ipcRenderer.removeListener('reactor:pane', on); };
  },
};

contextBridge.exposeInMainWorld('reactor', bridge);
