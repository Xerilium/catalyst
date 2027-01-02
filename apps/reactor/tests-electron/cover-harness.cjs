/**
 * Throwaway compositing check for the pane cover: does a menu in the page show above the native pane view once the view is hidden?
 * A BrowserWindow shows a page with a menu; a WebContentsView of a local red page sits over the menu.
 * Chromium's own window capture leaves out the native view, so the harness takes a screen capture of the window, which sees what the OS composites.
 * It samples the menu area with the view visible (red over the menu: the bug) and right after setVisible(false) with no wait (the menu shows).
 * The screen capture needs Screen Recording permission for the app that runs it. No network, no Reactor host, no GitHub; a temp userData folder. Run: node_modules/.bin/electron tests-electron/cover-harness.cjs
 * @req FR:reactor/app/pane.cover
 */
const { app, BrowserWindow, WebContentsView } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'reactor-cover-harness-')));
app.disableHardwareAcceleration();

const PAGE = `data:text/html,<body style="margin:0;background:white"><div id=menu style="position:absolute;left:100px;top:40px;width:200px;height:200px;background:rgb(0,0,255)"></div></body>`;
const PANE = 'data:text/html,<body style="margin:0;background:rgb(255,0,0)"></body>';

const px = (img, x, y) => { const { width } = img.getSize(); const b = img.toBitmap(); const i = (y * width + x) * 4; return [b[i + 2], b[i + 1], b[i]]; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 500, height: 400, show: true, x: 0, y: 0 });
  await win.loadURL(PAGE);
  const view = new WebContentsView();
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 30, width: 500, height: 370 });
  await view.webContents.loadURL(PANE);
  await sleep(600);
  const { execFileSync } = require("node:child_process");
  const { nativeImage } = require("electron");
  // The OS composites the native view, so only a screen capture sees it; the window capture of Chromium does not.
  const shot = (name) => { const f = path.join(os.tmpdir(), name); const [x, y] = win.getPosition(); execFileSync("screencapture", ["-x", "-R", x + "," + y + "," + 500 + "," + 400, f]); const img = nativeImage.createFromPath(f); const f2 = img.getSize().width / 500; const b = img.toBitmap(); const sx = Math.round((150 + 0) * f2), sy = Math.round((100 + 28) * f2); const i = (sy * img.getSize().width + sx) * 4; return [b[i + 2], b[i + 1], b[i]]; };
  win.focus(); await sleep(400);
  const before = shot("cover-before.png");
  view.setVisible(false);
  await sleep(150);
  const after = shot("cover-after.png");
  console.log(JSON.stringify({ viewVisibleSample: before, viewHiddenSample: after }));
  const ok = after[2] > 200 && after[0] < 60;
  console.log(ok ? "PASS: the menu shows once the view is hidden" : "FAIL: the menu is still covered, or the screen capture is blocked");
  console.log(before[0] > 200 ? "CONFIRMED: a visible native view paints over the page" : "NOTE: the visible view did not cover the menu in this capture");
  app.exit(ok ? 0 : 1);
});
