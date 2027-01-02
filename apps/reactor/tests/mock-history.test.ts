import { describe, expect, it } from 'vitest';
import { MOCK_PR_SESSION, mockSdk } from '../src/host/chat/mock';
import { fromTranscript } from '../src/host/chat/history';

// @req FR:reactor/chat/read.history
describe('the mock PR session', () => {
  it('has a history over several days with steps, a table, a Reactor line, and a long message', async () => {
    const list = fromTranscript(await mockSdk().transcript(MOCK_PR_SESSION, '/x'), { reactor: true });
    expect(list.some((m) => m.command?.name === '/catalyst:fix-pr' || m.command)).toBe(true);
    expect(list.some((m) => (m.text ?? '').includes('| File |'))).toBe(true);
    expect(list.filter((m) => m.role === 'tool').length).toBeGreaterThan(5);
    const days = new Set(list.filter((m) => m.at).map((m) => new Date(m.at!).toDateString()));
    expect(days.size).toBeGreaterThanOrEqual(3);
    expect(list.at(-1)?.text?.length).toBeGreaterThan(1500);
    expect(await mockSdk().transcript('other', '/x')).toEqual([]);
  });
});
