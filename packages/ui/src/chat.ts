/**
 * What the chat panel reads from the host. The shapes match the chat routes of the host.
 * @req FR:reactor/chat/$chat-view
 */
export type ChatNext = 'Try again' | 'Sign in to Claude Code' | 'Wait for the run' | 'Open monitoring';

/** Who wrote a message: the owner, Reactor, Catalyst, an AI by name, or another agent. @req FR:reactor/chat/who.agents */
export type ChatSender = 'owner' | 'reactor' | 'catalyst' | 'claude' | 'gemini' | 'copilot' | 'codex' | 'agent';

/** Whether the agent of a PR is working, available to resume, or offline. @req FR:reactor/chat/presence.states */
export type ChatPresence = 'working' | 'available' | 'offline';

export interface ChatMessage { id: string; role: 'owner' | 'agent' | 'tool'; /** Who wrote an owner-side message; the owner when absent. */ from?: ChatSender; text: string; tool?: { name: string; target?: string }; result?: string; failed?: boolean; streaming?: boolean }
export interface ChatPermission { id: string; tool: string; target?: string }

export interface ChatView {
  chatId: string; kind: 'pr' | 'reactor' | 'repo'; title: string; prNumber?: number; repo: string;
  state: 'idle' | 'busy' | 'turn' | 'error';
  presence: ChatPresence;
  busyBy?: { runId: string; action: string };
  messages: ChatMessage[]; pending: ChatPermission[]; queued: string[];
  model?: string; effort?: string; plan: boolean; commands: string[];
  spawned: { chatId: string; repo: string }[]; canDesktop: boolean;
  /** The model and effort in use when the chat sets none. */
  defaultModel?: string; defaultEffort?: string;
  notice?: string; error?: { text: string; next: ChatNext };
}

export type ChatEvent = { type: 'view'; view: ChatView } | { type: 'delta'; id: string; text: string };

/** A refusal of the host, with the next action it names. */
export class ChatFail extends Error { constructor(message: string, readonly next?: ChatNext) { super(message); } }

export interface ChatHost {
  open(repo: string, prNumber: number): Promise<ChatView>;
  /** The state of the agent of a PR, with no chat opened. @req FR:reactor/chat/presence.states.http */
  presence?(repo: string, prNumber: number): Promise<ChatPresence>;
  /** The Reactor chat, which keeps one session of its own. @req FR:reactor/chat/kinds.reactor */
  openReactor(): Promise<ChatView>;
  /** A chat that is open already, such as a session a chat started. @req FR:reactor/chat/open.@http.view */
  attach(chatId: string): Promise<ChatView>;
  /** Opens the session in Claude Desktop, on the explicit choice of the owner. @req FR:reactor/chat/open.@http.desktop */
  desktop(chatId: string): Promise<void>;
  send(chatId: string, input: { text: string; attachments?: { mediaType: string; data: string }[]; interruptRun?: boolean }): Promise<void>;
  interrupt(chatId: string): Promise<void>;
  answer(chatId: string, requestId: string, decision: 'allow' | 'always' | 'deny'): Promise<void>;
  settings(chatId: string, patch: { model?: string; effort?: string; plan?: boolean }): Promise<ChatView>;
  close(chatId: string): Promise<void>;
  /** Streams the events of a chat; answers how to stop. */
  stream(chatId: string, fn: (e: ChatEvent) => void): () => void;
  /** Starts the sign-in of Claude Code. */
  signIn?(): Promise<void>;
}
