/**
 * The shapes of the chat: what the page shows, and the edges the host injects so no test starts a real agent.
 * @req FR:reactor/chat/$chat-view
 */
import type { ChatSeam } from '../driver/types';

export type ChatState = 'idle' | 'busy' | 'turn' | 'error';
export type ChatNext = 'Try again' | 'Sign in to Claude Code' | 'Wait for the run' | 'Open monitoring';

/** Whether the agent of a PR is working, available to resume, or offline. @req FR:reactor/chat/presence.states */
export type ChatPresence = 'working' | 'available' | 'offline';

/** Who wrote a message the owner side shows: the owner, Reactor, Catalyst, an AI by name, or another agent. @req FR:reactor/chat/who.agents */
export type ChatSender = 'owner' | 'reactor' | 'catalyst' | 'claude' | 'gemini' | 'copilot' | 'codex' | 'agent';

/** One line of the conversation: the owner, the agent, or a tool step with its result. */
export interface ChatMessage {
  id: string;
  role: 'owner' | 'agent' | 'tool';
  /** The writer of an owner-side message; the owner when absent. */
  from?: ChatSender;
  text: string;
  /** A slash command that started this line: its name and the text of its arguments. @req FR:reactor/chat/who.automation */
  command?: { name: string; args: string };
  /** The skill prompt the command expanded to; it folds into the command line. */
  expansion?: string;
  /** A tool step: the tool and its target. */
  tool?: { name: string; target?: string; id?: string };
  /** The result of a tool step, kept short. */
  result?: string;
  /** True when the result is an error. */
  failed?: boolean;
  /** The state of a note the owner saved for the agent of the PR. @req FR:reactor/chat/note.deliver */
  delivery?: 'saved' | 'delivered' | 'seen';
  /** A step the host refused, so the page can show it as a Reactor notice. @req FR:reactor/chat/guard.notice */
  blocked?: { kind: 'blocked'; reason: string; hint: string };
  /** True while the agent still writes it. */
  streaming?: boolean;
  /** When it was written, in ms; absent for a line the history gave no time. @req FR:reactor/chat/read.who */
  at?: number;
}

export interface ChatError { text: string; next: ChatNext }

/** @req FR:reactor/chat/$chat-view */
export interface AskQuestion { /** The text under the question, such as what a click sends. */ context?: string; question: string; header?: string; multiSelect: boolean; options: { label: string; description?: string }[]; /** Only the options answer it: a question of Reactor itself. */ fixed?: boolean; /** A question of Reactor whose text is markdown that Reactor wrote; else its text shows as it is. */ md?: boolean }
/** What the host hears of the question of a chat: it opens, and it ends answered or not. @req FR:reactor/chat/ask.decision */
export type AskEvent = { type: 'open'; chatId: string; askId: string; key: string; questions: AskQuestion[] } | { type: 'close'; chatId: string; askId: string; answered: boolean };
export interface AskView { id: string; questions: AskQuestion[]; /** Set when Reactor asks, not the agent. @req FR:reactor/chat/ask.card.sender */ from?: 'reactor' }

export interface ChatView {
  chatId: string;
  /** `pr` for one PR, `reactor` for the Reactor chat, `repo` for a session a chat started. */
  kind: 'pr' | 'reactor' | 'repo' | 'agent';
  /** A short name for the header. */
  title: string;
  prNumber?: number;
  repo: string;
  state: ChatState;
  busyBy?: { runId: string; action: string };
  messages: ChatMessage[];
  queued: string[];
  model?: string;
  effort?: string;
  plan: boolean;
  commands: string[];
  /** The sessions this chat started. @req FR:reactor/chat/kinds.spawn.link */
  spawned: { chatId: string; repo: string }[];
  /** An agent chat: the role, the permission mode, the latest report, and a message the agent holds for approval. @req FR:reactor/releases/engage.status */
  agent?: { id: string; role?: string; mode?: string; status?: string; held?: { text: string }; /** A session Reactor did not start: its questions cannot show here. @req FR:reactor/chat/ask.external */ noAsk?: boolean };
  /** A question of the agent that waits for the owner. @req FR:reactor/chat/ask.question */
  ask?: AskView;
  /** True when the session can open in Claude Desktop. */
  canDesktop: boolean;
  presence: ChatPresence;
  /** The PR attached to Tori. @req FR:reactor/chat/tori.context */
  context?: { repo: string; number: number; sessionId?: string };
  /** The activity feed of the PR, for the page to merge into the thread by time; the same rows as GET /api/chat/:pr/activity. @req FR:reactor/chat/activity.feed */
  activity?: import('../driver/activity').ActivityEvent[];
  /** Changes whenever the feed of the PR changes, so the page knows when to read it again. @req FR:reactor/chat/activity.push */
  activityVersion?: string;
  /** The model and the effort used when the chat sets none. */
  defaultModel?: string;
  defaultEffort?: string;
  /** One plain sentence about the history or the session, such as a missing transcript. */
  notice?: string;
  error?: ChatError;
}

/** What the page streams: a whole view, or the text the agent adds to one message. */
export type ChatEvent = { type: 'view'; view: ChatView }
  /** The feed of the PR changed: the new version with the whole feed, sent to an open chat of that PR only. @req FR:reactor/chat/activity.push */
  | { type: 'activity'; chatId: string; key: string; version: string; events: import('../driver/activity').ActivityEvent[] } | { type: 'delta'; id: string; text: string }
  /** The PR of the chat left the board, or its worktree was cleaned: the page drops the saved draft of the chat. @req FR:reactor/chat/gone.draft */
  | { type: 'gone'; chatId: string; key: string; reason: 'pr-gone' | 'worktree-cleaned' };

/** The part of an SDK message the chat reads. */
export interface SdkMessage { type: string; [k: string]: unknown }

/** One running query of the SDK. */
/** One user message the host puts into a running turn. */
export interface SdkUserInput { type: 'user'; message: { role: 'user'; content: string | unknown[] }; parent_tool_use_id: null; session_id: string; priority?: 'now' | 'next' | 'later' }

export interface SdkQuery extends AsyncIterable<SdkMessage> {
  interrupt(): Promise<unknown>;
  /** Changes the permission mode of the running query. @req FR:reactor/chat/relay */
  setPermissionMode?(mode: 'default' | 'plan' | 'bypassPermissions'): Promise<unknown>;
  /** Puts messages into the turn that runs; a query that cannot take them leaves this out. @req FR:reactor/chat/send.inject */
  streamInput?(stream: AsyncIterable<SdkUserInput>): Promise<void>;
  /** The slash commands and skills of the session. */
  supportedCommands?(): Promise<{ name: string }[]>;
}

/** The answer of an action tool of Tori: one plain sentence. */
export type ToriResult = { ok: boolean; message: string };
/**
 * What Tori does for the owner, through the same host paths as the buttons of the page, so each guard, limit, and History entry applies.
 * @req FR:reactor/chat/tori.act
 */
export interface ToriActs {
  sweep(key: string): Promise<ToriResult>;
  review(key: string): Promise<ToriResult>;
  assign(key: string, task: string): Promise<ToriResult>;
  refresh(key?: string): Promise<ToriResult>;
  answer(id: string, answers: Record<string, string>): Promise<ToriResult>;
  resolveThreads(key: string, ids: string[]): Promise<ToriResult>;
  startAnyway(): Promise<ToriResult>;
  /** Pins the PR, or snoozes it until Monday; the same paths as the Pin and Snooze buttons. @req FR:reactor/chat/tori.parity */
  pin(key: string): Promise<ToriResult>;
  snooze(key: string): Promise<ToriResult>;
  /** Marks the PR done; the same path as the Done button. */
  done(key: string): Promise<ToriResult>;
  /** Raises a decision of the PR; runs nothing. @req FR:reactor/chat/tori.propose */
  propose(kind: string, key: string, payload?: Record<string, unknown>): Promise<ToriResult>;
}

export interface SdkOptions {
  /** The PR is not of the owner. @req FR:reactor/chat/guard.untrusted */
  untrusted?: boolean;
  cwd: string;
  resume?: string;
  model?: string;
  effort?: string;
  /** Auto runs every step the rules allow, as a PR run does; Plan makes no change. Neither asks. */
  permissionMode: 'bypassPermissions' | 'plan' | 'default';
  /** The most steps and dollars of one turn; Tori sets both. @req FR:reactor/chat/tori.sessions */
  maxTurns?: number;
  maxBudgetUsd?: number;
  /** Decides at once, never waits on the owner. @req NFR:reactor/chat/no-prompt */
  canUseTool: (tool: string, input: Record<string, unknown>, o: { signal: AbortSignal }) => Promise<{ behavior: 'allow'; updatedInput?: Record<string, unknown> } | { behavior: 'deny'; message: string }>;
  preToolUse: (tool: string, input: Record<string, unknown>) => Promise<string | undefined>;
  /** Sends a message to another session through the relay; absent, the chat has no send tool. @req FR:reactor/chat/relay */
  send?: (to: string, text: string) => Promise<{ ok: boolean; message: string }>;
  abort: AbortController;
  env: NodeJS.ProcessEnv;
  appendSystemPrompt: string;
  /** Starts a session in another repo; answers one plain sentence. @req FR:reactor/chat/kinds.spawn */
  spawn: (repo: string, prompt: string) => Promise<{ ok: boolean; message: string }>;
  /** Files one anonymous issue in the Catalyst repo; only the Reactor chat has it. @req FR:reactor/chat/tori.issue */
  fileIssue?: (title: string, body: string) => Promise<{ ok: boolean; message: string }>;
  /** Reads one page of a listed site; absent, the agent has no web tool. @req FR:reactor/chat/tori.web */
  readPage?: (url: string) => Promise<{ ok: boolean; message: string }>;
  /** The title of a new session. @req FR:reactor/chat/tori.name */
  title?: string;
  /** The action tools of Tori; only the Reactor chat has them. @req FR:reactor/chat/tori.act */
  act?: (name: string, args: Record<string, unknown>) => Promise<ToriResult>;
}

/** The Agent SDK edge. @req FR:reactor/chat/parity.auth */
export interface RelayOptions {
  /** The mode it starts in: a change before the first turn does not take. */
  mode: 'bypassPermissions' | 'default';
  cwd: string;
  abort: AbortController;
  env?: NodeJS.ProcessEnv;
  /** Each prompt the relay gets: a message of another session, or a notice of Claude Code. */
  heard: (prompt: string) => void;
  /** The input a tool call runs with; undefined refuses the call. */
  gate: (tool: string) => Record<string, unknown> | undefined;
  /** The answer of the send. */
  answered: (result: string) => void;
}

export interface AgentSdk {
  /** The session that stays on for the chats. @req FR:reactor/chat/relay */
  relay?(prompt: AsyncIterable<unknown>, o: RelayOptions): SdkQuery;
  query(prompt: string | AsyncIterable<unknown>, o: SdkOptions): SdkQuery;
  /** The saved transcript of a session, oldest first. */
  transcript(sessionId: string, cwd: string): Promise<SdkMessage[]>;
  /** Changes when the saved transcript changes; undefined when it cannot tell. @req FR:reactor/chat/tail.session.cheap */
  stamp?(sessionId: string, cwd: string): Promise<string | undefined>;
}

/** The agents of the owner, as the chat needs them. @req FR:reactor/releases/engage.direct */
export interface AgentPort {
  list(scope?: string): Promise<{ id: string; title: string; gone?: boolean }[]>;
  status(id: string): Promise<{ presence: ChatPresence; role?: string; mode?: string; status?: string; held?: { text: string }; queued: number } | undefined>;
  send(id: string, text: string): Promise<{ state: 'sent' | 'queued' | 'gone' | 'empty' } | { state: 'failed'; message: string }>;
  read(id: string): Promise<boolean>;
  /** Takes a queued message out of the queue of the agent. @req FR:reactor/chat/queue.cancel */
  cancel?(id: string, index: number): boolean;
  /** Opens the session in Claude Desktop by its deep link, when the host can. @req FR:reactor/releases/engage.desktop */
  openDesktop?(id: string): Promise<{ ok: boolean; message?: string }>;
}

export interface ChatDeps {
  /** The signed-in owner, and whether they wrote a PR, for the publish rules. @req FR:reactor/sweep-driver/switch.publish.owner */
  owner?: () => string | undefined;
  ownPr?: (key: string) => boolean;
  /** True when the owner wrote the PR in the repo itself; absent or any doubt, the chat is untrusted. @req FR:reactor/chat/guard.untrusted */
  trusted?: (key: string) => Promise<boolean>;
  /** The review steps of Reactor's own Catalyst, which no PR can change. */
  reviewGuide?: () => string | undefined;
  /** True when the owner can allow a refused step on a card. @req FR:reactor/chat/guard.override */
  approvals?: boolean;
  /** The agents of the owner; absent, the chat opens none. */
  agents?: AgentPort;
  sdk: AgentSdk;
  driver: ChatSeam;
  /** Makes the working folder of the PR again, or a new one; answers its path. */
  folder: { exists(dir: string): boolean; make(key: string, name?: string): Promise<string>; root(): string };
  /** The PR context as text, for a new session; undefined when none. */
  context?: (key: string) => Promise<string | undefined>;
  env?: () => NodeJS.ProcessEnv;
  /** True while the terse output setting is on; the block joins the system prompt. @req FR:reactor/sweep-driver/run.terse */
  terse?: () => boolean;
  /** The model and effort of the user's Claude settings. */
  defaults?: () => { model?: string; effort?: string };
  /** How often the transcript of an idle session is read again, in ms; 0 turns it off. @req FR:reactor/chat/tail.session */
  tailMs?: number;
  /** How long an open Tori with no turn and no page waits before it frees its session, in ms; 0 turns it off. @req FR:reactor/chat/tori.sessions */
  toriIdleMs?: number;
  /** The package scripts of a folder, so the guard reads what `npm run` runs. */
  scripts?: (cwd: string) => Record<string, string>;
  /** The head commit of a folder, and the commit subjects since a head. */
  git?: { head(cwd: string): Promise<string | undefined>; since(cwd: string, head: string): Promise<string[]> };
  /** The repos Reactor knows, and the folder of each. @req FR:reactor/chat/kinds.spawn.known */
  repos?: () => string[];
  repoFolder?: (repo: string) => string | undefined;
  /** The instructions of the owner from folders above their clone of a repo. @req FR:reactor/sweep-driver/run.prompt.instructions.above */
  instructions?: (repo: string, cwd?: string) => string | undefined;
  /** The folder of the Reactor chat. @req FR:reactor/chat/kinds.reactor */
  reactorFolder?: () => string;
  /** Opens the session of a run in Claude Desktop, on the explicit choice of the owner. @req FR:reactor/chat/open.@http.desktop */
  /** Creates an issue in the Catalyst repo; absent, Tori has no issue tool. @req FR:reactor/chat/tori.issue */
  issues?: import('./issue').IssueDeps;
  /** The read-only page tool; absent, no chat has it. @req FR:reactor/chat/tori.web */
  web?: { read: (url: string, who: { agent: string; pr?: string }, signal?: AbortSignal) => Promise<{ ok: boolean; message: string }> };
  desktop?: (runId: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  id?: () => string;
  log?: (event: string, fields: Record<string, unknown>) => void;
  /** Hears each question of a PR chat open and end, to show it as a decision of the PR. @req FR:reactor/chat/ask.decision */
  onAsk?: (e: AskEvent) => void;
  /** The action tools of Tori; absent, she has none. @req FR:reactor/chat/tori.act */
  act?: ToriActs;
  /** The activity feed of a PR: what happened for it, by time. @req FR:reactor/chat/activity.feed */
  activity?: (key: string, since?: string) => import('../driver/activity').ActivityEvent[];
  /** Calls back when anything that feeds an activity feed may have changed: an action, a saved note, a request, a run, or a decision. @req FR:reactor/chat/activity.push */
  subscribeActivity?: (fn: () => void) => () => void;
  /** The wait that joins a burst of changes into one check. */
  pulseMs?: number;
  /** The notes the owner saved for the agent of a PR. @req FR:reactor/chat/note.deliver */
  notes?: (key: string) => { text: string; at: string; delivery?: 'saved' | 'delivered' | 'seen' }[];
  /** Tells the store that a note reached the session or that its agent saw it. */
  noteState?: (key: string, at: string, delivery: 'delivered' | 'seen') => void;
  /** The questions of a decision, so the card of an answer names them. */
  decision?: (id: string) => { id: string; question: string }[] | undefined;
  /** Writes one row of the History. */
  record?: (e: { key: string; kind: 'action'; action: string; what: string; outcome: 'done' | 'failed'; cause?: string }) => void;
  /** The friendly name of a PR, such as `FH API #36`. */
  label?: (key: string) => string;
}
