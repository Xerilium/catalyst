import { describe, expect, it, vi } from 'vitest';

const on = vi.fn();
const session = { on, setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined, setDevicePermissionHandler: () => undefined };
vi.mock('electron', () => {
  let n = 0;
  return {
    WebContentsView: class {
      webContents = { id: ++n, session, on: () => undefined, setWindowOpenHandler: () => undefined, stop: () => undefined, loadURL: async () => undefined, executeJavaScript: async () => 'text', getURL: () => 'https://a.example/', isDestroyed: () => false, close: () => undefined };
    },
    BrowserWindow: class {}, Menu: {}, shell: {}, app: {}, clipboard: {}, ipcMain: {}, nativeTheme: {}, session: {}, screen: {},
  };
});

describe('the hidden page view', () => {
  // @req FR:reactor/chat/tori.web.view
  it('adds one download listener to the shared session, however many pages it reads', async () => {
    const { createPageReader } = await import('../electron/webread');
    const load = createPageReader();
    for (let i = 0; i < 3; i++) await load('https://a.example/', () => true);
    expect(on.mock.calls.filter((c) => c[0] === 'will-download')).toHaveLength(1);
  });
});
