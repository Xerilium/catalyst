import type { AgentSdk, SdkMessage } from './types';

const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const CODE = "export function sum(xs: number[]): number {\n  return xs.reduce((a, b) => a + b, 0);\n}\n\nconst total = sum([1, 2, 3]);\nconsole.log(total);";
const LONG = Array.from({ length: 16 }, (_, i) => `Finding ${i + 1}: The check on line ${40 + i} reads the value before the cache fills, so a cold start returns the old answer.`).join('\n\n');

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
        // `md` gets a reply with the markdown edge cases: nested and task lists, a quote, a rule, an image, a long link, and wide code.
        if (/\bmd\b/.test(text)) {
          const md = '## Edge cases\n\n- [x] done\n- [ ] open\n  - nested\n    - deeper\n\n> A quote with **bold**\n> over two lines\n\n---\n\n![the chart](https://example.com/chart.png) and ~~old~~ new\n\nhttps://example.com/a/very/long/link/that/keeps/going/and/going/and/going/and/going/and/going/and/going/index.html?with=query&and=more\n\n```ts\nconst wide = "' + 'x'.repeat(140) + '";\n```';
          yield { type: 'assistant', uuid: `mock-md-${Date.now()}`, session_id: 'mock-session-0001', message: { content: [{ type: 'text', text: md }] } };
          yield { type: 'result', subtype: 'success', is_error: false, result: md, session_id: 'mock-session-0001' };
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
          for (let i = 1; i <= 12; i += 1) { const piece = `Paragraph ${i}: The cache fills after the first read.\n\n`; all += piece; yield { type: 'stream_event', session_id: 'mock-session-0001', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } } }; await sleep(700); }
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
    transcript: async (id) => (id === MOCK_PR_SESSION ? mockHistory() : id === MOCK_LONG_SESSION ? mockLongHistory() : []),
  };
}

/** The session of PR 3 in the mock shell: 640 messages over ten days, to try paging. */
export const MOCK_LONG_SESSION = 'mock-long-session';

function mockLongHistory(): SdkMessage[] {
  const out: SdkMessage[] = [];
  const t0 = Date.now() - 10 * 86_400_000;
  for (let i = 0; i < 640; i += 1) {
    const ts = new Date(t0 + i * 1_350_000).toISOString();
    const owner = i % 2 === 0;
    out.push({ type: owner ? 'user' : 'assistant', uuid: `L${i}`, session_id: MOCK_LONG_SESSION, timestamp: ts, message: { content: owner ? `Question ${i / 2 + 1}: What about case ${i}?` : [{ type: 'text', text: `Answer ${(i + 1) / 2}: Case ${i - 1} is handled by the cache. See \`src/cache.ts\`.` }] } } as SdkMessage);
  }
  return out;
}

/** The session every PR has in the mock shell, so a PR chat opens with a realistic history. */
export const MOCK_PR_SESSION = 'mock-pr-session';

/** A transcript over three days: the owner, a Reactor command, tool groups, a table, code, a long thread. */
function mockHistory(): SdkMessage[] {
  // Whole days back at a fixed hour, so the history spans the same calendar days at any time of day. Today is never in the future.
  const at = (d: number, min: number) => { const t = new Date(); t.setHours(d === 0 ? 0 : 12, 0, 0, 0); t.setDate(t.getDate() - d); return new Date(Math.min(Date.now(), t.getTime() + min * 60_000)).toISOString(); };
  const out: SdkMessage[] = [];
  let n = 0;
  const say = (role: 'user' | 'assistant', text: string, ts: string) => out.push({ type: role, uuid: `h${n++}`, session_id: MOCK_PR_SESSION, timestamp: ts, message: { content: role === 'user' ? text : [{ type: 'text', text }] } } as SdkMessage);
  const step = (tool: string, input: Record<string, unknown>, result: string, ts: string) => {
    const id = `ht${n++}`;
    out.push({ type: 'assistant', uuid: `h${n++}`, session_id: MOCK_PR_SESSION, timestamp: ts, message: { content: [{ type: 'tool_use', id, name: tool, input }] } } as SdkMessage);
    out.push({ type: 'user', uuid: `h${n++}`, session_id: MOCK_PR_SESSION, timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content: result }] } } as SdkMessage);
  };
  say('user', 'Why does the build fail on the cold cache?', at(3, 0));
  step('Read', { file_path: 'src/cache.ts' }, 'cache.ts: 88 lines', at(3, 1));
  step('Grep', { pattern: 'warm', path: 'src' }, '3 matches', at(3, 1));
  say('assistant', 'The check reads the value before the cache fills. I will fix the order and push.', at(3, 3));
  say('user', '<command-name>/catalyst:fix-pr</command-name>\nUpdate the PR from the review comments.\nRun the tests before you push.\nNever merge.', at(1, 0));
  for (const f of ['ci.log', 'FocusView.tsx', 'paneDock.tsx']) step('Read', { file_path: `src/${f}` }, `${f}: 120 lines`, at(1, 2));
  step('Bash', { command: 'pnpm test' }, '1 failed, 214 passed', at(1, 4));
  step('SendMessage', { to: 'Lead', message: 'Tests pass on my side.' }, 'sent', at(1, 5));
  say('assistant', `## What changed\n\nI read the cache first, then checked.\n\n| File | Change | Lines |\n| --- | --- | --- |\n| src/cache.ts | read before check | 12 |\n| tests/cache.test.ts | cold start case | 30 |\n\n\`\`\`ts\n${CODE}\n\`\`\``, at(1, 8));
  say('assistant', LONG, at(0, 0));
  return out;
}
