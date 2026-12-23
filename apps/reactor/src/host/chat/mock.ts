import type { AgentSdk, SdkMessage } from './types';

/** A scripted SDK for `REACTOR_MOCK_RUNNER=1`: it answers each message with one short reply and starts no agent. */
export function mockSdk(): AgentSdk {
  return {
    query(prompt) {
      const text = typeof prompt === 'string' ? prompt : 'a message';
      async function* run(): AsyncGenerator<SdkMessage> {
        const reply = `This is a scripted reply to: ${text.slice(0, 80)}`;
        yield { type: 'system', subtype: 'init', session_id: 'mock-session-0001', slash_commands: ['review', 'sweep'] };
        yield { type: 'stream_event', session_id: 'mock-session-0001', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: reply } } };
        yield { type: 'assistant', uuid: `mock-${Date.now()}`, session_id: 'mock-session-0001', message: { content: [{ type: 'text', text: reply }] } };
        yield { type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'mock-session-0001' };
      }
      return { [Symbol.asyncIterator]: () => run(), interrupt: async () => undefined, supportedCommands: async () => [{ name: 'review' }, { name: 'sweep' }] };
    },
    transcript: async () => [],
  };
}
