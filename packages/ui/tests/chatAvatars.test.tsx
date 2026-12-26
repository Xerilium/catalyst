import { readFileSync } from 'node:fs';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import { Avatar } from '../src/chatParts';
import { commandsOf, slashMatches } from '../src/slash';
import type { ChatHost, ChatView } from '../src/chat';
import './setup';

afterEach(cleanup);
const css = readFileSync('src/chat.css', 'utf8');
const view = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: true, ...o });
function mount(v: ChatView) {
  const host = { open: vi.fn(async () => v), openReactor: vi.fn(async () => v), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined) } as unknown as ChatHost;
  render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} />);
}

describe('chat avatars', () => {
  /** @req FR:reactor/chat/read.look.avatar */
  it('draws every sender mark through the one Avatar, built on the Fluent Avatar, in a 24px slot', () => {
    const { container } = render(<>{(['reactor', 'catalyst', 'claude', 'owner'] as const).map((f) => <Avatar key={f} from={f} size={24} />)}</>);
    const all = [...container.querySelectorAll('[data-testid=sender-icon]')];
    expect(all).toHaveLength(4);
    for (const a of all) {
      expect(a.querySelector('.fui-Avatar')).not.toBeNull();
      expect(a.querySelector('svg')).not.toBeNull();
      expect(a).toHaveAttribute('data-size', '24');
    }
  });
  /** @req FR:reactor/chat/read.look.avatar */
  it('shows the mark of the sender on an automated card, in the same avatar slot as the agent, before the name', async () => {
    mount(view({ messages: [{ id: 'a', role: 'owner', from: 'catalyst', text: 'run it' }, { id: 'b', role: 'owner', from: 'reactor', text: 'sweep' }] }));
    const arts = within(await screen.findByRole('feed')).getAllByRole('article');
    for (const [i, who] of [[0, 'catalyst'], [1, 'reactor']] as const) {
      const head = arts[i]!.querySelector('.rx-cardhead')!;
      const icon = head.querySelector('[data-testid=sender-icon]')!;
      expect(icon).toHaveAttribute('data-sender', who);
      expect(icon).toHaveAttribute('data-size', '24');
      expect(icon.nextElementSibling).toHaveClass('rx-cardname');
      expect(icon.querySelector('svg')).not.toBeNull();
    }
    expect(css).not.toMatch(/\.rx-cardmark/);
  });
  /** @req FR:reactor/chat/read.look.align */
  it('caps the blocks at 80% of the pane and 640px, the agent at the start and the owner at the end', () => {
    expect(css).toMatch(/\.rx-chat \{ --rx-blockmax: min\(80%, 640px\); \}/);
    expect(css).toMatch(/\.rx-chatmsg\[data-look='me'\] \{ align-self: flex-end; max-width: var\(--rx-blockmax\)/);
    expect(css).toMatch(/\.rx-chatmsg\[data-look='agent'\] \{ align-self: flex-start; max-width: var\(--rx-blockmax\)/);
  });
});

describe('slash list', () => {
  /** @req FR:reactor/chat/composer.slash.catalyst */
  it('lists the Catalyst skills of the session first, above the commands of the chat and the rest', () => {
    const all = commandsOf(['review', 'catalyst:pr-sweep', 'init', 'catalyst:fix', 'catalyst:create'], false);
    const names = slashMatches('/', all).map((c) => c.name);
    expect(names.slice(0, 3)).toEqual(['catalyst:pr-sweep', 'catalyst:fix', 'catalyst:create']);
    expect(names.indexOf('clear')).toBeGreaterThan(2);
    expect(commandsOf(['review'], false).some((c) => c.name.startsWith('catalyst:'))).toBe(false);
  });
  /** @req FR:reactor/chat/composer.slash.catalyst */
  it('still filters by the letters typed and shows a Catalyst skill by its short name too', () => {
    const all = commandsOf(['catalyst:pr-sweep', 'catalyst:fix', 'fix-it'], false);
    expect(slashMatches('/cat', all).map((c) => c.name)).toEqual(['catalyst:pr-sweep', 'catalyst:fix']);
    expect(slashMatches('/fix', all).map((c) => c.name)).toEqual(['catalyst:fix', 'fix-it']);
  });
});
