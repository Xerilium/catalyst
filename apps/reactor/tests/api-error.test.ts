import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@xerilium/catalyst-ui';
import { httpHost } from '../src/renderer/host';

afterEach(() => vi.unstubAllGlobals());

// @req FR:reactor/chat/ask.decision
describe('the status of a failed request', () => {
  it('reaches the page as a typed ApiError, with the message and the fields of the body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'Closed.', next: 'x' }), { status: 409 })));
    const err = await httpHost().post!('/api/decisions/q1/answer', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, message: 'Closed.', next: 'x' });
  });
});
