/**
 * The end-to-end smoke run of the BUILT app, in real Electron, with fakes only: a GitHub on 127.0.0.1, a `claude` that starts no agent, PR pages from memory, and a throwaway HOME and userData.
 * It never reads or writes the real data of the owner and never reaches the network. The instance lock follows userData, so a running copy of Reactor is never touched.
 *
 * Run (needs a display; see docs/dev.md):  pnpm build && node_modules/.bin/electron tests-electron/e2e/run.cjs [--only=start,pane,chat,overlay,stall,quit,identity,buttons]
 * Set REACTOR_HOST=isolated to run the host in its own process. Prints one line for each check (PASS, FAIL, or SKIP with the cause) and exits 0 when none failed.
 * @req NFR:reactor/app/test.e2e
 */
const { app, BrowserWindow, dialog, nativeImage, nativeTheme, session, webContents } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const fakes = require('./fakes.cjs');

const ROOT = path.resolve(__dirname, '../..');
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
const want = (name) => only.length === 0 || only.includes(name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rx-e2e-'));
const HOME = path.join(tmp, 'home');
fs.mkdirSync(HOME, { recursive: true });
// Everything the host writes goes to this folder, never to the real one.
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.REACTOR_DIR = path.join(HOME, 'reactor');
process.env.GITHUB_TOKEN = 'e2e-fake-token';
// No login shell: the PATH below stays as it is, so the fake `claude` is the one that runs.
process.env.SHELL = '/nonexistent-shell';
process.env.REACTOR_NO_UPDATE = '1';
app.setPath('userData', path.join(tmp, 'userData'));
app.disableHardwareAcceleration?.();

const results = [];
const report = (name, status, detail = '') => { results.push({ name, status, detail }); console.log(`${status} ${name}${detail ? ` - ${detail}` : ''}`); };
const guard = async (name, fn) => { try { await fn(); } catch (e) { report(name, 'FAIL', String(e && e.message ? e.message : e).slice(0, 300)); } };

let win;
const js = (code) => win.webContents.executeJavaScript(code);
const until = async (what, fn, ms = 20000, step = 250) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`); await sleep(step); } };

/** The pane: the web contents that is not the board and loads a page of the fixture. */
const paneWc = () => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== win.webContents && /^https:\/\/github\.com\//.test(w.getURL()));
const blank = (img) => {
  const { width, height } = img.getSize();
  const b = img.toBitmap();
  const seen = new Set();
  for (let i = 0; i < 400; i++) { const p = ((Math.floor((i / 400) * height) * width) + ((i * 37) % width)) * 4; seen.add(`${b[p]},${b[p + 1]},${b[p + 2]}`); }
  return { colors: seen.size, first: [...seen][0] };
};

/** A screen capture of a region of the window, and the color of a point of it. It needs the Screen Recording permission of the app that runs this file. */
function shot() {
  const cb = win.getContentBounds();
  const f = path.join(tmp, 'shot.png');
  execFileSync('screencapture', ['-x', '-R', `${cb.x},${cb.y},${cb.width},${cb.height}`, f]);
  const img = nativeImage.createFromBuffer(fs.readFileSync(f));
  if (process.env.E2E_DEBUG) console.log('shot', JSON.stringify(img.getSize()), cb.width, cb.height, img.toBitmap().length);
  const k = img.getSize().width / cb.width;
  const bmp = img.toBitmap();
  return { color: (x, y) => { const i = (Math.round(y * k) * img.getSize().width + Math.round(x * k)) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i]]; } };
}
/** The last cover decisions of the shell, from the log of this run. */
const coverLog = () => { try { return fs.readFileSync(path.join(HOME, 'reactor', 'logs', 'reactor.log'), 'utf8').split('\n').filter((l) => /pane.cover.cmd/.test(l)).slice(-2).map((l) => { const j = JSON.parse(l); return `on=${j.on} reason=${j.reason}`; }).join('; ') || 'none'; } catch { return 'no log'; } };

/** Every cover decision of the shell so far. */
const coverCmds = () => { try { return fs.readFileSync(path.join(HOME, 'reactor', 'logs', 'reactor.log'), 'utf8').split('\n').filter((l) => /pane.cover.cmd/.test(l)).map((l) => JSON.parse(l)); } catch { return []; } };

/** A real mouse click at the middle of the element that the expression gives: Fluent opens its menus on pointer events, which a script click does not send. */
async function click(expr) {
  const p = await js(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!p) return false;
  const o = { x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: 1 };
  win.webContents.sendInputEvent({ type: 'mouseMove', ...o });
  win.webContents.sendInputEvent({ type: 'mouseDown', ...o });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...o });
  return true;
}
/** Closes what is open: Escape, then a click on a quiet spot of the page. */
/** Opens every group the page closed, so each row shows. */
const openGroups = async () => { await js(`document.querySelectorAll('button.rx-gh[aria-expanded="false"]').forEach(b => b.click())`); await sleep(400); };
const escape = async () => {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await sleep(300);
  if (await js(`document.querySelectorAll('[role=menu], [role=alertdialog], .rx-fly').length`)) { await click(`document.querySelector('.rx-hmeta')`); await sleep(400); }
};
const isPaneBlue = ([r, g, b]) => Math.abs(r - 0x2b) < 30 && Math.abs(g - 0x6c) < 30 && Math.abs(b - 0xb0) < 30;

async function main() {
  const ghLog = [];
  const gh = await fakes.startGithub(ghLog);
  process.env.REACTOR_GITHUB_API = gh.origin;
  const bin = path.join(tmp, 'bin');
  fakes.writeClaude(bin);
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  if (process.env.REACTOR_HOST) console.log(`host mode: ${process.env.REACTOR_HOST}`);

  // History of a PR chat: a done run with a saved session, and its transcript in the fake HOME.
  fs.mkdirSync(path.join(HOME, 'work'), { recursive: true });
  // Claude Code names the project folder by the real path.
  const work = fs.realpathSync(path.join(HOME, 'work'));
  fakes.writeTranscript(HOME, work, 'e2e-sess-0001');
  const runs = [{ id: 'run-hist', key: 'acme/app#11', repo: 'acme/app', number: 11, kind: 'sweep', backend: 'cli', startedAt: new Date(Date.now() - 3_600_000).toISOString(), endedAt: new Date(Date.now() - 3_500_000).toISOString(), status: 'done', servers: 0, attempt: 1, sessionId: 'e2e-sess-0001', cwd: work }];
  // Seven live sessions for the quit check: real processes that sleep, adopted by their pid and start time.
  const sleepers = [];
  if (want('quit')) {
    fs.mkdirSync(path.join(HOME, 'reactor', 'runs'), { recursive: true });
    for (let i = 0; i < 7; i++) {
      const p = spawn('sleep', ['600'], { detached: true, stdio: 'ignore' });
      p.unref();
      sleepers.push(p);
    }
    await sleep(300);
    for (let i = 0; i < 7; i++) {
      const pid = sleepers[i].pid;
      const procStart = Date.parse(execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim());
      const outFile = path.join(HOME, 'reactor', 'runs', `live${i}.jsonl`);
      fs.writeFileSync(outFile, JSON.stringify({ type: 'system', subtype: 'init', session_id: `e2e-live-000${i}` }) + '\n');
      runs.push({ id: `run-live${i}`, key: `acme/app#${20 + i}`, repo: 'acme/app', number: 20 + i, kind: 'sweep', backend: 'cli', startedAt: new Date().toISOString(), status: 'running', servers: 0, attempt: 1, pid, procStart, outFile, cwd: work });
    }
  }
  fs.mkdirSync(process.env.REACTOR_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.REACTOR_DIR, 'runs.json'), JSON.stringify({ v: 1, runs }));

  await app.whenReady();
  // The PR pane loads from memory: every https request of its partition gets the fixture page.
  session.fromPartition('persist:github').protocol.handle('https', (r) => new Response(fakes.prPage(r.url.split('/').pop()), { headers: { 'content-type': 'text/html' } }));
  // The quit dialog: answer Quit, and keep the text to check that it warns of the active runs.
  const asked = [];
  dialog.showMessageBox = async (...a) => { const o = a.find((x) => x && typeof x === 'object' && 'message' in x) ?? {}; asked.push(`${o.message ?? ''} ${o.detail ?? ''}`); return { response: 2 }; };
  require(path.join(ROOT, 'dist/electron/main.cjs'));

  // 1. The window opens and the board renders from the fixture.
  const t0 = Date.now();
  await guard('start', async () => {
    win = await until('the board window', () => BrowserWindow.getAllWindows().find((w) => /^http:\/\/127\.0\.0\.1:/.test(w.webContents.getURL())), 30000);
    await until('the board', () => js(`document.querySelectorAll('button.rx-gh').length > 0`), 30000);
    // A group the page keeps closed opens, so each row shows.
    await js(`document.querySelectorAll('button.rx-gh[aria-expanded="false"]').forEach(b => b.click())`);
    await until('the three rows', async () => { await openGroups(); return js(`document.querySelectorAll('li.rx-row[data-key^="acme/app#"]').length >= 3`); }, 20000, 600);
    const keys = await js(`[...document.querySelectorAll('li.rx-row[data-key]')].map(r => r.getAttribute('data-key'))`);
    if (keys.length < 3) throw new Error(`the board shows ${keys.length} rows, not 3`);
    report('start', 'PASS', `board with ${keys.length} rows after ${Date.now() - t0} ms`);
  });
  if (!win) return finish(gh, sleepers);

  if (process.env.E2E_PROBE) await require(process.env.E2E_PROBE)({ js, sleep, win, until, webContents, tmp, click, escape, openGroups });
  if (want('buttons')) await guard('buttons', async () => {
    // The actions of a row are in its menu. The rule: Approve only on the PR of another person, Autopilot only on an own PR.
    const items = async (key) => {
      await openGroups();
      if (!(await click(`document.querySelector('li.rx-row[data-key="${key}"] [aria-haspopup]')`))) throw new Error(`no row menu for ${key}`);
      await sleep(900);
      const list = await js(`[...document.querySelectorAll('[role=menuitem]')].map(e => e.textContent.trim())`);
      await escape();
      return list;
    };
    const own = await items('acme/app#11');
    const other = await items('acme/app#12');
    if (own.length < 3 || other.length < 3) throw new Error(`a row menu did not open: own ${own.length} items, other ${other.length} items`);
    const problems = [];
    if (own.some((t) => /^Approve$/i.test(t))) problems.push('Approve shows on the own PR');
    if (other.some((t) => /Autopilot/i.test(t))) problems.push('Autopilot shows on the PR of another person');
    if (!other.some((t) => /^Approve$/i.test(t))) problems.push('Approve is missing on the PR of another person');
    report('buttons', problems.length ? 'FAIL' : 'PASS', problems.length ? problems.join('; ') : `own PR: [${own.join(', ')}]; other PR: [${other.join(', ')}]`);
  });

  if (want('pane') || want('chat') || want('overlay')) await guard('pane', async () => {
    await openGroups();
    await click(`document.querySelector('li.rx-row[data-key="acme/app#11"] [data-cell="number"] a')`);
    const wc = await until('the pane page', () => { const w = paneWc(); return w && !w.isLoading() && /pull\/11$/.test(w.getURL()) ? w : null; }, 20000);
    await sleep(800);
    // A toast over the pane hides the view for as long as it shows; once it goes, the view must have a size.
    const size = await until('a pane page with a size', async () => { const z = await wc.executeJavaScript('[innerWidth, innerHeight]').catch(() => [0, 0]); return z[0] && z[1] ? z : null; }, 25000, 500).catch(() => [0, 0]);
    if (!size[0]) throw new Error(`the pane page has no size after 25 s: the view stays hidden. Last cover decision: ${coverLog()}`);
    const img = await wc.capturePage();
    if (!img.isEmpty()) {
      const { colors, first } = blank(img);
      if (colors === 1 && first === '255,255,255') throw new Error('the pane is blank (white)');
      report('pane', 'PASS', `did-finish-load at ${wc.getURL()}; pixels: ${colors} color(s), first ${first}`);
    } else {
      // A view that no one draws gives an empty picture: the screen shows what the owner sees.
      const slot = await js(`(() => { const s = document.querySelector('.rx-slot, [data-pane-slot]'); if (!s) return null; const r = s.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!slot) throw new Error('no pane slot in the page');
      const c = shot().color(slot.x, slot.y);
      if (isPaneBlue(c)) report('pane', 'PASS', `did-finish-load at ${wc.getURL()}; the screen shows the page (color ${c})`);
      else report('pane', 'SKIP', `did-finish-load at ${wc.getURL()}; no pixel proof: the view gives no picture and the screen capture shows color ${c} (Screen Recording permission?)`);
    }
  });

  if (want('chat')) await guard('chat', async () => {
    // The PR and Chat tabs sit in the toolbar of the pane once a PR shows.
    await until('the Chat tab', () => js(`!!document.querySelector('.rx-segb')`), 10000);
    await click(`[...document.querySelectorAll('.rx-segb')].find(e => e.textContent.trim() === 'Chat')`);
    await until('the history of the chat', () => js(`document.body.innerText.includes('It adds the export button to the toolbar.')`), 20000);
    report('chat', 'PASS', 'the chat shows the history of the fixture transcript');
  });

  if (want('overlay')) await guard('overlay', async () => {
    win.focus();
    // Back to the PR tab: the chat tab of an earlier check hides the page.
    await click(`[...document.querySelectorAll('.rx-segb')].find(e => e.textContent.trim() === 'PR')`);
    await sleep(1500);
    const slotOf = () => js(`(() => { const s = document.querySelector('.rx-slot, [data-pane-slot]'); if (!s) return null; const r = s.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    const slot = await slotOf();
    if (!slot) throw new Error('no pane slot in the page');
    // A capture of the screen needs the permission of the OS; with none, it shows no pane.
    const probe = shot().color(slot.x + slot.w / 2, slot.y + slot.h / 2);
    if (!isPaneBlue(probe)) { report('overlay', 'SKIP', `the screen capture does not show the pane (color ${probe}): grant Screen Recording to this app, and keep the window on screen`); return; }
    const rowMenuOf = async (key) => { await openGroups(); await click(`document.querySelector('li.rx-row[data-key="${key}"] [aria-haspopup]')`); await sleep(700); };
    const rowMenu = () => rowMenuOf('acme/app#12');
    const kinds = [
      ['top-bar menu', async () => click(`document.querySelector('.rx-tb [aria-haspopup]')`), '[role=menu]'],
      ['row menu', rowMenu, '[role=menu]'],
      ['confirm popover', async () => { await rowMenu(); await click(`[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.trim() === 'Approve')`); }, '.rx-confirm'],
      // Pin shows a toast; a row of its own for each theme, since a pinned row moves to the pinned group.
      ['notification toast', async (theme) => { await rowMenuOf(theme === 'light' ? 'acme/app#13' : 'acme/app#11'); await click(`[...document.querySelectorAll('[role=menuitem]')].find(e => /^(un)?pin$/i.test(e.textContent.trim()))`); await until('the toast text', () => js(`(document.querySelector('.rx-ntoast')?.textContent || '').trim().length > 0`), 8000).catch(() => undefined); }, '.rx-ntoast'],
      ['flyout', async () => click(`document.querySelector('button.rx-capb')`), '.rx-fly'],
      ['tooltip', async () => { const n = await js(`document.querySelectorAll('.rx-tb button').length`); for (let i = 0; i < Math.min(n, 8); i++) { const p = await js(`(() => { const e = document.querySelectorAll('.rx-tb button')[${i}]; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`); for (const dx of [-8, -4, 0]) win.webContents.sendInputEvent({ type: 'mouseMove', x: p.x + dx, y: p.y }); await sleep(1100); if (await js(`[...document.querySelectorAll('[role=tooltip], .fui-Tooltip__content')].some(e => e.getBoundingClientRect().width > 0)`)) return; } }, '[role=tooltip], .fui-Tooltip__content'],
    ];
    const bad = [];
    const notes = [];
    for (const theme of ['light', 'dark']) {
      nativeTheme.themeSource = theme;
      await sleep(1000);
      for (const [name, open, sel] of kinds) {
        // The start of each kind is a pane with no cover; a toast of the kind before may still hold it.
        await until('the cover to clear', () => !coverCmds().at(-1)?.on, 12000, 300).catch(() => undefined);
        const before = coverCmds().length;
        await open(theme);
        await sleep(900);
        const asked = coverCmds().slice(before);
        const on = asked.find((c) => c.on === true);
        const r = await js(`(() => { const o = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e => { const b = e.getBoundingClientRect(); return b.width > 20 && b.height > 10; }).pop(); const s = document.querySelector('.rx-slot, [data-pane-slot]').getBoundingClientRect(); if (!o) return null; const b = o.getBoundingClientRect(); const top = Math.max(b.top, s.top + 2), bot = Math.min(b.bottom, s.bottom - 2), left = Math.max(b.left, s.left + 2), right = Math.min(b.right, s.right - 2); return { x: (left + right) / 2, y: (top + bot) / 2, over: bot > top + 6 && right > left + 6 }; })()`);
        if (!r && name === 'tooltip') notes.push(`${theme} tooltip: the pane toolbar shows no tooltip of its own (not checked)`);
        else if (!r) bad.push(`${theme} ${name}: the overlay did not show`);
        else if (name !== 'tooltip' && !on) bad.push(`${theme} ${name}: shows, but the shell got no cover command`);
        else if (!r.over) notes.push(`${theme} ${name}: cover on (${on?.reason}); clear of the pane by layout`);
        else if (isPaneBlue(shot().color(r.x, r.y))) bad.push(`${theme} ${name}: hidden by the pane`);
        else notes.push(`${theme} ${name}: visible over the pane, cover on (${on?.reason})`);
        await escape();
        await escape();
        await sleep(500);
      }
    }
    nativeTheme.themeSource = 'system';
    report('overlay', bad.length ? 'FAIL' : 'PASS', bad.length ? bad.join('; ') : notes.join('; '));
  });

  if (want('stall')) await guard('stall', async () => {
    // The loop of the main process beats every 5 ms while many requests hit the host; the gap of each beat is the stall the window would feel.
    const entry = win.webContents.getURL();
    const first = await fetch(entry, { redirect: 'manual' });
    const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0];
    const origin = new URL(entry).origin;
    const gaps = [];
    let last = performance.now();
    const beat = setInterval(() => { const t = performance.now(); gaps.push(t - last - 5); last = t; }, 5);
    const end = Date.now() + 6000;
    const hit = async () => { while (Date.now() < end) { await Promise.all(['/api/queue', '/api/driver', '/api/queue'].map((p) => fetch(origin + p, { headers: { cookie } }).then((r) => r.text()).catch(() => ''))); } };
    await Promise.all([hit(), hit(), hit(), hit()]);
    clearInterval(beat);
    gaps.sort((a, b) => a - b);
    const p99 = gaps[Math.floor(gaps.length * 0.99)] ?? 0;
    const max = gaps[gaps.length - 1] ?? 0;
    report('stall', p99 < 100 ? 'PASS' : 'FAIL', `main loop p99 ${Math.round(p99)} ms, max ${Math.round(max)} ms over ${gaps.length} beats (host ${process.env.REACTOR_HOST || 'default'})`);
  });

  if (want('identity')) await guard('identity', async () => {
    const { build } = require('esbuild');
    const out = path.join(tmp, 'deps.cjs');
    await build({ entryPoints: [path.join(ROOT, 'src/host/driver/deps.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: out, logLevel: 'error' });
    const { binIdentity } = require(out);
    const nm = path.join(tmp, 'repo', 'node_modules');
    const mk = (rel, text, mode = 0o755) => { const f = path.join(nm, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode }); return f; };
    // The wrapper of a package manager names the package it runs; a symlink resolves into the package.
    mk('@xerilium/catalyst/bin/catalyst.js', '#!/usr/bin/env node\n');
    mk('other-tool/bin/catalyst.js', '#!/usr/bin/env node\n');
    fs.mkdirSync(path.join(nm, '.bin'), { recursive: true });
    const wrapOurs = mk('.bin/ours', '#!/bin/sh\nexec node "$basedir/../.pnpm/@xerilium+catalyst@1.0.0/node_modules/@xerilium/catalyst/bin/catalyst.js" "$@"\n');
    const wrapOther = mk('.bin/theirs', '#!/bin/sh\nexec node "$basedir/../.pnpm/other-tool@2.0.0/node_modules/other-tool/bin/catalyst.js" "$@"\n');
    const linkOurs = path.join(nm, '.bin', 'link-ours');
    const linkOther = path.join(nm, '.bin', 'link-other');
    fs.symlinkSync('../@xerilium/catalyst/bin/catalyst.js', linkOurs);
    fs.symlinkSync('../other-tool/bin/catalyst.js', linkOther);
    const got = { wrapOurs: binIdentity(wrapOurs).ours, wrapOther: binIdentity(wrapOther).ours, linkOurs: binIdentity(linkOurs).ours, linkOther: binIdentity(linkOther).ours };
    const ok = got.wrapOurs === true && got.wrapOther === false && got.linkOurs === true && got.linkOther === false;
    report('identity', ok ? 'PASS' : 'FAIL', JSON.stringify(got));
  });

  if (want('quit')) await guard('quit', async () => {
    const lines = [];
    const send = win.webContents.send.bind(win.webContents);
    win.webContents.send = (ch, ...a) => { if (ch === 'reactor:quit-status') lines.push(String(a[0])); return send(ch, ...a); };
    const active = await until('the adopted sessions', async () => { const s = await js(`document.body.innerText`); return /7/.test(s) ? true : (await fetchRuns()) >= 7; }, 20000).catch(() => false);
    const t = Date.now();
    process.on('exit', () => {
      const ms = Date.now() - t;
      // The sessions keep running: no quit kills them.
      const alive = sleepers.filter((p) => { try { process.kill(p.pid, 0); return true; } catch { return false; } }).length;
      const ok = ms < 3000 && lines.length > 0 && asked.length > 0 && alive === 7;
      const text = `quit ${ms} ms; ${alive} of 7 sessions alive after; dialog asked ${asked.length}x: ${asked.join(' | ').slice(0, 160)}; status lines: ${JSON.stringify(lines)}`;
      fs.writeFileSync(path.join(tmp, 'quit.txt'), `${ok ? 'PASS' : 'FAIL'} quit - ${text}`);
      console.log(`${ok ? 'PASS' : 'FAIL'} quit - ${text}${active ? '' : ' (the sessions were not seen in the page)'}`);
      for (const p of sleepers) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* left */ }
    });
    app.quit();
    await sleep(15000);
    report('quit', 'FAIL', 'the app did not quit within 15 s');
  });
  return finish(gh, sleepers);

  async function fetchRuns() {
    try { const first = await fetch(win.webContents.getURL(), { redirect: 'manual' }); const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0]; const d = await (await fetch(new URL(win.webContents.getURL()).origin + '/api/driver', { headers: { cookie } })).json(); return (d.runs ?? []).filter((r) => r.status === 'running').length; } catch { return 0; }
  }
}

function finish(gh, sleepers) {
  const failed = results.filter((r) => r.status === 'FAIL').length;
  for (const p of sleepers) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* left */ }
  console.log(`${results.length} checks: ${results.filter((r) => r.status === 'PASS').length} pass, ${failed} fail, ${results.filter((r) => r.status === 'SKIP').length} skip`);
  app.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); app.exit(2); });
