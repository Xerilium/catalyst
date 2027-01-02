/**
 * Throwaway check of the real createPane in real Electron: a menu of the page must show above the pane view once the page asks for a cover.
 * It bundles electron/paneview.ts, runs createPane on a BrowserWindow, and serves the pane page from memory for every https request of the pane session, so no network and no GitHub is touched.
 * The page shows the markup of the PR action menu (the Fluent menu popover with the icon command row) over the slot of the pane.
 * The harness takes a screen capture of the window, which sees what the OS composites, and samples the menu with the view visible and after the cover.
 * It needs Screen Recording permission for the app that runs it; a temp userData folder; never the real app or its data.
 * Run: node_modules/.bin/electron tests-electron/pane-cover-harness.cjs
 * @req FR:reactor/app/pane.cover
 */
const { app, BrowserWindow, nativeImage, session } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'reactor-pane-harness-')));
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'reactor-pane-bundle-'));
require('esbuild').buildSync({ entryPoints: [path.join(__dirname, '../electron/paneview.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: path.join(OUT, 'paneview.cjs'), logLevel: 'error' });
const { createPane } = require(path.join(OUT, 'paneview.cjs'));

const MENU = '<div class="fui-MenuPopover rx-menu rx-cbar-menu" role="menu" style="position:absolute;left:150px;top:36px;width:220px;height:170px;background:rgb(0,0,255);color:white"><div role="group" class="rx-cbar">Refresh Review Message Pin</div><div role="menuitem">Sweep</div><div role="menuitem">Review</div><div role="menuitem">Loop</div></div>';
const PAGE = 'data:text/html,' + encodeURIComponent('<body style="margin:0;background:white">' + MENU + '</body>');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 560, height: 420, show: true, x: 0, y: 0 });
  await win.loadURL(PAGE);
  const logs = [];
  const pane = createPane(win, () => undefined, (e, f) => logs.push([e, f]));
  // The pane session answers every https request from memory.
  session.fromPartition('persist:github').protocol.handle('https', () => new Response('<body style="margin:0;background:rgb(255,0,0)"></body>', { headers: { 'content-type': 'text/html' } }));
  pane.load('https://github.com/acme/app/pull/1');
  pane.run({ type: 'bounds', bounds: { x: 0, y: 30, width: 560, height: 390 } });
  await sleep(1500);
  const [wx, wy] = win.getPosition();
  const shot = (name) => { const f = path.join(os.tmpdir(), name); execFileSync('screencapture', ['-x', '-R', `${wx},${wy},560,420`, f]); const img = nativeImage.createFromPath(f); const k = img.getSize().width / 560; const b = img.toBitmap(); const i = (Math.round((100 + 28) * k) * img.getSize().width + Math.round(250 * k)) * 4; return [b[i + 2], b[i + 1], b[i]]; };
  win.focus(); await sleep(400);
  const before = shot('pane-before.png');
  const t0 = Date.now();
  pane.run({ type: 'cover', on: true, reason: '[role="menu"]' });
  await sleep(120);
  const after = shot('pane-after.png');
  await sleep(300);
  pane.run({ type: 'cover', on: false });
  await sleep(300);
  const back = shot('pane-back.png');
  console.log(JSON.stringify({ viewOverMenu: before, afterCover: after, afterUncover: back, hideMs: Date.now() - t0, logs: logs.map(([e, f]) => [e, f && { on: f.on, reason: f.reason, fresh: f.fresh, visibleAfter: f.visibleAfter }]) }));
  const ok = after[2] > 200 && after[0] < 60;
  console.log(before[0] > 200 ? 'CONFIRMED: the pane view paints over the menu before the cover' : 'NOTE: the view did not cover the menu in this capture');
  console.log(ok ? 'PASS: the menu shows over the pane once the cover is on' : 'FAIL: the menu is still covered, or the screen capture is blocked');
  console.log(back[0] > 200 ? 'PASS: the pane view comes back when the cover ends' : 'FAIL: the pane view did not come back');
  app.exit(ok && back[0] > 200 ? 0 : 1);
});
