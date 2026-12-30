import { describe, expect, it } from 'vitest';
import type { ServerResponse } from 'node:http';
import { plainBody, sendJson } from '../src/host/http';
import { plainMessage } from '../src/host/plain';

const stack = 'TypeError: Cannot read properties of undefined (reading \'x\')\n    at foo (/Users/jane/app/a.ts:1:2)\n    at bar (node:internal/x:3:4)';

// @req NFR:reactor/queue-feed/error.plain
describe('an error that reaches the page', () => {
  it('is one plain sentence: no stack, no class name, no raw JSON, no system code, no user name', () => {
    const cases: [unknown, RegExp][] = [
      [stack, /^Something went wrong/],
      [new Error(stack), /^Something went wrong/],
      ['{"message":"Bad credentials","documentation_url":"https://x"}', /^Bad credentials\.$/],
      ['{"errors":[1,2]}', /^Something went wrong/],
      ['[{"message":"No access"}]', /^No access\.$/],
      ["ENOENT: no such file or directory, open '/Users/jane/.xe/reactor/x.json'", /^A file that Reactor needs was not found\.$/],
      ["Error: EACCES: permission denied, open '/home/bob/x'", /^Reactor has no permission/],
      ['ENOSPC: no space left on device, write', /^The disk is full\.$/],
      ['Unexpected token < in JSON at position 0', /^A reply could not be read\.$/],
      ['SyntaxError: Unexpected end of JSON input', /^A reply could not be read\.$/],
      ['Error: Could not reach GitHub', /^Could not reach GitHub\.$/],
      ['first line\nsecond line\nthird', /^first line\.$/],
      ['', /^Something went wrong/],
      [undefined, /^Something went wrong/],
      ['x'.repeat(900), /\.\.\.$/],
      ['Failed in /Users/jane/dev/app and C:\\Users\\Jane\\x', /^Failed in \/Users\/~\/dev\/app and C:\\Users\\~\\x\.$/],
    ];
    for (const [raw, re] of cases) {
      const m = plainMessage(raw);
      expect(m, String(raw).slice(0, 40)).toMatch(re);
      expect(m).not.toMatch(/\n|^\s+at |\bat .*\.ts:\d|[A-Za-z]*Error:|ENOENT|EACCES|jane|bob/);
      expect(m.length).toBeLessThanOrEqual(303);
    }
  });
  it('keeps a sentence that is plain already, and ends it with a full stop only when it has none', () => {
    for (const s of ['Blocked: Only you start a Loop.', 'The PR is gone.', 'Reactor merges only with `npx catalyst pr`.', 'Done!', 'Is that all?']) expect(plainMessage(s)).toBe(s);
    expect(plainMessage('No sign-in')).toBe('No sign-in.');
  });
  it('is applied to the message of every error answer, and to no answer that is not an error', () => {
    expect(plainBody(502, { message: stack })).toEqual({ message: expect.stringMatching(/^Something went wrong/) });
    expect(plainBody(500, { error: 'Error: boom\n    at x (a.ts:1:1)', other: 1 })).toEqual({ error: 'boom.', other: 1 });
    expect(plainBody(200, { message: stack })).toEqual({ message: stack });
    expect(plainBody(404, [stack])).toEqual([stack]);
    const out: string[] = [];
    const res = { writeHead: () => undefined, end: (b: string) => { out.push(b); } } as unknown as ServerResponse;
    sendJson(res, 502, { message: new Error(stack).message });
    expect(JSON.parse(out[0]!).message).toMatch(/^Something went wrong/);
  });
});

describe('streams and notices', () => {
  // @req NFR:reactor/queue-feed/error.plain
  it('writes the error text of a stream event as one plain sentence, and leaves a plain sentence and other text alone', async () => {
    const { sseFrame } = await import('../src/host/http');
    const raw = 'TypeError: Cannot read properties of undefined (reading \'x\')\n    at run (/Users/someone/app/a.js:1:2)';
    const frame = sseFrame('error', { type: 'error', message: raw, view: { error: '{"message":"Bad credentials"}', title: 'Fix: the thing' } });
    const data = JSON.parse(frame.split('\ndata: ')[1]!.trim()) as { message: string; view: { error: string; title: string } };
    expect(data.message).toBe('Something went wrong. The log has the details.');
    expect(data.view.error).toBe('Bad credentials.');
    expect(data.view.title).toBe('Fix: the thing');
    expect(frame.startsWith('event: error\ndata: ')).toBe(true);
    expect(sseFrame('out', 'plain pty text\n')).toContain('plain pty text');
  });

  // @req NFR:reactor/queue-feed/error.plain
  it('leaves a plain notice text as it is and rewrites a raw one', async () => {
    const { plainIfRaw } = await import('../src/host/plain');
    expect(plainIfRaw('No network. Reactor tries again when it is back.')).toBe('No network. Reactor tries again when it is back.');
    expect(plainIfRaw('Error: ENOENT: no such file or directory, open \'/Users/someone/x\'')).toBe('A file that Reactor needs was not found.');
    expect(plainIfRaw('line one\nline two')).toBe('line one\nline two');
  });

  // @req NFR:reactor/queue-feed/error.plain
  it('has no stream route that writes an event by hand', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = join(__dirname, '..', 'src', 'host');
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
    const by_hand = walk(root).filter((f) => /res\.write\(`event: \$\{/.test(readFileSync(f, 'utf8')));
    expect(by_hand).toEqual([]);
  });
});
