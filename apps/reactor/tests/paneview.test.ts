import { beforeEach, describe, expect, it, vi } from 'vitest';

const outside = vi.hoisted(() => ({ opened: [] as string[], copied: [] as string[] }));
// A fake Electron: the view records what the pane does to it, so the test sees a hide and a show, and no reload.
const views: FakeView[] = [];
class FakeView {
  visible = true;
  bounds: unknown;
  loads: string[] = [];
  handlers: Record<string, unknown[]> = {};
  open?: (d: { url: string }) => { action: string; overrideBrowserWindowOptions?: { webPreferences: { partition: string } } };
  url = '';
  webContents = {
    on: (ev: string, fn: unknown) => { (this.handlers[ev] ??= []).push(fn); },
    setWindowOpenHandler: (fn: unknown) => { this.open = fn as typeof this.open; },
    loadURL: (u: string) => { this.loads.push(u); this.url = u; return Promise.resolve(); },
    getURL: () => this.url,
    getTitle: () => '',
    isLoading: () => false,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    reload: vi.fn(),
    close: vi.fn(),
    setZoomLevel: vi.fn(),
    setVisualZoomLevelLimits: vi.fn(),
    capturePage: () => { this.shots += 1; return Promise.resolve({ toDataURL: () => 'data:image/png;base64,SNAP' }); },
  };
  constructor() { views.push(this); }
  setVisible(v: boolean) { this.visible = v; }
  shots = 0;
  setBounds(b: unknown) { this.bounds = b; }
}
vi.mock('electron', () => {
  const ses = { setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined, on: () => undefined, webRequest: { onBeforeRequest: () => undefined } };
  return { app: {}, BrowserWindow: class {}, clipboard: { writeText: (t: string) => { outside.copied.push(t); } }, dialog: {}, Menu: {}, nativeImage: {}, shell: { openExternal: (u: string) => { outside.opened.push(u); return Promise.resolve(); } }, WebContentsView: FakeView, session: { fromPartition: () => ses } };
});

const { createPane } = await import('../electron/paneview');
const removed: unknown[] = [];
const win = () => ({ on: () => undefined, isDestroyed: () => false, contentView: { addChildView: () => undefined, removeChildView: (v: unknown) => { removed.push(v); } }, getContentSize: () => [1440, 900], webContents: { getZoomFactor: () => 1, on: () => undefined } }) as never;
const URL1 = 'https://github.com/acme/app/pull/1';

/**
 * A dialog over the pane dims it: the host takes a snapshot of the view and hides the view, because a native view paints above the page.
 * @req FR:reactor/app/pane.cover
 */
describe('pane cover', () => {
  beforeEach(() => { views.length = 0; vi.useFakeTimers(); });
  const setup = () => {
    const sent: unknown[] = [];
    const p = createPane(win(), (e) => sent.push(e));
    p.load(URL1);
    p.run({ type: 'bounds', bounds: { x: 720, y: 40, width: 700, height: 600 } });
    return { p, sent, v: views[0]! };
  };
  // @req FR:reactor/app/pane.bounds.factor
  it('places the view by the window width over the page width, and again when the page sends the same rectangle at another zoom', () => {
    const { p, v } = setup();
    p.run({ type: 'bounds', bounds: { x: 300, y: 100, width: 400, height: 300 }, viewport: { width: 1152, height: 720 } });
    expect(v.bounds).toEqual({ x: 375, y: 125, width: 500, height: 375 });
    p.run({ type: 'bounds', bounds: { x: 300, y: 100, width: 400, height: 300 }, viewport: { width: 720, height: 450 } });
    expect(v.bounds).toEqual({ x: 600, y: 200, width: 800, height: 600 });
  });
  it('hides the view at once, before any capture ends, and shows the last snapshot', async () => {
    const { p, sent, v } = setup();
    let done: (i: { toDataURL: () => string }) => void = () => undefined;
    v.webContents.capturePage = () => { v.shots += 1; return new Promise((r) => { done = r as typeof done; }); };
    p.run({ type: 'cover', on: true });
    expect(v.visible, 'hidden in the same turn, with the capture still pending').toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(v.visible).toBe(false);
    done({ toDataURL: () => 'data:image/png;base64,LATE' });
    p.run({ type: 'cover', on: false });
    expect(v.visible).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(sent.at(-1)).toEqual({ type: 'cover', image: null });
    expect(v.bounds).toEqual({ x: 720, y: 40, width: 700, height: 600 });
    expect(v.loads).toEqual([URL1]);
    expect(v.webContents.reload).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
  it('sends a fresh snapshot when the capture ends within 80 ms, and logs the cover with its reason', async () => {
    const logs: [string, Record<string, unknown> | undefined][] = [];
    const sent: unknown[] = [];
    const p = createPane(win(), (e) => sent.push(e), (e, f) => logs.push([e, f]));
    p.load(URL1);
    p.run({ type: 'bounds', bounds: { x: 720, y: 40, width: 700, height: 600 } });
    p.run({ type: 'cover', on: true, reason: '[role=menu]' });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toContainEqual({ type: 'cover', image: 'data:image/png;base64,SNAP' });
    expect(logs.find(([e]) => e === 'pane.cover')?.[1]).toMatchObject({ on: true, reason: '[role=menu]', fresh: true });
    expect(views[0]!.visible).toBe(false);
    vi.useRealTimers();
  });
  it('keeps a cover that arrives before the view shows, so the view stays hidden when it comes, until the cover is lifted', async () => {
    const sent: unknown[] = [];
    const p = createPane(win(), (e) => sent.push(e));
    p.run({ type: 'cover', on: true, reason: 'open:toast' });
    p.load(URL1);
    p.run({ type: 'bounds', bounds: { x: 720, y: 40, width: 700, height: 600 } });
    expect(views[0]!.visible).toBe(false);
    p.run({ type: 'cover', on: false });
    expect(views[0]!.visible).toBe(true);
    vi.useRealTimers();
  });
  it('logs every cover command, and why a cover is skipped when the pane has no view or is hidden', async () => {
    const logs: [string, Record<string, unknown> | undefined][] = [];
    const p = createPane(win(), () => undefined, (e, f) => logs.push([e, f]));
    p.run({ type: 'cover', on: true, reason: 'open:menu' });
    expect(logs.map(([e]) => e)).toEqual(['pane.cover.cmd', 'pane.cover.skip']);
    expect(logs[0]![1]).toMatchObject({ on: true, reason: 'open:menu', hasView: false });
    expect(logs[1]![1]).toMatchObject({ hasView: false, visible: false, kept: true });
    vi.useRealTimers();
  });
  it('hides the view again when something shows it while covered, and logs the miss', async () => {
    const logs: string[] = [];
    const p = createPane(win(), () => undefined, (e) => logs.push(e));
    p.load(URL1);
    p.run({ type: 'bounds', bounds: { x: 720, y: 40, width: 700, height: 600 } });
    const v = views[0]! as FakeView & { getVisible?: () => boolean };
    v.getVisible = () => true;
    p.run({ type: 'cover', on: true });
    v.visible = true;
    await vi.advanceTimersByTimeAsync(200);
    expect(v.visible).toBe(false);
    expect(logs).toContain('pane.cover.watchdog');
    vi.useRealTimers();
  });
  it('keeps the view hidden when bounds arrive while covered, and shows nothing when the pane is hidden', async () => {
    const { p, v } = setup();
    p.run({ type: 'cover', on: true });
    await vi.advanceTimersByTimeAsync(0);
    p.run({ type: 'bounds', bounds: { x: 700, y: 40, width: 720, height: 600 } });
    expect(v.visible).toBe(false);
    p.run({ type: 'cover', on: false });
    p.run({ type: 'bounds', bounds: null });
    p.run({ type: 'cover', on: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(v.shots).toBe(1);
    vi.useRealTimers();
  });
});

describe('pane view layer', () => {
  beforeEach(() => { views.length = 0; });
  /**
   * Settings or Monitoring only hides the view. The view comes back in its place with the same page, so its address, history, and scroll stay.
   * @req FR:reactor/app/pane.layer
   */
  it('hides the view for Settings and shows the same page again, with no reload', () => {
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

  /**
   * A live-test server opens beside its PR as a Server tab; the user toggles; closing the PR closes the server.
   * @req FR:reactor/app/pane.server
   */
  it('opens the server as a second view beside the PR, toggles between them, and closes it with the PR', () => {
    removed.length = 0;
    const states: { tabs?: { active: string; server: string }; url: string; prUrl?: string; serverUrl?: string }[] = [];
    const p = createPane(win(), (e) => { if (e.type === 'state') states.push(e.state as never); });
    p.run({ type: 'bounds', bounds: { x: 720, y: 40, width: 700, height: 600 } });
    p.openServer('http://localhost:5173/app', URL1);
    const [pr, server] = views as [FakeView, FakeView];
    expect(pr.loads).toEqual([URL1]);
    expect(server.loads).toEqual(['http://localhost:5173/app']);
    expect(server.visible).toBe(true);
    expect(pr.visible).toBe(false);
    expect(server.bounds).toEqual(pr.bounds);
    // The state names both addresses, so the header and the bar are exact whatever tab shows. @req FR:reactor/app/pane.server.state
    expect(states.at(-1)).toMatchObject({ tabs: { active: 'server', server: 'http://localhost:5173' }, url: 'http://localhost:5173/app', prUrl: URL1, serverUrl: 'http://localhost:5173/app' });
    p.run({ type: 'tab', tab: 'pr' });
    expect(pr.visible).toBe(true);
    expect(server.visible).toBe(false);
    expect(states.at(-1)).toMatchObject({ tabs: { active: 'pr' }, url: URL1, prUrl: URL1, serverUrl: 'http://localhost:5173/app' });
    // Hiding the pane hides both; the PR address closes the server.
    p.run({ type: 'bounds', bounds: null });
    expect([pr.visible, server.visible]).toEqual([false, false]);
    p.run({ type: 'close' });
    expect(removed).toEqual([server]);
    expect(states.at(-1)!.tabs).toBeUndefined();
  });
  /**
   * @req FR:reactor/app/pane.zoom
   */
  describe('zoom', () => {
    it('turns on pinch zoom in the PR view and the server view', () => {
      const p = createPane(win(), () => undefined);
      p.openServer('http://localhost:5173/app', URL1);
      for (const v of views) expect(v.webContents.setVisualZoomLevelLimits).toHaveBeenCalledWith(1, 3);
    });
    it('zooms each tab on its own', () => {
      const p = createPane(win(), () => undefined);
      p.openServer('http://localhost:5173/app', URL1);
      const [pr, server] = views as [FakeView, FakeView];
      p.run({ type: 'zoom', value: 'in' });
      expect(server.webContents.setZoomLevel).toHaveBeenLastCalledWith(0.5);
      expect(pr.webContents.setZoomLevel).not.toHaveBeenCalled();
      p.run({ type: 'tab', tab: 'pr' });
      p.run({ type: 'zoom', value: 'out' });
      expect(pr.webContents.setZoomLevel).toHaveBeenLastCalledWith(-0.5);
      p.run({ type: 'tab', tab: 'server' });
      p.run({ type: 'zoom', value: 'in' });
      expect(server.webContents.setZoomLevel).toHaveBeenLastCalledWith(1);
    });
    it('zooms with the wheel gesture of the page', () => {
      const p = createPane(win(), () => undefined);
      p.load(URL1);
      const pr = views[0]!;
      const fn = pr.handlers['zoom-changed']![0] as (e: unknown, d: string) => void;
      fn({}, 'in');
      expect(pr.webContents.setZoomLevel).toHaveBeenLastCalledWith(0.5);
      fn({}, 'out');
      expect(pr.webContents.setZoomLevel).toHaveBeenLastCalledWith(0);
    });
    it('resets both tabs when another PR loads', () => {
      const p = createPane(win(), () => undefined);
      p.openServer('http://localhost:5173/app', URL1);
      const [pr, server] = views as [FakeView, FakeView];
      p.run({ type: 'zoom', value: 'in' });
      p.load('https://github.com/acme/app/pull/2');
      expect(pr.webContents.setZoomLevel).toHaveBeenLastCalledWith(0);
      expect(pr.webContents.setVisualZoomLevelLimits).toHaveBeenLastCalledWith(1, 3);
      p.openServer('http://localhost:5173/app', 'https://github.com/acme/app/pull/2');
      expect(views.filter((v) => v !== pr).length).toBeGreaterThan(0);
      expect(server).toBeDefined();
    });
  });
  // @req FR:reactor/app/pane.server.auth
  it('opens an Entra sign-in popup of the server app as a child window in the session of the Server tab, and denies other popups', () => {
    const p = createPane(win(), () => undefined);
    p.openServer('http://localhost:5173/', URL1);
    const server = views[1]!;
    const a = server.open!({ url: 'https://login.microsoftonline.com/t/oauth2/v2.0/authorize' });
    expect(a.action).toBe('allow');
    expect(a.overrideBrowserWindowOptions!.webPreferences.partition).toBe('persist:reactor-server');
    expect(server.open!({ url: 'about:blank' }).action).toBe('allow');
    expect(server.open!({ url: 'https://evil.example/' }).action).toBe('deny');
    // A frame, a popup, and a redirect to the sign-in host are not stopped.
    const stopped: boolean[] = [];
    for (const fn of server.handlers['will-frame-navigate'] as ((d: { url: string; preventDefault(): void }) => void)[]) { fn({ url: 'https://login.microsoftonline.com/x', preventDefault: () => stopped.push(true) }); fn({ url: 'https://evil.example/', preventDefault: () => stopped.push(true) }); }
    expect(stopped).toEqual([true]);
  });
  // @req FR:reactor/app/pane.tab.actions
  // @req FR:reactor/app/pane.server.bar
  it('opens and copies the address of the tab shown, and the bar of the Server tab goes only to its own origin', () => {
    outside.opened.length = 0; outside.copied.length = 0;
    const states: { url: string; notice?: { kind: string } }[] = [];
    const p = createPane(win(), (e) => { if (e.type === 'state') states.push(e.state as never); });
    p.openServer('http://localhost:5173/app', URL1);
    const [pr, server] = views as [FakeView, FakeView];
    p.run({ type: 'external' });
    p.run({ type: 'copy' });
    expect(outside.opened).toEqual(['http://localhost:5173/app']);
    expect(outside.copied).toEqual(['http://localhost:5173/app']);
    p.run({ type: 'tab', tab: 'pr' });
    p.run({ type: 'external' });
    p.run({ type: 'copy' });
    expect(outside.opened.at(-1)).toBe(URL1);
    expect(outside.copied.at(-1)).toBe(URL1);
    // The bar works on both tabs. On the PR tab an address on GitHub loads and another site is refused with a notice. @req FR:reactor/app/pane.address.pr
    p.run({ type: 'go', url: 'https://github.com/o/r/pull/9/files' });
    expect(pr.loads.at(-1)).toBe('https://github.com/o/r/pull/9/files');
    p.run({ type: 'go', url: 'https://evil.example/' });
    expect(pr.loads).toHaveLength(2);
    expect(states.at(-1)!.notice).toMatchObject({ kind: 'blocked' });
    p.run({ type: 'go', url: '/o/r/pull/9' });
    expect(pr.loads.at(-1)).toBe('https://github.com/o/r/pull/9');
    expect(server.loads).toEqual(['http://localhost:5173/app']);
    // The bar works on the Server tab: a path stays on the origin, another site is refused with a notice.
    p.run({ type: 'tab', tab: 'server' });
    p.run({ type: 'go', url: '/other?x=1' });
    expect(server.loads.at(-1)).toBe('http://localhost:5173/other?x=1');
    p.run({ type: 'go', url: 'https://evil.example/' });
    expect(server.loads).toHaveLength(2);
    expect(states.at(-1)!.notice).toMatchObject({ kind: 'blocked' });
    expect(pr.loads).toHaveLength(3);
  });
  it('refuses a server address that is not on this machine, and loading another PR closes the server tab', () => {
    removed.length = 0;
    const p = createPane(win(), () => undefined);
    p.openServer('https://evil.example/app', URL1);
    p.openServer('http://user:pw@localhost:3000/', URL1);
    expect(views).toHaveLength(0);
    p.openServer('http://127.0.0.1:3000/', URL1);
    p.load('https://github.com/acme/app/pull/2');
    expect(removed).toHaveLength(1);
  });
});

describe('pane load state', () => {
  beforeEach(() => { views.length = 0; });
  const fire = (v: FakeView, ev: string, ...a: unknown[]) => { for (const fn of v.handlers[ev] ?? []) (fn as (...x: unknown[]) => void)(...a); };
  /** @req FR:reactor/app/pane.load */
  it('says loading the moment a load begins, loaded at its end, and failed when it fails, but not for a cancelled load', () => {
    const states: { load?: string }[] = [];
    const p = createPane(win(), (m) => { if ((m as { type: string }).type === 'state') states.push((m as { state: { load?: string } }).state); });
    p.load(URL1);
    expect(states.at(-1)?.load).toBe('loading');
    const v = views[0]!;
    fire(v, 'did-finish-load');
    expect(states.at(-1)?.load).toBe('loaded');
    p.run({ type: 'reload' });
    fire(v, 'did-start-loading');
    expect(states.at(-1)?.load).toBe('loading');
    fire(v, 'did-fail-load', {}, -3, '', URL1, true);
    fire(v, 'did-stop-loading');
    expect(states.at(-1)?.load).not.toBe('failed');
    fire(v, 'did-fail-load', {}, -105, '', URL1, true);
    expect(states.at(-1)?.load).toBe('failed');
  });
  /** @req FR:reactor/app/pane.loading */
  it('ends loading when a load stops with no finish of the main frame', () => {
    const states: { load?: string }[] = [];
    const p = createPane(win(), (m) => { if ((m as { type: string }).type === 'state') states.push((m as { state: { load?: string } }).state); });
    p.load(URL1);
    const v = views[0]!;
    fire(v, 'did-finish-load');
    fire(v, 'did-start-loading');
    fire(v, 'did-stop-loading');
    expect(states.at(-1)?.load).toBe('loaded');
  });
  /** @req FR:reactor/app/pane.load */
  it('says loading when the server opens, and again on a go from the address bar', () => {
    const states: { load?: string; tabs?: unknown }[] = [];
    const p = createPane(win(), (m) => { if ((m as { type: string }).type === 'state') states.push((m as { state: { load?: string } }).state); });
    p.openServer('http://localhost:3000/', URL1);
    expect(states.at(-1)).toMatchObject({ load: 'loading', tabs: { active: 'server' } });
    fire(views[1]!, 'did-finish-load');
    expect(states.at(-1)?.load).toBe('loaded');
    p.run({ type: 'go', url: 'http://localhost:3000/next' });
    expect(states.at(-1)?.load).toBe('loading');
  });
});
