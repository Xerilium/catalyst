/**
 * The bridge: one call. The page can ask to open a PR link; the main process decides.
 */
import { contextBridge, ipcRenderer } from 'electron';

/**
 * What the page sees as `window.reactor`: `open(url)` and nothing else.
 * @req FR:reactor/app/open.bridge
 */
const bridge = { open: (url: string) => ipcRenderer.invoke('reactor:open', url) };

contextBridge.exposeInMainWorld('reactor', bridge);
