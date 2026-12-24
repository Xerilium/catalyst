/**
 * The one way a route reads a JSON body and answers JSON.
 * A body that is too big or not JSON throws a `BodyError`, which `handleApi` answers as 413 or 400, so a malformed write is never taken as an empty write.
 * @req FR:reactor/queue-feed/private.body
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

/** The most bytes of JSON a route reads, unless it names its own limit. */
export const MAX_BODY = 64 * 1024;

export class BodyError extends Error {
  constructor(readonly status: 400 | 413, message: string) { super(message); }
}

/** The JSON body, undefined when there is none. Throws a `BodyError` when it is too big or not JSON. */
export async function readJsonBody(req: IncomingMessage, max: number = MAX_BODY): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new BodyError(413, 'That is too big.');
    parts.push(c as Buffer);
  }
  if (!size) return undefined;
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new BodyError(400, 'That is not JSON.'); }
}

/** The JSON object body; an empty body is `{}`. A body that is not an object throws a `BodyError`. */
export async function readJsonObject(req: IncomingMessage, max: number = MAX_BODY): Promise<Record<string, unknown>> {
  const x = await readJsonBody(req, max);
  if (x === undefined) return {};
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new BodyError(400, 'Send a JSON object.');
  return x as Record<string, unknown>;
}

export const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
