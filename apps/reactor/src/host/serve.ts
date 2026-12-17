/**
 * The local host: the API plus, when given a folder, the built page. Loopback only.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { handleApi, sameOrigin, type Extras } from './handler';
import type { Store } from './store';

export interface RunningHost { server: Server; port: number; origin: string; close(): Promise<void> }

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };

/**
 * Pages load only from the host itself, plus fonts the build inlines as data: URLs and the inline styles Fluent UI sets.
 * Scripts stay on `default-src 'self'`.
 * @req FR:reactor/app/host.csp
 * @req FR:reactor/app/host.csp.scripts
 * @req FR:reactor/app/host.csp.own
 * @req FR:reactor/app/host.csp.fonts
 * @req FR:reactor/app/host.csp.styles
 * @req FR:reactor/app/host.csp.other
 */
export const CSP = "default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://avatars.githubusercontent.com";

/**
 * @req FR:reactor/queue-feed/private.loopback
 * @req FR:reactor/queue-feed/fresh.@http
 */
export async function startHost({ store, port = 0, staticDir, extras }: { store: Store; port?: number; staticDir?: string; /** The saved actions and page state; without it those routes answer 404. */ extras?: Extras }): Promise<RunningHost> {
  let own = new Set<string>();
  const server = createServer(async (req, res) => {
    const isOwn = (h: string) => own.has(h);
    // Every route, static files too, answers only to the host's own address. @req FR:reactor/queue-feed/private.origin
    if (!sameOrigin(req, isOwn)) { res.writeHead(403).end(); return; }
    if (await handleApi(req, res, store, isOwn, extras)) return;
    if (!staticDir) { res.writeHead(404).end(); return; }
    let rel: string;
    try { rel = normalize(decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/')).replace(/^(\.\.[/\\])+/, ''); } catch { res.writeHead(400).end(); return; }
    let file = join(staticDir, rel);
    if (!file.startsWith(staticDir + sep) || !existsSync(file) || statSync(file).isDirectory()) file = join(staticDir, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP });
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
  // `127.0.0.1` binds loopback only. @req FR:reactor/queue-feed/private.loopback
  await new Promise<void>((ok) => server.listen(port, '127.0.0.1', ok));
  const bound = (server.address() as { port: number }).port;
  own = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`]);
  return { server, port: bound, origin: `http://127.0.0.1:${bound}`, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
