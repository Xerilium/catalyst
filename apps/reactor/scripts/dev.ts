/**
 * Web shell: serves the built page from the local host in any browser, no Electron needed.
 */
import { fileURLToPath } from 'node:url';
import { startHost } from '../src/host/serve';
import { hostActions, hostStore } from '../src/host/queue';
import { stateFile } from '../src/host/actions';
import { createAccount } from '../src/host/account';
import { createPolicy } from '../src/host/policy';

const appDir = fileURLToPath(new URL('..', import.meta.url));
const actions = hostActions(appDir);
const store = hostStore(appDir, process.env, actions);
const policy = createPolicy({ appDir, env: process.env, store });
const host = await startHost({ store, extras: { actions, policy, account: createAccount({ env: process.env, store }), stateFile: stateFile() }, staticDir: fileURLToPath(new URL('../dist/renderer', import.meta.url)), port: Number(process.env.PORT ?? 5174) });
console.log(`Reactor web shell: ${host.origin}`);
