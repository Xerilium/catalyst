/**
 * Session tools for the mock shell: three agents with fixed answers, so the page can be shown with no Claude Desktop.
 * A message to the release manager is held for approval, as a session in a stricter permission mode holds it.
 */
import type { SessionEvent, SessionInfo, SessionTools } from './agents';

export function mockSessionTools(now: () => number = Date.now): SessionTools {
  const at = (minAgo: number) => new Date(now() - minAgo * 60_000).toISOString();
  const sessions: SessionInfo[] = [
    { id: 'mock_lead', title: 'Catalyst lead', folder: 'catalyst', lastActivity: at(2), working: true, mode: 'acceptEdits' },
    { id: 'mock_rm', title: 'Release manager', folder: 'catalyst', lastActivity: at(30), working: false, mode: 'default' },
    { id: 'mock_v16', title: '🧰 v16', folder: 'catalyst', lastActivity: at(8), working: false, mode: 'plan' },
  ];
  const events: Record<string, SessionEvent[]> = {
    mock_lead: [{ at: at(3), kind: 'message', from: 'agent', text: 'Reviewing the last three PRs of v16.' }],
    mock_rm: [{ at: at(30), kind: 'message', from: 'agent', text: 'The prep PR is merged.' }],
    mock_v16: [{ at: at(9), kind: 'message', from: 'agent', text: 'Two PRs wait for your decision.', level: 'needs-you' }, { at: at(8), kind: 'message', from: 'agent', text: 'CI is green for v16.' }],
  };
  return {
    bridge: () => ({ available: true }),
    list: async () => sessions.map((s) => ({ ...s })),
    events: async (id) => (events[id] ?? []).map((e) => ({ ...e })),
    send: async (id, text) => {
      const list = events[id] ?? (events[id] = []);
      list.push({ at: new Date(now()).toISOString(), kind: 'message', from: 'owner', text });
      if (id === 'mock_rm') list.push({ at: new Date(now() + 1).toISOString(), kind: 'held', text: 'Read message' });
    },
  };
}
