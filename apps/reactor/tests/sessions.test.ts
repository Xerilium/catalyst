import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { readSessions, withSessions } from '../src/host/sessions';

const row = (n: number, repo = 'acme/app', agent?: string): QueueRow => ({ url: `https://github.com/${repo}/pull/${n}`, repo, number: n, title: 't', action: 'review', reason: '', minutes: 1, collection: 'P', detail: { subject: 't', ...(agent ? { agent, agentTitle: 'Reported' } : {}) } });
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows, pendingLive: [], stalled: 0, hidden: 0 });
const S = [
  { url: 'claude://open/1', title: 'Open one', prNumber: 1, cwd: '/home/me/dev/app' },
  { url: 'claude://old/1', title: 'Old one', archived: true, prNumber: 1, cwd: '/home/me/dev/app' },
  { url: 'claude://other/2', title: 'Other repo', prNumber: 2, cwd: '/home/me/dev/lib' },
];

describe('sessions', () => {
  // @req FR:reactor/queue-feed/sessions
  // @req FR:reactor/queue/rows.agent.found
  it('matches a session to a PR by number and checkout folder', () => {
    const out = withSessions(list([row(1), row(2), row(3)]), S, '/home/me/dev');
    expect(out.rows[0]!.detail).toMatchObject({ agent: 'claude://open/1', agentTitle: 'Open one' });
    expect(out.rows[1]!.detail?.agent).toBeUndefined();
    expect(out.rows[2]!.detail?.agent).toBeUndefined();
  });
  // @req FR:reactor/queue-feed/sessions.folder
  it('matches by a folder part named for the repo when no checkouts folder is set', () => {
    const out = withSessions(list([row(1), row(2)]), S, '');
    expect(out.rows[0]!.detail?.agent).toBe('claude://open/1');
    expect(out.rows[1]!.detail?.agent).toBeUndefined();
  });
  // @req FR:reactor/queue-feed/sessions.skip
  it('skips an archived session', () => {
    const only = withSessions(list([row(1)]), [S[1]!], '/home/me/dev');
    expect(only.rows[0]!.detail?.agent).toBeUndefined();
  });
  // @req FR:reactor/queue/rows.agent.source
  it('keeps the session a report names', () => {
    const out = withSessions(list([row(1, 'acme/app', 'claude://report/1')]), S, '/home/me/dev');
    expect(out.rows[0]!.detail).toMatchObject({ agent: 'claude://report/1', agentTitle: 'Reported' });
  });
  // @req FR:reactor/queue-feed/sessions.file
  it('reads sessions.json, and none when the file is missing or wrong', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rx-'));
    const f = join(dir, 'sessions.json');
    expect(readSessions(f)).toEqual([]);
    writeFileSync(f, JSON.stringify([...S, { url: 3 }, 'x', { url: 'http://bad', prNumber: 1, cwd: '/x' }]));
    expect(readSessions(f)).toHaveLength(3);
    writeFileSync(f, '{"a":1}');
    expect(readSessions(f)).toEqual([]);
  });
});
