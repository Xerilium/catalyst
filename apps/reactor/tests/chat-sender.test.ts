import { describe, expect, it } from 'vitest';
import { fromTranscript, senderOf } from '../src/host/chat/history';

const user = (content: unknown, extra: Record<string, unknown> = {}) => ({ type: 'user', uuid: `u${Math.random()}`, message: { content }, ...extra });

describe('chat message senders', () => {
  // @req FR:reactor/chat/who.owner
  it('names the owner only for text the owner typed', () => {
    expect(senderOf('Why is CI red?')).toBe('owner');
    expect(senderOf('Claude, please look at this')).toBe('owner');
    expect(fromTranscript([user('Fix the test')])[0]).toMatchObject({ role: 'owner', from: 'owner' });
  });
  // @req FR:reactor/chat/who.automation
  it('names Catalyst for command and skill prompts', () => {
    expect(senderOf('<command-message>catalyst:pr-update</command-message>\n<command-name>/catalyst:pr-update</command-name>\n<command-args>acme/app#7</command-args>')).toBe('catalyst');
    expect(senderOf('Base directory for this skill: /x/skills/pr-update\n\nUpdate the PR')).toBe('catalyst');
    expect(senderOf('/catalyst:pr-review acme/app#7')).toBe('catalyst');
    expect(fromTranscript([user('x', { isMeta: true })])[0]).toMatchObject({ from: 'catalyst' });
  });
  // @req FR:reactor/chat/who.automation
  it('names Reactor for sweep prompts and other command prompts', () => {
    expect(senderOf('[Reactor] Sweep acme/app#7. Do not merge.')).toBe('reactor');
    expect(senderOf('<command-args>sweep acme/app#7</command-args>')).toBe('reactor');
    expect(senderOf('The context of this PR:\n#7')).toBe('owner');
  });
  // @req FR:reactor/chat/who.agents
  it('names the AI that wrote a prompt when the text says so', () => {
    expect(senderOf('[Gemini] Please check the build')).toBe('gemini');
    expect(senderOf('<copilot>Review this</copilot>')).toBe('copilot');
    expect(senderOf('[Codex] Run the tests')).toBe('codex');
    expect(senderOf('[Claude] Hand-off notes')).toBe('claude');
    expect(senderOf('[Some Agent] hello')).toBe('agent');
  });
  // @req FR:reactor/chat/who.agents
  it('treats a message of another origin as an agent', () => {
    expect(fromTranscript([user('done', { origin: { kind: 'task-notification' } })])[0]).toMatchObject({ from: 'agent' });
    expect(fromTranscript([user('hi', { origin: { kind: 'human' } })])[0]).toMatchObject({ from: 'owner' });
  });
  // @req FR:reactor/chat/read.noise
  it('drops the interrupted-step note from the feed', async () => {
    const { fromTranscript } = await import('../src/host/chat/history');
    const list = fromTranscript([
      { type: 'user', uuid: 'a', session_id: 's', message: { content: '[Request interrupted by user for tool use]' } },
      { type: 'user', uuid: 'b', session_id: 's', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
      { type: 'user', uuid: 'c', session_id: 's', message: { content: 'hello' } },
    ] as never);
    expect(list.map((m) => m.text)).toEqual(['hello']);
  });
});

// @req FR:reactor/chat/who.automation
// @req FR:reactor/chat/who.agents
describe('a slash-command invocation in a transcript', () => {
  const tag = '<command-message>catalyst:pr-sweep</command-message>\n<command-name>/catalyst:pr-sweep</command-name>\n<command-args>57</command-args>';
  const body = 'Base directory for this skill: /x/pr-sweep\n\n# PR sweep\nDo the sweep.';
  const ts = [
    { type: 'user', uuid: 'u1', session_id: 's', message: { content: tag } },
    { type: 'user', uuid: 'u2', session_id: 's', isMeta: true, message: { content: [{ type: 'text', text: body }] } },
    { type: 'assistant', uuid: 'a1', session_id: 's', message: { content: [{ type: 'text', text: 'Sweeping.' }] } },
  ] as never[];
  it('is one Reactor line with the command and its arguments when Reactor launched the run, with the skill prompt folded into it', () => {
    const list = fromTranscript(ts, { reactor: true });
    expect(list.map((m) => [m.role, m.from, m.text])).toEqual([['owner', 'reactor', '/catalyst:pr-sweep 57'], ['agent', undefined, 'Sweeping.']]);
    expect(list[0]).toMatchObject({ command: { name: '/catalyst:pr-sweep', args: '57' }, expansion: body });
  });
  it('is a line of the owner when the owner typed it in Claude Desktop', () => {
    expect(fromTranscript(ts)[0]).toMatchObject({ from: 'owner', text: '/catalyst:pr-sweep 57' });
  });
  it('drops a message with no text and no content', () => {
    const list = fromTranscript([{ type: 'user', uuid: 'e', session_id: 's', message: { content: [{ type: 'text', text: '  ' }] } }, { type: 'assistant', uuid: 'e2', session_id: 's', message: { content: [{ type: 'text', text: '' }] } }] as never[]);
    expect(list).toEqual([]);
  });
});

// @req FR:reactor/chat/who.command
describe('the command line Reactor shows', () => {
  const tagged = (name: string, args: string) => user(`<command-message>${name.replace(/^\//, '')}</command-message>\n<command-name>${name}</command-name>\n<command-args>${args}</command-args>`);
  it.each([
    ['review', '/catalyst:pr-review 2508 autonomous'],
    ['sweep', '/catalyst:pr-sweep 2508 autonomous'],
    ['loop', '/catalyst:pr-loop 2508'],
    ['update', '/catalyst:pr-update 2508'],
  ])('shows the exact command of a %s run, the first line of the prompt sent', (_k, sent) => {
    const [name, ...args] = sent.split(' ');
    const m = fromTranscript([tagged(name!, args.join(' '))], { reactor: true })[0]!;
    expect(m).toMatchObject({ from: 'reactor', text: sent });
  });
  it('never shows the alias of the repo that a model put in front of the number, and names the Catalyst command in full', () => {
    const m = fromTranscript([tagged('/pr-sweep', 'FTK 2508')], { reactor: true })[0]!;
    expect(m.text).toBe('/catalyst:pr-sweep 2508');
    expect(m.command).toEqual({ name: '/catalyst:pr-sweep', args: '2508' });
  });
  it('leaves the command of the owner and any other command as it was written', () => {
    expect(fromTranscript([tagged('/pr-sweep', 'FTK 2508')])[0]!.text).toBe('/pr-sweep FTK 2508');
    expect(fromTranscript([tagged('/deploy', 'FTK 2508')], { reactor: true })[0]!.text).toBe('/deploy FTK 2508');
  });
});
