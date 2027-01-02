import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CommandView, commandText, parseCommand, rulesOf } from '../src/commandView';
import './setup';

const ARGS = ['claude', '-p', '--verbose', '--append-system-prompt', "Be terse.\n- Don't narrate; never `git push --force-with-lease`.", '--model', 'opus', '--effort', 'high', '--allowedTools', 'Read,Bash(ls:*)', '--disallowedTools', 'Bash(gh pr merge:*)', '--settings', '<hook>'];
const LINE = ARGS.join(' ');

// @req FR:reactor/chat/read.command
describe('the command of a run', () => {
  it('shows a short summary, and each part in its own section with one rule or flag per line', () => {
    const { container } = render(<CommandView text={LINE} args={ARGS} />);
    expect(screen.getByText('claude · opus · high effort · 2 tools allowed · 1 blocked')).toBeInTheDocument();
    expect([...container.querySelectorAll('.rx-cmdsec')].map((d) => [d.querySelector('button')!.textContent, d.querySelector('button')!.getAttribute('aria-expanded') === 'true', d.querySelector('.rx-cmdbody')!.textContent])).toEqual([
      ['Instructions', false, ARGS[4]], ['Allowed', false, 'Read\nBash(ls:*)'], ['Blocked', false, 'Bash(gh pr merge:*)'], ['Other flags', false, "-p\n--verbose\n--settings '<hook>'"],
    ]);
  });
  it('copies the command with each argument quoted for a shell', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<CommandView text={LINE} args={ARGS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
    expect(writeText).toHaveBeenCalledWith(commandText(LINE, ARGS));
    expect(commandText('', ['a', "it's here", 'x,y'])).toBe("a 'it'\\''s here' x,y");
  });
  it('reads an old record with no arguments by its known flags only, and copies it as recorded', () => {
    const c = parseCommand(LINE);
    expect(c.program).toBe('claude -p');
    expect(c.flags.find((f) => f.name === '--append-system-prompt')!.value).toBe(ARGS[4]);
    expect(commandText(LINE)).toBe(LINE);
  });
  it('shows a command with no such parts as one line, and keeps a comma inside a rule', () => {
    const { container } = render(<CommandView text="claude --cloud" />);
    expect(container.querySelector('code')!.textContent).toBe('claude --cloud');
    expect(container.querySelector('.rx-cmdsec')).toBeNull();
    expect(rulesOf('Read,Bash(a,b),Edit')).toEqual(['Read', 'Bash(a,b)', 'Edit']);
  });
});
