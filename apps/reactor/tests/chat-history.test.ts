import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fromTranscript } from '../src/host/chat/history';
import { mergeSessions, MAX_THREAD_MESSAGES } from '../src/host/chat/merge';
import type { SdkMessage } from '../src/host/chat/types';
import { createRegistry } from '../src/host/driver/registry';

const at = (min: number) => new Date(Date.UTC(2026, 2, 1, 10, min)).toISOString();
const said = (uuid: string, text: string, extra: Record<string, unknown> = {}): SdkMessage => ({ type: 'user', uuid, session_id: 's', message: { content: text }, ...extra });
const texts = (m: SdkMessage[]) => fromTranscript(m).map((x) => x.text);

// @req FR:reactor/chat/parity.history.all
describe('the history of a PR thread', () => {
  it('shows each message of every session once, though a resumed or forked session repeats the earlier ones', () => {
    const first = [said('u1', 'one'), { type: 'assistant', uuid: 'a1', session_id: 's', message: { id: 'msg_1', content: [{ type: 'text', text: 'two' }] } } as SdkMessage];
    // A resume keeps the ids; a fork gives the answer a new one.
    const resumed = [said('u1', 'one'), { type: 'assistant', uuid: 'z9', session_id: 't', message: { id: 'msg_1', content: [{ type: 'text', text: 'two' }] } } as SdkMessage, said('u2', 'three')];
    expect(texts(mergeSessions([{ sessionId: 'a', at: 1, messages: first }, { sessionId: 'b', at: 2, messages: resumed }]))).toEqual(['one', 'two', 'three']);
  });
  it('puts the messages in time order when a session resumes after another one worked', () => {
    const chat = [said('u1', 'chat one', { timestamp: at(0) }), said('u3', 'chat again', { timestamp: at(20) })];
    const run = [said('u2', 'run', { timestamp: at(10) })];
    expect(texts(mergeSessions([{ sessionId: 'a', at: 1, messages: chat }, { sessionId: 'b', at: 2, messages: run }]))).toEqual(['chat one', 'run', 'chat again']);
  });
  it('keeps apart two lines with no id of their own, and holds a large history to its newest messages', () => {
    const lines = (n: number, word: string) => Array.from({ length: n }, (_x, i) => said(`line${i}`, `${word} ${i}`));
    const out = mergeSessions([{ sessionId: 'a', at: 1, messages: lines(MAX_THREAD_MESSAGES, 'old') }, { sessionId: 'b', at: 2, messages: lines(3, 'new') }]);
    expect(out).toHaveLength(MAX_THREAD_MESSAGES);
    expect(new Set(out.map((m) => m.uuid)).size).toBe(out.length);
    expect(texts(out.slice(-4))).toEqual([`old ${MAX_THREAD_MESSAGES - 1}`, 'new 0', 'new 1', 'new 2']);
  });
});

// @req FR:reactor/chat/parity.history.all
describe('the sessions of a PR', () => {
  const made: string[] = [];
  afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
  it('outlive the pruned runs and a restart, leave out the cloud, and start again after a reset', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rx-sessions-'));
    made.push(dir);
    let clock = 0;
    const file = join(dir, 'runs.json');
    const open = () => createRegistry({ file, max: 1, now: () => new Date(Date.UTC(2026, 2, 1, 10, clock++)) });
    const reg = open();
    const work = (backend: string, sessionId: string) => { const r = reg.start({ key: 'o/r#1', kind: 'sweep', backend }); reg.update(r.id, { sessionId, cwd: '/w' }); reg.finish(r.id, 'done'); };
    work('cli', 'sess-a');
    work('cloud', 'sess-c');
    work('cli', 'sess-b');
    work('cli', 'sess-b');
    expect(reg.list().length).toBe(1);
    expect(open().sessions('O/R#1').map((s) => s.sessionId)).toEqual(['sess-a', 'sess-b']);
    reg.forgetSessions('o/r#1');
    expect(reg.sessions('o/r#1')).toEqual([]);
    expect(open().sessions('o/r#1')).toEqual([]);
    work('cli', 'sess-d');
    expect(reg.sessions('o/r#1').map((s) => s.sessionId)).toEqual(['sess-d']);
  });
});
