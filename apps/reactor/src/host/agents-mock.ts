/**
 * Session tools for the mock shell: three agents with fixed answers, so the page can be shown with no Claude Desktop.
 * A message to the release manager is held for approval, as a session in a stricter permission mode holds it.
 */
import type { SessionEvent, SessionInfo, SessionTools } from './agents';

export function mockSessionTools(now: () => number = Date.now): SessionTools {
  const at = (minAgo: number) => new Date(now() - minAgo * 60_000).toISOString();
  const link = (id: string) => `claude://claude.ai/epitaxy/local_${id}`;
  const sessions: SessionInfo[] = [
    { id: 'local_lead', title: 'Catalyst lead', folder: 'catalyst', lastActivity: at(2), working: true, state: 'working', live: true, link: link('lead'), mode: 'acceptEdits' },
    { id: 'local_rm', title: 'Release manager', folder: 'catalyst', lastActivity: at(30), working: false, state: 'idle', live: true, link: link('rm') },
    { id: 'local_v16', title: '🧰 v16', folder: 'catalyst', lastActivity: at(8), working: false, state: 'unread', live: true, link: link('v16'), prNumber: 16 },
  ];
  const events: Record<string, SessionEvent[]> = {
    local_lead: [{ at: at(3), kind: 'message', from: 'agent', text: 'Reviewing the last three PRs of v16.' }],
    local_rm: [{ at: at(30), kind: 'message', from: 'agent', text: 'The prep PR is merged.' }],
    local_v16: [{ at: at(9), kind: 'message', from: 'agent', text: 'Two PRs wait for your decision.', level: 'needs-you' }, { at: at(8), kind: 'message', from: 'agent', text: 'CI is green for v16.' }],
  };
  return {
    bridge: () => ({ available: true }),
    list: async () => sessions.map((s) => ({ ...s })),
    events: async (id) => (events[id] ?? []).map((e) => ({ ...e })),
    send: async (id, text) => {
      const list = events[id] ?? (events[id] = []);
      list.push({ at: new Date(now()).toISOString(), kind: 'message', from: 'owner', text });
      // A session in a stricter mode waits for the owner to approve the message.
      const s = sessions.find((x) => x.id === id);
      if (s && id === 'local_rm') s.state = 'needs_input';
    },
  };
}
