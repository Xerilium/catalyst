/**
 * The bridge. The page can open a link, command the pane, hear the pane, hear the menu, and open the about panel and the menu; the main process decides.
 */
import { contextBridge, ipcRenderer } from 'electron';

/**
 * What the page sees as `window.reactor`: `platform`, `open(url)`, `pane(command)`, `onPane(listener)`, `onCommand(listener)`, `fullscreen()`, `onFullscreen(listener)`, `onLink(listener)`, `version`, `about()`, `menu()`, `confirm(options)`, and `setTheme(theme)`.
 * @req FR:reactor/app/host.bridge
 * @req FR:reactor/app/native.keys
 */
const bridge = {
  platform: process.platform,
  version: ipcRenderer.sendSync('reactor:version') as string,
  about: () => ipcRenderer.invoke('reactor:about'),
  confirm: (options: { message: string; detail?: string; confirm: string; cancel: string }): Promise<boolean> => ipcRenderer.invoke('reactor:confirm', options),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('reactor:pick-folder'),
  setTheme: (theme: 'system' | 'light' | 'dark') => ipcRenderer.invoke('reactor:theme', theme),
  menu: () => ipcRenderer.invoke('reactor:menu'),
  fullscreen: (): Promise<boolean> => ipcRenderer.invoke('reactor:fullscreen'),
  onFullscreen: (listener: (on: boolean) => void) => {
    const on = (_e: unknown, value: boolean) => listener(value);
    ipcRenderer.on('reactor:fullscreen', on);
    return () => { ipcRenderer.removeListener('reactor:fullscreen', on); };
  },
  onCommand: (listener: (command: 'settings' | 'scope' | 'shortcuts' | 'refresh' | 'nav' | 'nav-size') => void) => {
    const on = (_e: unknown, command: 'settings' | 'scope' | 'shortcuts' | 'refresh' | 'nav' | 'nav-size') => listener(command);
    ipcRenderer.on('reactor:command', on);
    return () => { ipcRenderer.removeListener('reactor:command', on); };
  },
  /** The PR of a `reactor://` link. To listen says the board is ready for one. @req FR:reactor/app/link.wait */
  onLink: (listener: (link: unknown) => void) => {
    const on = (_e: unknown, link: unknown) => listener(link);
    ipcRenderer.on('reactor:link', on);
    ipcRenderer.send('reactor:link-ready');
    return () => { ipcRenderer.removeListener('reactor:link', on); };
  },
  /** Tells the page the instant the owner chooses Quit, before the host answers. @req FR:reactor/sweep-driver/quit.local */
  onQuitting: (listener: () => void) => {
    const on = () => listener();
    ipcRenderer.on('reactor:quitting', on);
    return () => { ipcRenderer.removeListener('reactor:quitting', on); };
  },
  /** The one plain line of what the quit does or waits for; it shows under Quitting until the app closes. @req NFR:reactor/sweep-driver/perf.quit */
  onQuitStatus: (listener: (text: string) => void) => {
    const on = (_e: unknown, text: unknown) => { if (typeof text === 'string') listener(text); };
    ipcRenderer.on('reactor:quit-status', on);
    return () => { ipcRenderer.removeListener('reactor:quit-status', on); };
  },
  open: (url: string, options?: { external?: boolean; server?: string; plain?: boolean }) => ipcRenderer.invoke('reactor:open', url, options),
  pane: (command: unknown) => ipcRenderer.invoke('reactor:pane', command),
  onPane: (listener: (event: unknown) => void) => {
    const on = (_e: unknown, event: unknown) => listener(event);
    ipcRenderer.on('reactor:pane', on);
    return () => { ipcRenderer.removeListener('reactor:pane', on); };
  },
};

contextBridge.exposeInMainWorld('reactor', bridge);
