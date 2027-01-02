import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import { Avatar } from '../src/chatParts';
import { MARKS, senderName } from '../src/senders';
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
  /** @req FR:reactor/chat/who.merge */
  it('names Claude and Catalyst as one sender with one mark', () => {
    expect(senderName('claude')).toBe(senderName('catalyst'));
    expect(MARKS.claude).toBe(MARKS.catalyst);
  });
  /** @req FR:reactor/chat/composer.open */
  it('puts the focus in the box when the chat opens', async () => {
    mount(view());
    await screen.findByRole('feed');
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe('TEXTAREA'));
  });
  /** @req FR:reactor/chat/read.look.avatar */
  it('draws every sender mark through the one Avatar, a plain gradient circle, in a 24px slot', () => {
    const { container } = render(<>{(['reactor', 'catalyst', 'claude', 'owner'] as const).map((f) => <Avatar key={f} from={f} size={24} />)}</>);
    const all = [...container.querySelectorAll('[data-testid=sender-icon]')];
    expect(all).toHaveLength(4);
    for (const a of all) {
      expect(a.querySelector('.rx-avf')).not.toBeNull();
      expect(a.querySelector('svg')).not.toBeNull();
      expect(a).toHaveAttribute('data-size', '24');
    }
  });
  /** @req FR:reactor/chat/read.look.avatar */
  it('shows the mark of the sender on an automated card, in the same avatar slot as the agent, before the name', async () => {
    mount(view({ messages: [{ id: 'a', role: 'owner', from: 'catalyst', text: 'run it' }, { id: 'b', role: 'owner', from: 'reactor', text: 'sweep' }] }));
    const arts = within(await screen.findByRole('feed')).getAllByRole('article');
    for (const [i, who] of [[0, 'catalyst'], [1, 'reactor']] as const) {
      const icon = arts[i]!.querySelector('.rx-avslot [data-testid=sender-icon]')!;
      expect(icon).toHaveAttribute('data-sender', who);
      expect(icon).toHaveAttribute('data-size', '24');
      expect(arts[i]!.querySelector('.rx-cardhead .rx-cardname')).not.toBeNull();
      expect(icon.querySelector('svg')).not.toBeNull();
    }
    expect(css).not.toMatch(/\.rx-cardmark/);
  });
  /** @req FR:reactor/chat/read.look.align */
  it('uses the whole pane: blocks up to 90% with no pixel cap and no centered column, the agent at the start and the owner at the end', () => {
    expect(css).toMatch(/\.rx-chat \{ --rx-blockmax: 90%; \}/);
    expect(css).not.toMatch(/--rx-blockmax: min\(/);
    expect(css).not.toMatch(/\(100% - 720px\)/);
    expect(css).not.toMatch(/\.rx-fade \{[^}]*max-width: 68ch/);
    expect(css).toMatch(/\.rx-chatmsg\[data-look='me'\] \{ align-self: flex-end; max-width: var\(--rx-blockmax\)/);
    expect(css).toMatch(/\.rx-chatmsg\[data-look='agent'\] \{ align-self: flex-start; max-width: var\(--rx-blockmax\)/);
  });
  /** @req FR:reactor/chat/read.look.gutter */
  it('keeps the time out of every message block: above the owner bubble and above the agent bubble', async () => {
    mount(view({ messages: [{ id: 'a', role: 'owner', from: 'owner', text: 'mine', at: 1_700_000_000_000 }, { id: 'b', role: 'agent', text: 'theirs', at: 1_700_000_060_000 }] }));
    const arts = within(await screen.findByRole('feed')).getAllByRole('article');
    for (const [a, box] of [[arts[0]!, '.rx-mebubble'], [arts[1]!, '.rx-bubble']] as const) {
      const bubble = a.querySelector(box)!;
      expect(bubble.querySelector('time')).toBeNull();
      const t = a.querySelector('time')!;
      expect(t.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(css).toMatch(/\.rx-mehead \{[^}]*justify-content: flex-end/);
    expect(arts[1]!.querySelector('.rx-avslot [data-testid=sender-icon]')).not.toBeNull();
  });
  /** @req FR:reactor/chat/read.dateline */
  it('draws the day as a rule with the label on top, on the pane background', async () => {
    expect(css).toMatch(/\.rx-dateline::before \{[^}]*inset-inline: 0[^}]*border-block-start: 1px solid/);
    expect(css).toMatch(/\.rx-dateline span \{[^}]*position: relative[^}]*background: var\(--gen-color-surface-1\)/);
    expect(css).toMatch(/\.rx-chat \{[^}]*background: var\(--gen-color-surface-1\)/);
  });
});

describe('composer focus', () => {
  /** @req FR:reactor/chat/composer.focus */
  it('focuses the box on a click anywhere in the composer, but leaves a button to handle its own click', async () => {
    mount(view());
    const box = await screen.findByRole('textbox');
    const composer = box.closest('.rx-composer') as HTMLElement;
    expect(document.activeElement).not.toBe(box);
    fireEvent.click(composer);
    expect(document.activeElement).toBe(box);
    box.blur();
    const btn = composer.querySelector('button')!;
    fireEvent.click(btn);
    expect(document.activeElement).not.toBe(box);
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

// @req FR:reactor/chat/read.look.group
describe("one header for each run of one sender", () => {
  const T0 = Date.parse("2026-03-01T10:00:00");
  const tool = (n: number, at = T0) => ({ id: "t" + n, role: "tool" as const, text: "Bash cmd" + n, tool: { name: "Bash", target: "cmd" + n }, result: "ok", at });
  const say = (id: string, at = T0, role: "agent" | "owner" = "agent") => ({ id, role, text: "text " + id, at });
  const headed = async (messages: ChatView["messages"]) => {
    mount(view({ messages }));
    const arts = within(await screen.findByRole("feed")).getAllByRole("article");
    return arts.map((a) => a.querySelector(".rx-agenthead .rx-agentname") !== null || a.querySelector(".rx-agenthead") !== null);
  };
  it("puts the header on the commands when a turn opens with commands, then none on the text", async () => {
    const h = await headed([tool(1), tool(2), tool(3), tool(4), tool(5), say("a")]);
    expect(h).toEqual([true, false]);
  });
  it("keeps text, commands, and thinking under one header", async () => {
    const h = await headed([say("a"), tool(1), tool(2), tool(3), tool(4)]);
    expect(h).toEqual([true, false]);
  });
  it("draws the header over a turn of commands only", async () => {
    expect(await headed([tool(1)])).toEqual([true]);
  });
  it("starts a new header when the sender changes, and when five minutes pass", async () => {
    const h = await headed([say("a"), say("b", T0 + 4 * 60000), say("c", T0 + 20 * 60000), say("d", T0 + 21 * 60000, "owner"), say("e", T0 + 22 * 60000)]);
    expect(h[0]).toBe(true);
    expect(h[1]).toBe(false);
    expect(h[2]).toBe(true);
    expect(h[4]).toBe(true);
  });
  it("keeps the commands, the text, and the name at one left edge", () => {
    expect(css).toContain(".rx-chatmsg[data-look='agent'] { padding-inline-start: var(--gen-space-xxxl);");
    // The label of the live step shares the column of the step text. @req FR:reactor/chat/think.mark
    expect(css).toContain("> :not(.rx-avslot):not(.rx-agenthead) { margin-inline: 13px; }");
    expect(css).toContain("padding-inline-start: calc(var(--gen-space-xxxl) + 13px);");
    expect(css).toContain(".rx-thinkhead { position: relative; padding-inline-start: var(--gen-space-xxxl);");
    expect(css).not.toMatch(/\[data-role='steps?'\][^{]*\{[^}]*margin-inline-start/);
  });
});
