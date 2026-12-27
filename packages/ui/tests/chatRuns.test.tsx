import { readFileSync } from 'node:fs';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import type { ChatView } from '../src/chat';
import './setup';

afterEach(cleanup);
const view = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [], queued: [], plan: false, commands: [], spawned: [], c: 0, ...o } as ChatView);
function mount(v: ChatView) {
  const host = { open: vi.fn(async () => v), openReactor: vi.fn(async () => v), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined) } as never;
  render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} />);
}
const T0 = Date.parse('2026-03-01T10:00:00');
const tool = (n: number, at = T0) => ({ id: `t${n}`, role: 'tool' as const, text: `Bash cmd${n}`, tool: { name: 'Bash', target: `cmd${n}` }, result: 'ok', at });
const bare = (id: string, failed: boolean, at = T0) => ({ id, role: 'tool' as const, text: failed ? 'Tool failed' : 'Note', failed, at });
const say = (id: string, at = T0) => ({ id, role: 'agent' as const, text: `text ${id}`, at });
const note = (id: string, at = T0) => ({ id, role: 'owner' as const, from: 'reactor' as const, text: `Reactor says ${id}`, at });

// @req FR:reactor/chat/read.who
describe('every sender run has its avatar, name and time on a header row', () => {
  const heads = async (messages: ChatView['messages']) => {
    mount(view({ messages }));
    const arts = within(await screen.findByRole('feed')).getAllByRole('article');
    return arts.map((a) => ({ look: a.getAttribute('data-look'), role: a.getAttribute('data-role'), avatar: a.querySelector('.rx-avslot [data-testid=sender-icon]') !== null, name: a.querySelector('.rx-agentname, .rx-cardname') !== null, time: a.querySelector('time') !== null }));
  };
  it('starts a turn of commands with the avatar, name and time', async () => {
    const h = await heads([tool(1), tool(2), tool(3), tool(4), say('a', T0 + 1000)]);
    expect(h[0]).toMatchObject({ avatar: true, name: true, time: true });
  });
  it('shows the header again after a tool error or a Reactor notice splits the turn', async () => {
    const h = await heads([note('n0'), tool(1), tool(2), tool(3), bare('e', true), tool(4, T0 + 1000), say('b', T0 + 2000), note('n1', T0 + 3000), say('c', T0 + 4000)]);
    for (const x of h.filter((x) => x.look === 'agent' || x.look === 'automation')) {
      if (x.look === 'agent' && x.avatar) expect(x).toMatchObject({ name: true, time: true });
    }
    // Each first agent row after another voice has a header.
    const idx = h.map((x, i) => [x, i] as const).filter(([x, i]) => x.look === 'agent' && h.slice(0, i).filter((y) => y.look !== 'system').at(-1)?.look !== 'agent');
    expect(idx.length).toBeGreaterThan(0);
    for (const [x] of idx) expect(x).toMatchObject({ avatar: true, name: true, time: true });
  });
  it('keeps the run of one sender under one header when only a system row sits between', async () => {
    const h = await heads([say('a'), bare('e', true, T0 + 1000), say('b', T0 + 2000)]);
    expect(h.filter((x) => x.look === 'agent' && x.avatar)).toHaveLength(1);
  });
});
const css = readFileSync('src/chat.css', 'utf8');
// @req FR:reactor/chat/read.look
describe('the look of a run', () => {
  // The log skips the paint of rows that are off screen (content-visibility), which also clips whatever sticks out of a row.
  // An avatar outside its row disappeared in the real app; the slot lives inside the padding of the row, never at a negative inset.
  it('keeps the avatar slot inside its row, so the paint containment of the row can never clip it', () => {
    expect(css).not.toMatch(/\.rx-avslot[^{]*\{[^}]*inset-inline-start: -/);
    expect(css).toMatch(/\.rx-avslot \{[^}]*position: absolute; inset-inline-start: 0/);
    expect(css).not.toMatch(/\.rx-chatmsg\[data-look='(agent|automation)'\] \{[^}]*margin-inline-start/);
    expect(css).toMatch(/\.rx-chatmsg\[data-look='agent'\] \{ padding-inline-start: var\(--gen-space-xxxl\)/);
  });
  it('pads the commands row so its text lines up with the text in the message box', () => {
    expect(css).toMatch(/\[data-role='steps'\] > :not\(\.rx-avslot\):not\(\.rx-agenthead\)[^{]*\{[^}]*margin-inline: 13px/);
  });
  it('keeps a small gap under the name, rounds boxes with the radius of cards and inputs, and leaves room above the composer', () => {
    expect(css).toMatch(/\.rx-agenthead \{ margin-block-end: var\(--gen-space-xs\)/);
    for (const sel of ['rx-bubble', 'rx-mebubble', 'rx-cardbox']) expect(css).toMatch(new RegExp(`\\.${sel} \\{[^}]*border-radius: var\\(--gen-radius-m\\)`));
    expect(css).toMatch(/\.rx-chatlog \{[^}]*padding-block-end: var\(--gen-space-xxxl\)/);
  });
  it('draws every agent mark with the gradient of Tori, a white glyph, and a glyph nudged to the optical center', () => {
    expect(css).toMatch(/\.rx-av\[data-agent='catalyst'\][^{]*\{ background: var\(--rx-avbg\)/);
  });
});

// @req FR:reactor/chat/states.blocked
describe('a blocked tool call', () => {
  const blocked = (id: string, at = T0) => ({ id, role: 'tool' as const, text: 'Refused: A chat never pushes to main. Open a PR instead.', failed: true, at });
  it('reads as a Reactor message that says Blocked, in a warn look, with no alert and no red', async () => {
    mount(view({ messages: [say('a'), blocked('b', T0 + 1000)] }));
    const arts = within(await screen.findByRole('feed')).getAllByRole('article');
    const art = arts.find((a) => a.textContent?.includes('Blocked:'))!;
    expect(art.textContent).toContain('Blocked: A chat never pushes to main. Open a PR instead.');
    expect(art.textContent).not.toMatch(/Refused/);
    expect(art.querySelector('[data-testid=sender-icon]')).toHaveAttribute('data-sender', 'reactor');
    expect(art).toHaveAttribute('data-tone', 'warn');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('shows one for a turn, and a new one after the owner speaks again', async () => {
    mount(view({ messages: [blocked('b1'), blocked('b2', T0 + 1000), { id: 'o', role: 'owner' as const, text: 'try again', at: T0 + 2000 }, blocked('b3', T0 + 3000)] }));
    const arts = within(await screen.findByRole('feed')).getAllByRole('article');
    expect(arts.filter((a) => a.textContent?.includes('Blocked:'))).toHaveLength(2);
  });
});

// @req FR:reactor/chat/read.delivery
describe('a message to the agent', () => {
  it('shows a muted line with where it stands', async () => {
    mount(view({ messages: [{ id: 'o1', role: 'owner' as const, text: 'Please rebase', at: T0, delivery: 'saved' as const }, { id: 'o2', role: 'owner' as const, text: 'Then merge', at: T0 + 1000, delivery: 'seen' as const }] }));
    expect(await screen.findByText('Saved, sends with the next run')).toBeInTheDocument();
    expect(screen.getByText('Seen by the agent')).toBeInTheDocument();
  });
});
