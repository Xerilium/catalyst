/**
 * The bridge: three calls. The page can open a link or command the pane, and hear the pane; the main process decides.
 */
import { contextBridge, ipcRenderer } from 'electron';

/**
 * What the page sees as `window.reactor`: `open(url)`, `pane(command)`, and `onPane(listener)`.
 * @req FR:reactor/app/host.bridge
 */
const bridge = {
  open: (url: string, options?: { external?: boolean }) => ipcRenderer.invoke('reactor:open', url, options),
  pane: (command: unknown) => ipcRenderer.invoke('reactor:pane', command),
  onPane: (listener: (event: unknown) => void) => {
    const on = (_e: unknown, event: unknown) => listener(event);
    ipcRenderer.on('reactor:pane', on);
    return () => { ipcRenderer.removeListener('reactor:pane', on); };
  },
};

contextBridge.exposeInMainWorld('reactor', bridge);
