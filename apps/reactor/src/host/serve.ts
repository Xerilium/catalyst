/**
 * The local host: the API plus, when given a folder, the built page. Loopback only.
 */
import { timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { handleApi, sameOrigin, type Extras } from './handler';
import type { Store } from './store';

export interface RunningHost { server: Server; port: number; origin: string; /** The address to open first: it carries the secret once. */ entry: string; close(): Promise<void> }

/** The cookie that holds the secret of this launch. */
const COOKIE = 'rx_session';
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const cookieOf = (h: string | undefined): string | undefined => { for (const p of (h ?? '').split(';')) { const i = p.indexOf('='); if (i > 0 && p.slice(0, i).trim() === COOKIE) return p.slice(i + 1).trim(); } return undefined; };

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
export const CSP = "default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://avatars.githubusercontent.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

/**
 * @req FR:reactor/queue-feed/private.loopback
 * @req FR:reactor/queue-feed/fresh.@http
 * @req FR:reactor/queue-feed/private.session
 * @req FR:reactor/queue-feed/private.session.cookie
 */
/** A plain answer for a request the host could not serve. */
const answer500 = (res: ServerResponse): void => { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('Reactor could not read that page. Try again in a moment.'); };

export async function startHost({ store, port = 0, reuse = false, staticDir, extras, secret }: { store: Store; port?: number; /** The port is the one of the last start: while it is taken, a free one is used. */ reuse?: boolean; staticDir?: string; /** The saved actions and page state; without it those routes answer 404. */ extras?: Extras; /** The secret of this launch; with it, each API request needs the cookie. A test host leaves it out. */ secret?: string }): Promise<RunningHost> {
  let own = new Set<string>();
  const server = createServer((req, res) => {
    // A handler that throws answers 500 too. @req FR:reactor/queue-feed/private.answer
    void serve(req, res).catch(() => { if (!res.headersSent) answer500(res); else res.destroy(); });
  });
  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const isOwn = (h: string) => own.has(h);
    // Every route, static files too, answers only to the host's own address. @req FR:reactor/queue-feed/private.origin
    if (!sameOrigin(req, isOwn)) { res.writeHead(403).end(); return; }
    if (secret) {
      const url = new URL(req.url ?? '/', 'http://host');
      const k = url.searchParams.get('k');
      // The first address carries the secret once; the host keeps it in a cookie and drops it from the address.
      if (k !== null && !url.pathname.startsWith('/api/')) {
        url.searchParams.delete('k');
        const to = `${url.pathname}${url.search}`;
        res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', ...(same(k, secret) ? { 'Set-Cookie': `${COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Strict` } : {}) }).end();
        return;
      }
      if (url.pathname.startsWith('/api/') && !same(cookieOf(req.headers.cookie) ?? '', secret)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify({ message: 'Open Reactor from the app, or use the address it printed.' }));
        return;
      }
    }
    if (await handleApi(req, res, store, isOwn, extras)) return;
    if (!staticDir) { res.writeHead(404).end(); return; }
    let rel: string;
    try { rel = normalize(decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/')).replace(/^(\.\.[/\\])+/, ''); } catch { res.writeHead(400).end(); return; }
    let file = join(staticDir, rel);
    if (!file.startsWith(staticDir + sep) || !existsSync(file) || statSync(file).isDirectory()) file = join(staticDir, 'index.html');
    // The header goes out once the file is open, so a file that cannot be read answers 500 and never an empty response. @req FR:reactor/queue-feed/private.answer
    if (!existsSync(file) || !statSync(file).isFile()) { answer500(res); return; }
    const stream = createReadStream(file);
    stream.once('open', () => { res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP }); stream.pipe(res); });
    stream.once('error', () => { if (res.headersSent) res.destroy(); else answer500(res); });
  };
  // `127.0.0.1` binds loopback only. @req FR:reactor/queue-feed/private.loopback
  // @req FR:reactor/release/trust.calls.loopback
  const listen = (on: number) => new Promise<void>((ok, no) => {
    server.once('error', no);
    server.listen(on, '127.0.0.1', () => { server.off('error', no); ok(); });
  });
  // @req FR:reactor/app/host.port
  await listen(port).catch((e) => { if (!reuse) throw e; return listen(0); });
  const bound = (server.address() as { port: number }).port;
  own = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`]);
  const origin = `http://127.0.0.1:${bound}`;
  return { server, port: bound, origin, entry: secret ? `${origin}/?k=${encodeURIComponent(secret)}` : origin, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
