/**
 * Throwaway check of the isolated host: the host process serves a board from a fixture, the main process stays responsive while the host burns the CPU for 2 s, and a host that stops starts again on the same address.
 * No network, no GitHub, no Reactor data; a temp userData folder. Run: node_modules/.bin/electron tests-electron/isolated-host-harness.cjs
 * Prints one JSON line and exits 0 when every check holds.
 * @req FR:reactor/app/host.isolated
 */
const { app, utilityProcess } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reactor-isolated-harness-'));
app.setPath('userData', tmp);
app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], logLevel: 'error' };

const get = async (origin, entry, p) => {
  const first = await fetch(entry, { redirect: 'manual' });
  const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0];
  const res = await fetch(origin + p, { headers: { cookie } });
  return { status: res.status, body: await res.json() };
};

app.whenReady().then(async () => {
  const root = path.resolve(__dirname, '..');
  await build({ ...common, entryPoints: [path.join(root, 'electron/host-link.ts')], outfile: path.join(tmp, 'link.cjs') });
  await build({ ...common, entryPoints: [path.join(root, 'tests-electron/isolated-host-fixture.ts')], outfile: path.join(tmp, 'fixture.cjs') });
  const { isolatedLink } = require(path.join(tmp, 'link.cjs'));
  const events = [];
  const marker = path.join(tmp, 'crashed');
  process.env.REACTOR_FIXTURE_BURN_MS = '2000';
  const spawn = () => {
    const p = utilityProcess.fork(path.join(tmp, 'fixture.cjs'), [], { serviceName: 'Reactor host', stdio: 'pipe' });
    return { port: { postMessage: (m) => p.postMessage(m), onMessage: (fn) => { p.on('message', fn); } }, onExit: (fn) => { p.on('exit', fn); }, kill: () => { p.kill(); } };
  };
  const link = await isolatedLink({ spawn, secret: 'harness-secret', log: (e, f) => events.push([e, f]), metrics: () => ({ metrics: [], kinds: {} }), restart: () => undefined, restarted: () => events.push(['notice', 'restarted']) });
  const board = await get(link.origin, link.entry, '/api/queue');
  link.start();
  // The main loop beats every 10 ms while the host burns 2 s.
  let last = performance.now();
  const gaps = [];
  const beat = setInterval(() => { const t = performance.now(); gaps.push(t - last - 10); last = t; }, 10);
  await sleep(2800);
  clearInterval(beat);
  const maxGap = Math.round(Math.max(...gaps));
  const state = { active: link.activeRuns(), sweeping: link.sweeping() };
  const hostSecretInLog = JSON.stringify(events).includes('harness-secret');
  await link.close();

  // A host that stops once starts again on the same address.
  delete process.env.REACTOR_FIXTURE_BURN_MS;
  process.env.REACTOR_FIXTURE_CRASH = marker;
  let restarted = false;
  const link2 = await isolatedLink({ spawn, secret: 'harness-secret', log: (e, f) => events.push([e, f]), metrics: () => ({ metrics: [], kinds: {} }), restart: () => undefined, restarted: () => { restarted = true; } });
  const origin2 = link2.origin;
  link2.start();
  await sleep(3000);
  const again = await get(link2.origin, link2.entry, '/api/queue').catch((e) => ({ error: String(e) }));
  await link2.close();

  const result = { boardStatus: board.status, boardUser: board.body.user, maxMainGapMs: maxGap, state, secretInLog: hostSecretInLog, restarted, sameOrigin: link2.origin === origin2, afterRestartStatus: again.status, exits: events.filter((e) => e[0] === 'host.exit').length };
  console.log(JSON.stringify(result));
  const ok = board.status === 200 && board.body.user === 'octocat' && maxGap < 50 && state.active === 2 && !hostSecretInLog && restarted && result.sameOrigin && again.status === 200 && result.exits === 1;
  fs.rmSync(tmp, { recursive: true, force: true });
  app.exit(ok ? 0 : 1);
}).catch((e) => { console.error(e); app.exit(2); });
