/** The chat panel over a fake host, for the browser scroll tests. The query names the case; `window.tick()` streams a reply. */
import { createRoot } from 'react-dom/client';
import { ChatPanel } from '../../src/ChatPanel';
import { setupGenesis } from '../../src';
import type { ChatEvent, ChatHost, ChatMessage, ChatView } from '../../src/chat';

const lines = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `${tag} line ${i + 1}`).join('\n\n');
const kind = new URLSearchParams(location.search).get('kind') ?? 'agent';
const short = (i: number): ChatMessage => ({ id: `s${i}`, role: i % 2 ? 'agent' : 'owner', text: `Short ${i}` });
const long: ChatMessage = kind === 'owner' ? { id: 'long', role: 'owner', text: lines('TOP', 200) }
  : kind === 'agent' ? { id: 'long', role: 'agent', text: lines('TOP', 200) }
  : { id: 'long', role: 'tool', text: 'Run', tool: { name: 'Bash', target: 'pnpm test' }, result: lines('TOP', 150), ...(kind === 'failed' ? { failed: true } : {}) };
const view: ChatView = { chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', queued: [], plan: false, commands: [], spawned: [], canDesktop: false, ...(kind === 'command' ? { activity: [{ id: 'run:1', ts: '2026-12-28T10:00:00Z', updated: '2026-12-28T10:00:00Z', kind: 'run', text: 'Run done', summary: 'Run done', state: 'done', actor: 'agent', key: 'acme/app#7', detail: { ranWith: 'claude -p', ranArgs: ['claude', '-p', '--append-system-prompt', lines('- TOP', 150), '--model', 'opus', '--allowedTools', Array.from({ length: 80 }, (_, i) => `Bash(tool ${i}:*)`).join(',')] } }] } : {}), messages: kind === 'history' ? Array.from({ length: 30 }, (_, i): ChatMessage => (i % 3 ? short(i) : { id: `h${i}`, role: 'agent', text: lines(`Reply ${i}`, 30) })) : [...Array.from({ length: 12 }, (_, i) => short(i)), long] };

let push: (e: ChatEvent) => void = () => undefined;
const host = { open: async () => view, stream: (_id: string, fn: (e: ChatEvent) => void) => { push = fn; return () => undefined; }, send: async () => undefined, desktop: async () => undefined } as unknown as ChatHost;
Object.assign(window, { tick: () => push({ type: 'delta', id: 'live', text: ' tick' }) });

void setupGenesis().then(() => createRoot(document.getElementById('root')!).render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="app#7" open={() => undefined} onClose={() => undefined} />));
