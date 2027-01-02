/**
 * Web shell: serves the built page from the local host in any browser, no Electron needed.
 */
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startHost } from '../src/host/serve';
import { hostActions, hostStore } from '../src/host/queue';
import { stateFile, withLog } from '../src/host/actions';
import { createAccount } from '../src/host/account';
import { createPolicy } from '../src/host/policy';
import { createCatalyst } from '../src/host/catalyst';
import { createCommands } from '../src/host/commands';
import { createInstall } from '../src/host/install';
import { CATALYST_VERSION } from '../src/version';
import { claimSchema, importPolicy, migrateLegacy } from '../src/host/userdir';
import { createLog } from '../src/host/log';
import { createHostDriver } from '../src/host/driver/host';
import { quitGuard } from '../electron/quit';

// The mock runner writes its logs and state to a temp folder, never to the real one. @req FR:reactor/queue-feed/fresh.userdir.override
const mockHome = process.env.REACTOR_MOCK_RUNNER === '1' && !process.env.REACTOR_DIR;
if (mockHome) process.env.REACTOR_DIR = join(tmpdir(), 'reactor-mock');
const appDir = fileURLToPath(new URL('..', import.meta.url));
// Nothing writes to the data of a newer Reactor. @req FR:reactor/release/keep.newer
if (!claimSchema({ app: CATALYST_VERSION })) { console.error('This data is from a newer Reactor. Get the latest Reactor to open it.'); process.exit(1); }
// Files an earlier build kept in the old folder move to the Reactor folder once. @req FR:reactor/queue-feed/fresh.userdir.migrate
const moved: [string, Record<string, unknown>][] = [];
if (!mockHome) migrateLegacy({ log: (e, fields) => moved.push([e, fields]) });
if (!mockHome) importPolicy({ appDir: fileURLToPath(new URL('..', import.meta.url)), log: (e, fields) => moved.push([e, fields]) });
const log = createLog();
for (const [e, fields] of moved) log.write(e, fields);
const actions = withLog(hostActions(appDir), log);
const store = hostStore(appDir, process.env, actions, log);
const sweep = createHostDriver({ appDir, env: process.env, actions, store, log });
const policy = createPolicy({ appDir, env: process.env, store, changed: (c) => sweep.settingsChanged(c) });
sweep.bindSettings((p) => { policy.put(p); });
const host = await startHost({ store, extras: { actions, log, policy, polling: () => store.polling(), driver: sweep.routes, preflight: sweep.preflight, account: createAccount({ env: process.env, store }), catalyst: createCatalyst({ env: process.env, current: CATALYST_VERSION, held: () => !!store.polling().heldUntil }), commands: createCommands({ checkouts: () => process.env.REACTOR_CHECKOUTS || policy.get().values['queue.checkouts']?.split(',')[0]?.trim() || '' }), install: createInstall({ env: process.env, names: () => policy.get().values['queue.names'] }), refreshPr: (key) => store.refreshPr(key), autopilot: store.autopilot, stateFile: stateFile() }, staticDir: fileURLToPath(new URL('../dist/renderer', import.meta.url)), port: Number(process.env.PORT ?? 5174), secret: randomBytes(32).toString('hex') });
sweep.start();
// The address carries the secret of this launch; open it as printed. @req FR:reactor/queue-feed/private.session.cookie
console.log(`Reactor web shell: ${host.entry}`);
// Ctrl+C stops the runs first, so no agent outlives the shell. @req FR:reactor/sweep-driver/run.stop.quit
const bye = quitGuard({ stop: () => sweep.stop(), close: () => host.close(), quit: () => process.exit(0) });
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => bye({ preventDefault: () => undefined }));
