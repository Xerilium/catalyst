import { describe, expect, it } from 'vitest';
import { fromTranscript } from '../src/host/chat/history';
import * as safety from '../src/host/driver/safety';

const say = (content: string) => fromTranscript([{ type: 'user', uuid: 'u1', message: { content } }] as never);

// @req FR:reactor/chat/who.automation.source
describe('who wrote a line of a session', () => {
  it('shows a helper report as one step, not as a message', () => {
    const [m] = say('<task-notification>\n<status>completed</status>\n<summary>Agent "Update PR 2523" finished</summary>\n<result>No threads need a response.</result>\n</task-notification>');
    expect(m).toMatchObject({ role: 'tool', text: 'Helper finished: Update PR 2523', tool: { name: 'Helper finished', target: 'Update PR 2523' }, result: 'No threads need a response.' });
  });
  it('shows every task that Reactor writes as Reactor, saved ones too', () => {
    for (const text of [safety.restateTask('x'), safety.STRAY_TASK, safety.buildFixTask('x'), safety.brokenInstallTask('x'), 'Reactor holds a question for the owner of this PR back, because']) {
      expect(say(text)[0]).toMatchObject({ role: 'owner', from: 'reactor' });
    }
  });
  it('drops the system lines of Claude Code', () => {
    expect(say('<system-reminder>be terse</system-reminder>')).toEqual([]);
    expect(say('<local-command-stdout></local-command-stdout>')).toEqual([]);
  });
  it('keeps a typed message as the owner', () => {
    expect(say('please fix the check')[0]).toMatchObject({ role: 'owner', from: 'owner' });
  });
});
