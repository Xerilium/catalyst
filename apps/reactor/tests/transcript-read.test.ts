import { appendFileSync, mkdtempSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readTranscript, transcriptFile, BIG_TRANSCRIPT_BYTES } from '../src/host/chat/transcript';

const line = (i: number, role: 'user' | 'assistant' = i % 2 ? 'assistant' : 'user') => JSON.stringify({ type: role, uuid: `u${i}`, sessionId: 's1', message: { role, content: [{ type: 'text', text: `message ${i}` }] } });
const tmp = () => mkdtempSync(join(tmpdir(), 'reactor-tr-'));

describe('the reader of a session transcript', () => {
  // @req FR:reactor/chat/tail.robust
  it('finds the file of a session in the project folder of its working folder, and answers nothing for a missing one', async () => {
    const root = tmp();
    expect(transcriptFile('abcdef123456', '/work/a b', root)).toBe(join(root, '-work-a-b', 'abcdef123456.jsonl'));
    expect(await readTranscript(join(root, 'none.jsonl'))).toEqual({ messages: [], truncated: false, skipped: 0 });
    expect(transcriptFile('../x', '/w', root)).toBeUndefined();
  });

  // @req FR:reactor/chat/tail.robust
  it('skips a corrupt line and a line cut short by a write in progress, and keeps the rest in order', async () => {
    const f = join(tmp(), 's.jsonl');
    writeFileSync(f, [line(0), '{"type":"user","message":', 'not json at all', '', line(1), JSON.stringify({ type: 'summary', summary: 'x' }), line(2)].join('\n') + '\n' + line(3).slice(0, 30));
    const r = await readTranscript(f);
    expect(r.messages.map((m) => m.uuid)).toEqual(['u0', 'u1', 'u2']);
    expect(r.skipped).toBeGreaterThanOrEqual(3);
    // The write finishes later: the whole line reads on the next read.
    appendFileSync(f, line(3).slice(30) + '\n');
    expect((await readTranscript(f)).messages.map((m) => m.uuid)).toEqual(['u0', 'u1', 'u2', 'u3']);
  });

  // @req FR:reactor/chat/tail.robust
  it('reads only the end of a transcript of 50 MB, in slices that give the loop back, and never throws', async () => {
    const f = join(tmp(), 'big.jsonl');
    const one = line(1) + '\n';
    const chunk = Buffer.from(one.repeat(2000));
    const parts = Math.ceil((50 * 1024 * 1024) / chunk.length);
    for (let i = 0; i < parts; i++) appendFileSync(f, chunk);
    appendFileSync(f, line(99999) + '\n');
    // The beat of the loop runs while the file reads.
    let worst = 0;
    let last = performance.now();
    const beat = setInterval(() => { const t = performance.now(); worst = Math.max(worst, t - last - 5); last = t; }, 5);
    const t0 = performance.now();
    const r = await readTranscript(f);
    const ms = performance.now() - t0;
    clearInterval(beat);
    expect(r.truncated).toBe(true);
    expect(r.messages.at(-1)!.uuid).toBe('u99999');
    expect(r.messages.length).toBeLessThan(40_000);
    expect(BIG_TRANSCRIPT_BYTES).toBeLessThanOrEqual(8 * 1024 * 1024);
    if (process.env.REACTOR_TIMING) console.log('TRANSCRIPT50', Math.round(ms), 'worst gap', Math.round(worst));
    expect(worst).toBeLessThan(150);
  }, 60_000);

  // @req FR:reactor/chat/tail.robust
  it('answers nothing for a file that is cut to nothing, a folder, or a file of binary bytes', async () => {
    const d = tmp();
    const f = join(d, 'e.jsonl');
    writeFileSync(f, line(1) + '\n');
    truncateSync(f, 0);
    expect((await readTranscript(f)).messages).toEqual([]);
    expect((await readTranscript(d)).messages).toEqual([]);
    const b = join(d, 'b.jsonl');
    writeFileSync(b, Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 37) % 256)));
    expect((await readTranscript(b)).messages).toEqual([]);
  });
});

describe('the transcript of the real SDK edge', () => {
  // @req FR:reactor/chat/tail.robust
  it('reads the file itself when the SDK throws, and answers nothing when there is no file, with no throw', async () => {
    const { realSdk } = await import('../src/host/chat/sdk');
    const root = tmp();
    const old = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = root;
    try {
      const file = transcriptFile('abcdef123456', '/work/p', join(root, 'projects'))!;
      const { mkdirSync } = await import('node:fs');
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, [line(0), 'broken', line(1)].join('\n') + '\n');
      const sdk = realSdk(async () => ({ getSessionMessages: async () => { throw new Error('SDK failed'); } }) as never);
      expect((await sdk.transcript('abcdef123456', '/work/p')).map((m) => m.uuid)).toEqual(['u0', 'u1']);
      expect(await sdk.transcript('abcdef123456', '/work/missing')).toEqual([]);
      expect(await sdk.transcript('x', '/work/p')).toEqual([]);
    } finally { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; }
  });
});
