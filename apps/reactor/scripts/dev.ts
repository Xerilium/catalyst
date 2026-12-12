/**
 * Web shell: serves the built page from the local host in any browser, no Electron needed.
 */
import { fileURLToPath } from 'node:url';
import { startHost } from '../src/host/serve';
import { hostActions, hostStore } from '../src/host/queue';
import { stateFile } from '../src/host/actions';

const appDir = fileURLToPath(new URL('..', import.meta.url));
const actions = hostActions(appDir);
const host = await startHost({ store: hostStore(appDir, process.env, actions), extras: { actions, stateFile: stateFile() }, staticDir: fileURLToPath(new URL('../dist/renderer', import.meta.url)), port: Number(process.env.PORT ?? 5174) });
console.log(`Reactor web shell: ${host.origin}`);
