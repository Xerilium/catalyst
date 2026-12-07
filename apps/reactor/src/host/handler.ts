/**
 * The host routes. Read-only toward GitHub: no route writes, and no response carries a credential.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Store } from './store';

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

/**
 * True when Host (and Origin, if sent) name the host's own address. Stops DNS rebinding and cross-site reads.
 * @req FR:reactor/queue-feed/private.origin
 */
export function sameOrigin(req: IncomingMessage, own: (host: string) => boolean): boolean {
  if (!own(req.headers.host ?? '')) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return own(new URL(origin).host); } catch { return false; }
}

/**
 * Returns true when it handled the request.
 * @req FR:reactor/queue-feed/fresh.@http
 * @req FR:reactor/queue-feed/fresh.@http.queue
 * @req FR:reactor/queue-feed/fresh.@http.refresh
 * @req FR:reactor/queue-feed/fresh.@http.events
 * @req FR:reactor/queue-feed/fresh.@http.status
 * @req FR:reactor/queue-feed/fresh.output
 * @req FR:reactor/queue-feed/private.token
 * @req FR:reactor/queue-feed/fresh.events
 * @req FR:reactor/queue-feed/fresh.error
 * @req FR:reactor/queue-feed/private.write
 */
export async function handleApi(req: IncomingMessage, res: ServerResponse, store: Store, own: (host: string) => boolean): Promise<boolean> {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (!path.startsWith('/api/')) return false;
  if (!sameOrigin(req, own)) { json(res, 403, { message: 'Forbidden.' }); return true; }
  const method = req.method ?? 'GET';

  if (path === '/api/queue') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    try { json(res, 200, await store.get()); } catch (e) { json(res, 502, { message: e instanceof Error ? e.message : 'Read failed.' }); }
    return true;
  }
  if (path === '/api/refresh') {
    if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    try { await store.refresh(); res.writeHead(204).end(); } catch (e) { json(res, 502, { message: e instanceof Error ? e.message : 'Read failed.' }); }
    return true;
  }
  if (path === '/api/status') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    json(res, 200, store.status());
    return true;
  }
  if (path === '/api/events') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': ready\n\n');
    const off = store.subscribe(() => res.write('event: change\ndata: {}\n\n'));
    req.on('close', off);
    return true;
  }
  json(res, 404, { message: 'Not found.' });
  return true;
}
