import type { AgentSdk, SdkMessage } from './types';

const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const CODE = "export function sum(xs: number[]): number {\n  return xs.reduce((a, b) => a + b, 0);\n}\n\nconst total = sum([1, 2, 3]);\nconsole.log(total);";
const LONG = Array.from({ length: 16 }, (_, i) => `Finding ${i + 1}: the check on line ${40 + i} reads the value before the cache fills, so a cold start returns the old answer.`).join('\n\n');

/**
 * A scripted SDK for `REACTOR_MOCK_RUNNER=1`: it starts no agent. A plain message gets one short reply.
 * `demo` gets a rich reply (prompt, steps, headings, a table, code, a long message), `slow` keeps one step running, `ask` asks two questions with the question tool, and `fail` stops with a rate limit error.
 */
export function mockSdk(): AgentSdk {
  return {
    query(prompt, o) {
      const text = typeof prompt === 'string' ? prompt : 'a message';
      async function* run(): AsyncGenerator<SdkMessage> {
        yield { type: 'system', subtype: 'init', session_id: 'mock-session-0001', slash_commands: ['review', 'sweep'] };
        if (/\bfail\b/.test(text)) throw new Error('usage limit reached');
        if (/\bslow\b/.test(text)) {
          yield { type: 'assistant', uuid: `mock-slow-${Date.now()}`, session_id: 'mock-session-0001', message: { content: [{ type: 'tool_use', id: 'tu-slow', name: 'Read', input: { file_path: 'src/FocusView.tsx' } }] } };
          await sleep(60_000);
        }
        if (/\bdemo\b/.test(text)) {
          yield { type: 'user', uuid: `mock-auto-${Date.now()}`, session_id: 'mock-session-0001', message: { content: '<command-name>/catalyst:fix-pr</command-name>\nUpdate the PR from the review comments.\nRun the tests before you push.\nNever merge.' } };
          for (const [i, f] of ['ci.log', 'FocusView.tsx', 'paneDock.tsx', 'chat.css'].entries()) {
            yield { type: 'assistant', uuid: `mock-step-${i}`, session_id: 'mock-session-0001', message: { content: [{ type: 'tool_use', id: `tu${i}`, name: 'Read', input: { file_path: `src/${f}` } }] } };
            yield { type: 'user', uuid: `mock-res-${i}`, session_id: 'mock-session-0001', message: { content: [{ type: 'tool_result', tool_use_id: `tu${i}`, content: `${f}: 120 lines` }] } };
          }
          const reply = `## What failed\n\nThe **tests** fail on a cold cache. Two things to know:\n\n- the cache fills after the first read\n- the check runs before that\n\n| File | Change |\n| --- | --- |\n| \`FocusView.tsx\` | read the cache first |\n| \`chat.css\` | none |\n\n| Check | Result | Duration | Where it ran and why it matters for the review |\n| --- | --- | --- | --- |\n| build | passed | 41s | the CI runner on the default pool, with the cache cold |\n| tests | failed | 1,204ms | the unit suite, on the cache path |\n\n\`\`\`ts\n${CODE}\n\`\`\`\n\n${LONG}`;
          yield { type: 'assistant', uuid: `mock-${Date.now()}`, session_id: 'mock-session-0001', message: { content: [{ type: 'text', text: reply }] } };
          yield { type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'mock-session-0001' };
          return;
        }
        // `ask` makes the agent ask the owner two questions with the question tool, and say what came back.
        if (/\bask\b/.test(text)) {
          const r = await o.canUseTool('AskUserQuestion', { questions: [
            { question: 'Which review thread should I escalate?', header: 'Thread', multiSelect: false, options: [{ label: 'Thread 1', description: 'The lint rule in chat.css' }, { label: 'Thread 2', description: 'The missing test for Skip' }] },
            { question: 'Which checks should run first?', multiSelect: true, options: [{ label: 'Lint' }, { label: 'Types' }, { label: 'Unit tests' }] },
          ] }, { signal: o.abort.signal });
          const said = r.behavior === 'allow' ? `You answered: ${JSON.stringify((r.updatedInput as { answers?: unknown } | undefined)?.answers ?? {})}` : 'You skipped the question.';
          yield { type: 'stream_event', session_id: 'mock-session-0001', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: said } } };
          yield { type: 'assistant', uuid: `mock-ask-${Date.now()}`, session_id: 'mock-session-0001', message: { content: [{ type: 'text', text: said }] } };
          yield { type: 'result', subtype: 'success', is_error: false, result: said, session_id: 'mock-session-0001' };
          return;
        }
        if (/\bgrow\b/.test(text)) {
          let all = '';
          for (let i = 1; i <= 12; i += 1) { const piece = `Paragraph ${i}: the cache fills after the first read.\n\n`; all += piece; yield { type: 'stream_event', session_id: 'mock-session-0001', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } } }; await sleep(700); }
          yield { type: 'assistant', uuid: `mock-g-${Date.now()}`, session_id: 'mock-session-0001', message: { content: [{ type: 'text', text: all }] } };
          yield { type: 'result', subtype: 'success', is_error: false, result: all, session_id: 'mock-session-0001' };
          return;
        }
        const reply = `This is a scripted reply to: ${text.slice(0, 80)}`;
        yield { type: 'stream_event', session_id: 'mock-session-0001', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: reply } } };
        yield { type: 'assistant', uuid: `mock-${Date.now()}`, session_id: 'mock-session-0001', message: { content: [{ type: 'text', text: reply }] } };
        yield { type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'mock-session-0001' };
      }
      return { [Symbol.asyncIterator]: () => run(), interrupt: async () => undefined, supportedCommands: async () => [{ name: 'review' }, { name: 'sweep' }] };
    },
    transcript: async () => [],
  };
}
