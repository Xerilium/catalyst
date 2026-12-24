// @req FR:reactor/queue-feed/private.body
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { handleApi } from '../src/host/handler';
import { createDriverRoutes } from '../src/host/driver/routes';
import { createFollowupRoutes } from '../src/host/followups-routes';
import { createSetupRoutes } from '../src/host/setup';
import { createChatRoutes } from '../src/host/chat/routes';
import { createCloudRoutes } from '../src/host/driver/executor-cloud-routes';
import { createToriHost } from '../src/host/tori/host';
import { MAX_BODY, readJsonBody, readJsonObject } from '../src/host/http';
import type { Driver } from '../src/host/driver/driver';
import type { Store } from '../src/host/store';

const call = async (method: string, path: string, body: string, extras: Parameters<typeof handleApi>[4]) => {
  const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { url: path, method, headers: { host: '127.0.0.1:1' } }) as unknown as IncomingMessage;
  const out: { status?: number; text?: string } = {};
  const res = { writeHead: (s: number) => { out.status = s; }, end: (t?: string) => { out.text = t; } } as unknown as ServerResponse;
  await handleApi(req, res, {} as Store, () => true, extras);
  return out;
};

// @req FR:reactor/queue-feed/private.body
describe('the JSON body of a route', () => {
  it('reads one body with one limit: empty is none, an object is read, too big is 413, not JSON is 400, a list is no object', async () => {
    const req = (s: string) => Readable.from(s ? [Buffer.from(s)] : []) as unknown as IncomingMessage;
    expect(await readJsonBody(req(''))).toBeUndefined();
    expect(await readJsonObject(req(''))).toEqual({});
    expect(await readJsonObject(req('{"a":1}'))).toEqual({ a: 1 });
    await expect(readJsonBody(req('x'.repeat(MAX_BODY + 1)))).rejects.toMatchObject({ status: 413 });
    await expect(readJsonObject(req('{"a":'))).rejects.toMatchObject({ status: 400 });
    await expect(readJsonObject(req('[1]'))).rejects.toMatchObject({ status: 400 });
  });
  it('answers a malformed write as 400 on every route that reads a body, and never as an empty write', async () => {
    const driver = {} as Driver;
    const tori = createToriHost({ driver: { onPass: () => undefined } as unknown as Driver, values: () => ({}), put: () => undefined, createIssue: async () => ({ url: 'x' }), complete: async () => '[]', log: () => undefined, notify: () => undefined });
    const cases: [string, string, Parameters<typeof handleApi>[4]][] = [
      ['/api/driver/wip/remove', '{"key":', { driver: createDriverRoutes(driver) }],
      ['/api/driver/server/stop', '{"pid"', { driver: createDriverRoutes(driver) }],
      ['/api/driver/followups/x', '{"a"', { driver: createFollowupRoutes({} as never) }],
      ['/api/chat', '{"text"', { driver: createChatRoutes({} as never) }],
      ['/api/tori/fix', '{"on"', { driver: tori.routes }],
      ['/api/cloud/validate', '{"repo"', { driver: createCloudRoutes({} as never, {} as never) }],
      ['/api/setup/skip', '{"a"', { setup: createSetupRoutes({} as never) }],
    ];
    for (const [path, body, extras] of cases) {
      const r = await call('POST', path, body, extras);
      expect(r.status, path).toBe(400);
      expect(r.text).toContain('That is not JSON.');
    }
    tori.stop();
  });
});
