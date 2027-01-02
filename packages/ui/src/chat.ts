/**
 * What the chat panel reads from the host. The shapes match the chat routes of the host.
 * @req FR:reactor/chat/$chat-view
 */
import type { AgentInfo } from './agents';
export type ChatNext = 'Try again' | 'Sign in to Claude Code' | 'Wait for the run' | 'Open monitoring';

/** Who wrote a message: the owner, Reactor, Catalyst, an AI by name, or another agent. @req FR:reactor/chat/who.agents */
export type ChatSender = 'owner' | 'reactor' | 'catalyst' | 'claude' | 'gemini' | 'copilot' | 'codex' | 'agent';

/** Whether the agent of a PR is working, available to resume, or offline. @req FR:reactor/chat/presence.states */
export type ChatPresence = 'working' | 'available' | 'offline';

export interface ChatMessage { id: string; role: 'owner' | 'agent' | 'tool'; /** Where a message to the agent stands: kept for the next run, delivered to it, or seen by it. @req FR:reactor/chat/read.delivery */ delivery?: 'saved' | 'delivered' | 'seen'; /** Who wrote an owner-side message; the owner when absent. */ from?: ChatSender; text: string; /** A slash command that started this line. @req FR:reactor/chat/who.automation */ command?: { name: string; args: string }; /** The skill prompt the command expanded to. */ expansion?: string; tool?: { name: string; target?: string }; result?: string; failed?: boolean; streaming?: boolean; /** When it was written, in ms. */ at?: number }

/** The PR a chat of Tori helps with: the PR, and the PR agent chat to read, as the host builds a read-only summary of it. @req FR:reactor/chat/tori.context */
export interface ToriContext { repo: string; number: number; chatId?: string }

export interface ActivityDetail { trigger?: string; asked?: string; reason?: string; by?: string; queuedAt?: string; startedAt?: string; endedAt?: string; durationMs?: number; outcome?: string; runId?: string; sessionId?: string; request?: string; ranWith?: string; ranArgs?: string[]; url?: string }
/** One event of the activity of a PR, as the host sends it. A row with the same `id` replaces the earlier one. @req FR:reactor/chat/read.activity */
export interface ActivityEvent {
  id: string; ts: string; updated: string; kind: string; text: string;
  state: 'requested' | 'queued' | 'started' | 'done' | 'failed' | 'cancelled' | 'held' | 'saved' | 'delivered' | 'acked' | 'info';
  actor: 'owner' | 'tori' | 'reactor' | 'agent'; key: string; reason?: string;
  /** The states the host recorded for the row, with their times and reasons. */
  trail?: { at: string; state: string; reason?: string; by?: string }[];
  /** One line for the row; it never names the PR of the chat, and holds the cause of a cancel or failure. */
  summary?: string;
  /** What the row shows on expand; each field is here only when the host recorded it. */
  detail?: ActivityDetail;
  by?: string;
  /** The host recorded no cause; only then does the page say so. */
  noReason?: boolean;
  /** A cloud run: the row is a separator line. */
  separator?: boolean;
  /** A separator line above the row, where the work moved. */
  before?: string;
}

export interface ChatView {
  chatId: string; kind: 'pr' | 'reactor' | 'repo' | 'agent'; title: string; prNumber?: number; repo: string;
  state: 'idle' | 'busy' | 'turn' | 'error';
  presence: ChatPresence;
  busyBy?: { runId: string; action: string };
  messages: ChatMessage[]; queued: string[];
  /** What happened for the PR, by time; it shows with no live session. @req FR:reactor/chat/read.activity */
  activity?: ActivityEvent[];
  model?: string; effort?: string; plan: boolean; commands: string[];
  spawned: { chatId: string; repo: string }[]; canDesktop: boolean;
  /** The model and effort in use when the chat sets none. */
  defaultModel?: string; defaultEffort?: string;
  notice?: string; error?: { text: string; next: ChatNext };
  /** An agent chat: the role, the permission mode of its session, its latest report, and a message it holds for approval. @req FR:reactor/releases/engage.status */
  agent?: { id: string; role?: string; mode?: string; status?: string; held?: { text: string }; /** A session Reactor did not start: its questions cannot show here. @req FR:reactor/chat/ask.external */ noAsk?: boolean };
  /** The PR Tori helps with, while the context is attached. @req FR:reactor/chat/tori.context */
  context?: { repo: string; number: number; sessionId?: string };
  /** A question of the agent that waits for the owner. @req FR:reactor/chat/ask.question */
  ask?: { id: string; from?: 'reactor'; questions: { fixed?: boolean; md?: boolean; /** The text the owner reads before they answer, such as what a click sends. */ context?: string; question: string; header?: string; multiSelect: boolean; options: { label: string; description?: string }[] }[] };
}

/** The agents of the owner, and the unread count of their messages. */
export interface AgentsHost {
  /** The agents in a scope (a release, repo or collection), or all of them. @req FR:reactor/releases/engage.open */
  list(scope?: string): Promise<AgentInfo[]>;
  /** Opens the chat of one agent; a message goes to the agent itself. @req FR:reactor/releases/engage.direct */
  open(id: string): Promise<ChatView>;
  /** The unread agent messages, and how many need the owner. @req FR:reactor/releases/attention.badge */
  unread(): Promise<{ count: number; needsYou: number }>;
  /** Reading the chat of an agent clears its unread messages. */
  read(id: string): Promise<void>;
}

export type ChatEvent = { type: 'view'; view: ChatView } | { type: 'activity'; chatId: string; key: string; version: string; events: ActivityEvent[] } | { type: 'delta'; id: string; text: string };

/** A refusal of the host, with the next action it names. */
export class ChatFail extends Error { constructor(message: string, readonly next?: ChatNext) { super(message); } }

/** What the host says of Tori's own watch. @req FR:reactor/chat/tori.setting */
export interface ToriStatus {
  /** Her messages the owner has not read. @req FR:reactor/releases/attention.badge.one */ unread?: number;
  fixing: boolean; copy: string; capped?: 'hour' | 'day'; offer?: { text: string }; offers: { id: string; text: string }[];
  budget: { max: number; used: number; left: number; day: { max: number; used: number } };
}
export interface ToriEntry { id: string; at: string; kind: string; key?: string; what: string; why: string; evidence: string[]; result: string }
export interface ToriHost {
  status(): Promise<ToriStatus>;
  activity(): Promise<ToriEntry[]>;
  /** Turns Let Tori fix problems on or off. */
  fix(on: boolean): Promise<ToriStatus>;
  offer(answer: 'on' | 'not-now'): Promise<void>;
  /** Marks her messages as read. @req FR:reactor/releases/attention.badge */
  read?(): Promise<void>;
  startAuto(): Promise<void>;
}

export interface ChatHost {
  /** The agents of the owner, when the host lists them. @req FR:reactor/releases/engage.open */
  agents?: AgentsHost;
  /** Tori's watch, when the host runs it. */
  tori?: ToriHost;
  open(repo: string, prNumber: number): Promise<ChatView>;
  /** The activity feed of a PR, read again while its chat is open so a row follows its states. @req FR:reactor/chat/read.activity.live */
  activity?(repo: string, prNumber: number): Promise<ActivityEvent[]>;
  /** The state of the agent of a PR, with no chat opened. @req FR:reactor/chat/presence.states.http */
  presence?(repo: string, prNumber: number): Promise<ChatPresence>;
  /** The newest reply of the agent of a PR that the owner has not seen. @req FR:reactor/chat/notify.reply */
  reply?(repo: string, prNumber: number): Promise<{ id: string; text: string } | undefined>;
  /** The Reactor chat, which keeps one session of its own. @req FR:reactor/chat/kinds.reactor */
  openReactor(context?: ToriContext): Promise<ChatView>;
  /** Attaches the context to the chat of Tori, or detaches it with null. @req FR:reactor/chat/tori.context.remove */
  context?(chatId: string, context: ToriContext | null): Promise<ChatView>;
  /** A chat that is open already, such as a session a chat started. @req FR:reactor/chat/open.@http.view */
  attach(chatId: string): Promise<ChatView>;
  /** Opens the session in Claude Desktop, on the explicit choice of the owner. @req FR:reactor/chat/open.@http.desktop */
  desktop(chatId: string): Promise<void>;
  send(chatId: string, input: { text: string; attachments?: { mediaType: string; data: string }[]; interruptRun?: boolean; now?: boolean }): Promise<void>;
  interrupt(chatId: string): Promise<void>;
  /** Takes a queued message back; it never reaches the session. @req FR:reactor/chat/queue.cancel */
  cancel?(chatId: string, index: number, text: string): Promise<void>;
  /** Delivers a queued message at once, by interrupting the step that runs. @req FR:reactor/chat/queue.now */
  sendNow?(chatId: string, index: number, text: string): Promise<void>;
  /** The answer of the owner to a question of the agent, or a skip. @req FR:reactor/chat/ask.question */
  answer?(chatId: string, askId: string, r: { answers: Record<string, string> } | { declined: true }): Promise<void>;
  /** Clears the history and drops the session; the next message starts a fresh one. @req FR:reactor/chat/reset */
  reset(chatId: string): Promise<void>;
  settings(chatId: string, patch: { model?: string; effort?: string; plan?: boolean }): Promise<ChatView>;
  close(chatId: string): Promise<void>;
  /** Streams the events of a chat; answers how to stop. */
  stream(chatId: string, fn: (e: ChatEvent) => void): () => void;
  /** Starts the sign-in of Claude Code. */
  signIn?(): Promise<void>;
}
