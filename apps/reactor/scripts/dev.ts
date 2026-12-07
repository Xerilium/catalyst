/**
 * Web shell: serves the built page from the local host in any browser, no Electron needed.
 */
import { fileURLToPath } from 'node:url';
import { startHost } from '../src/host/serve';
import { hostStore } from '../src/host/queue';

const host = await startHost({ store: hostStore(fileURLToPath(new URL('..', import.meta.url))), staticDir: fileURLToPath(new URL('../dist/renderer', import.meta.url)), port: Number(process.env.PORT ?? 5174) });
console.log(`Reactor web shell: ${host.origin}`);
