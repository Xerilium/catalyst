import { beforeEach, describe, expect, it, vi } from 'vitest';

// A fake Electron: the view records what the pane does to it, so the test sees a hide and a show, and no reload.
const views: FakeView[] = [];
class FakeView {
  visible = true;
  bounds: unknown;
  loads: string[] = [];
  url = '';
  webContents = {
    on: () => undefined,
    setWindowOpenHandler: () => undefined,
    loadURL: (u: string) => { this.loads.push(u); this.url = u; return Promise.resolve(); },
    getURL: () => this.url,
    getTitle: () => '',
    isLoading: () => false,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    reload: vi.fn(),
  };
  constructor() { views.push(this); }
  setVisible(v: boolean) { this.visible = v; }
  setBounds(b: unknown) { this.bounds = b; }
}
vi.mock('electron', () => {
  const ses = { setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined, on: () => undefined, webRequest: { onBeforeRequest: () => undefined } };
  return { app: {}, BrowserWindow: class {}, clipboard: {}, dialog: {}, Menu: {}, nativeImage: {}, shell: {}, WebContentsView: FakeView, session: { fromPartition: () => ses } };
});

const { createPane } = await import('../electron/paneview');
const win = () => ({ on: () => undefined, isDestroyed: () => false, contentView: { addChildView: () => undefined }, webContents: { getZoomFactor: () => 1 } }) as never;
const URL1 = 'https://github.com/acme/app/pull/1';

describe('pane view layer', () => {
  beforeEach(() => { views.length = 0; });
  /**
   * A layer only hides the view. The view comes back in its place with the same page, so its address, history, and scroll stay.
   * @req FR:reactor/app/pane.layer
   * @req FR:reactor/app/pane.layer.flyout
   */
  it('hides the view for a layer and shows the same page again, with no reload', () => {
    const p = createPane(win(), () => undefined);
    p.load(URL1);
    const box = { x: 720, y: 40, width: 700, height: 600 };
    p.run({ type: 'bounds', bounds: box });
    const v = views[0]!;
    expect(v.visible).toBe(true);
    p.run({ type: 'bounds', bounds: null });
    expect(v.visible).toBe(false);
    p.run({ type: 'bounds', bounds: box });
    expect(views).toHaveLength(1);
    expect(v.visible).toBe(true);
    expect(v.bounds).toEqual(box);
    expect(v.loads).toEqual([URL1]);
    expect(v.webContents.reload).not.toHaveBeenCalled();
  });
});
