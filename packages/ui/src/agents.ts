/**
 * The one agent type: a Claude Desktop session with a role and scopes, used by the Agents list, the chat picker, and the badge.
 * @req FR:reactor/releases/agents.list.row
 */
import type { ChatPresence } from './chat';

/** The role of an agent session. @req FR:reactor/releases/agents.role */
export type AgentRole = 'cos' | 'cio' | 'cto' | 'architect' | 'lead' | 'manager' | 'release-manager' | 'release';
/** What an agent covers: a collection, a repo, or a release. @req FR:reactor/releases/agents.scope */
export interface AgentScope { kind: 'collection' | 'repo' | 'release'; name: string; /** A repo found from the session folder, not set by the owner. It is never sent back. */ auto?: true }
/** The agents, and whether the host can reach the session tools. @req FR:reactor/releases/agents.list */
export interface AgentList { agents: AgentInfo[]; bridge?: { available: boolean; reason?: string } }
/** One agent session. */
export interface AgentInfo {
  id: string; title: string; folder: string; /** Absent when no title matches. */ role?: AgentRole; scopes: AgentScope[]; lastAt?: string;
  /** The session no longer exists. @req FR:reactor/releases/agents.stale */ gone?: boolean;
  presence?: ChatPresence; /** The permission mode of its session, read only. */ mode?: string; /** Its latest report, one line. */ status?: string;
  /** Unread messages of the agent, and how much each matters. @req FR:reactor/releases/attention.badge.level */
  /** The session waits for input in Claude Desktop. */ needsInput?: true; /** The PR the session works on. */ prNumber?: number;
  unread?: number; needsYou?: number; level?: 'needs-you' | 'fyi';
}
