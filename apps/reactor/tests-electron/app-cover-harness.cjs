/**
 * Throwaway check of the cover in the real renderer, over a real native view, in real Electron.
 * The renderer is the build of this tree, served by the mock web shell; the window has the real preload and the real createPane (bundled from electron/paneview.ts).
 * The pane session answers every https request from memory, so the pane never reaches GitHub. The harness opens a PR from the board, opens every menu of the pane toolbar,
 * and takes a screen capture of the window: the menu must show above the pane view, in the real CommandMenu, not in hand-written markup.
 * Start the shell first, with a temp folder:  (cd apps/reactor && REACTOR_MOCK_RUNNER=1 REACTOR_DIR=$(mktemp -d) PORT=5399 GENESIS_DIR=... pnpm dev)
 * Run: node_modules/.bin/electron tests-electron/app-cover-harness.cjs 'http://127.0.0.1:5399/?k=...'
 * The screen capture needs Screen Recording permission for the app that runs it. A temp userData folder; never the real app or its data.
 * @req FR:reactor/app/pane.cover
 */
const { app, BrowserWindow, ipcMain, nativeImage, session } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const URL_ = process.argv.find((a) => a.startsWith('http'));
if (!URL_) { console.error('Give the address of the mock shell.'); process.exit(2); }
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'reactor-app-harness-')));
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'reactor-app-bundle-'));
require('esbuild').buildSync({ entryPoints: [path.join(__dirname, '../electron/paneview.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: path.join(OUT, 'paneview.cjs'), logLevel: 'error' });
const { createPane } = require(path.join(OUT, 'paneview.cjs'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1300, height: 860, x: 0, y: 40, show: true, webPreferences: { preload: path.join(__dirname, '../dist/electron/preload.cjs'), contextIsolation: true, sandbox: true } });
  const logs = [];
  const pane = createPane(win, (e) => { if (!win.isDestroyed()) win.webContents.send('reactor:pane', e); }, (e, f) => logs.push([e, f]));
  ipcMain.on('reactor:version', (e) => { e.returnValue = '0.0.0'; });
  ipcMain.handle('reactor:open', (_e, url) => { pane.load(url); });
  ipcMain.handle('reactor:pane', (_e, c) => { pane.run(c); });
  session.fromPartition('persist:github').protocol.handle('https', () => new Response('<body style="margin:0;background:rgb(255,0,0)"></body>', { headers: { 'content-type': 'text/html' } }));
  await win.loadURL(URL_);
  const js = (code) => win.webContents.executeJavaScript(code);
  for (let i = 0; i < 60 && !(await js("!!document.querySelector('li a[href*=\"/pull/\"], [data-row] a[href*=\"/pull/\"]')")); i++) await sleep(1500);
  console.log('board text:', JSON.stringify((await js('document.body.innerText')).slice(0, 160)));
  await js("document.querySelector('a[href*=\"/pull/\"]').click()");
  await sleep(3000);
  win.focus();
  const cb = win.getContentBounds();
  const shot = () => { const f = path.join(os.tmpdir(), 'app-cover.png'); execFileSync('screencapture', ['-x', '-R', `${cb.x},${cb.y},${cb.width},${cb.height}`, f]); return nativeImage.createFromPath(f); };
  const px = (img, x, y) => { const k = img.getSize().width / cb.width; const b = img.toBitmap(); const i = (Math.round(y * k) * img.getSize().width + Math.round(x * k)) * 4; return [b[i + 2], b[i + 1], b[i]]; };
  const triggers = await js("[...document.querySelectorAll('.rx-tb [aria-haspopup]')].map((b, i) => (b.setAttribute('data-hx', String(i)), b.getAttribute('aria-label') || b.textContent || 'menu ' + i))");
  const results = [];
  for (let i = 0; i < triggers.length; i++) {
    await js(`document.querySelector('[data-hx="${i}"]').click()`);
    await sleep(700);
    const r = await js("(() => { const m = document.querySelector('.fui-MenuPopover, .fui-PopoverSurface'); if (!m) return null; const b = m.getBoundingClientRect(); const slot = document.querySelector('.rx-slot').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, slotTop: slot.top }; })()");
    if (!r) { results.push({ trigger: triggers[i], opened: false }); continue; }
    const img = shot();
    // A point in the part of the menu that lies over the pane slot, if any, else the middle of the menu.
    const y = Math.max(r.y + 4, Math.min(r.y + r.h - 4, Math.max(r.slotTop + 8, r.y + r.h / 2)));
    const p = px(img, r.x + r.w / 2, y);
    const overSlot = r.y + r.h > r.slotTop + 8;
    results.push({ trigger: triggers[i], opened: true, overSlot, sample: p, covered: p[0] > 200 && p[1] < 90 ? 'pane red over the menu' : 'menu visible' });
    await js("document.activeElement && document.activeElement.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await sleep(500);
  }
  console.log(JSON.stringify({ results, cover: logs.filter(([e]) => e.startsWith('pane.cover')).map(([e, f]) => [e, f && { on: f.on, reason: f.reason, visible: f.visible, hasView: f.hasView }]) }, null, 1));
  // The avatar of the chat, in the real Electron window: sample the pixels of the circle, as the owner sees them.
  await win.loadURL(URL_); await sleep(3500);
  await js("document.querySelector('[data-chat-toggle]')?.click()"); await sleep(2500);
  win.focus();
  const av = await js("(() => { const a = document.querySelector('.rx-av[data-agent]'); if (!a) return null; const r = a.getBoundingClientRect(); const f = a.querySelector('.rx-avf'); return { x: r.left, y: r.top, w: r.width, h: r.height, bg: getComputedStyle(f).backgroundImage, dark: matchMedia('(prefers-color-scheme: dark)').matches }; })()");
  let avatar = { found: false };
  if (av) {
    // The pixels of the renderer itself, so another app in front cannot change them.
    const img = await win.webContents.capturePage();
    const k = img.getSize().width / cb.width; const bmp = img.toBitmap();
    const at = (fx, fy) => { const i = (Math.round((av.y + av.h * fy) * k) * img.getSize().width + Math.round((av.x + av.w * fx) * k)) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i]]; };
    const pts = [[0.5, 0.9], [0.3, 0.88], [0.78, 0.78], [0.2, 0.75], [0.5, 0.1]].map(([fx, fy]) => at(fx, fy));
    const fill = pts.filter(([r, g, b]) => (r + g + b) / 3 < 150);
    const chroma = fill.map(([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b));
    avatar = { found: true, size: av.w, dark: av.dark, bg: av.bg, points: pts, chromatic: fill.length >= 2 && chroma.every((c) => c > 25), mean: fill.map(([r, g, b]) => Math.round((r + g + b) / 3)) };
  }
  console.log("avatar", JSON.stringify(avatar));
  const opened = results.filter((r) => r.opened);
  const bad = opened.filter((r) => r.covered !== 'menu visible');
  const avOk = avatar.found && avatar.chromatic;
  console.log(opened.length === 0 ? 'FAIL: no menu opened' : bad.length ? `FAIL: ${bad.length} menu(s) covered by the pane view` : 'PASS: every menu shows over the pane view');
  console.log(avOk ? 'PASS: the chat avatar is a chromatic gradient on screen' : 'FAIL: the chat avatar is grey or missing');
  app.exit(opened.length && !bad.length && avOk ? 0 : 1);
});
