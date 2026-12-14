/**
 * Data shapes of the PR library: GitHub facts in, the queue out.
 */
export type CiState = 'passing' | 'failing' | 'pending' | 'none';
export type Owner = 'me' | 'reviewer' | 'ci' | 'runner' | 'none';
export type Action = 'autopilot' | 'publish' | 'approve' | 'signoff' | 'decide' | 'validate' | 'review' | 'sweep' | 'wait';

/**
 * Board groups, in attention order.
 * @req FR:reactor/queue/groups.first
 */
export const GROUP_ORDER = ['pending', 'approval', 'decision', 'review', 'live', 'autopilot-approved', 'autopilot', 'sweep', 'autopilot-review', 'paused', 'changes', 'fit'] as const;
export type GroupId = (typeof GROUP_ORDER)[number];

/** The kinds of saved action. @req FR:reactor/actions/set.kinds */
export const ACTION_KINDS = ['done', 'review', 'snooze', 'approve', 'autopilot', 'sweep', 'live', 'refresh', 'assist'] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
/** @req FR:reactor/actions/$pr-action */
export interface PrAction { key: string; kind: ActionKind; at: string; until?: string; error?: string }
/** @req FR:reactor/actions/$pr-comment */
export interface PrSavedComment { key: string; text: string; at: string }
/** The saved actions and comments of every PR. */
export interface SavedActions { actions: PrAction[]; comments: PrSavedComment[] }
/** The page state the owner keeps. @req FR:reactor/board-page/keep.save */
export interface PageState { open?: Record<string, boolean>; details?: Record<string, boolean>; repos?: string[]; milestones?: string[]; pane?: { open?: boolean; width?: number; url?: string } }

export interface PrCheck { name: string; state: 'pass' | 'fail' | 'pending' | 'action' | 'skip'; startedAt?: string; required?: boolean }
export interface PrComment { author: string; body: string; url?: string; at?: string }
export interface PrThread { resolved: boolean; lastAuthor: string; lastBody: string; url?: string; id?: number; comments?: PrComment[] }
export interface PrFile { path: string; additions: number; deletions: number }
export interface PrReview { author: string; state: string; body?: string; /** Head commit the review covers. */ commitOid?: string }
/** The owner's pending (not submitted) review. */
export interface PrPendingReview { url: string; body: string; comments: { path: string; body: string }[] }

/**
 * What GitHub says about one open PR, normalized.
 * @req FR:reactor/queue/$queue-facts
 */
export interface QueueFacts {
  milestone?: { name: string; dueOn?: string };
  /** When the WIP label was added. */
  wipAt?: string;
  url: string; repo: string; number: number; title: string; author: string; draft: boolean;
  createdAt: string; updatedAt: string; headOid: string; headAt?: string; body: string;
  labels: string[]; assignees: string[]; requested: string[]; reviews: PrReview[];
  mergeable: string; checks: PrCheck[];
  threads?: PrThread[]; comments?: PrComment[]; files?: PrFile[]; pendingReview?: PrPendingReview;
  /** Set when the head read failed, so the PR is hidden for that reason. */
  unread?: boolean;
}

/** A report record an agent writes about one PR. */
export interface PrReport {
  state?: string; blocker?: string; nextAction?: string; owner: string; headSha?: string; link?: string;
  verdict?: string; why?: string; items?: string[]; context?: string; problem?: string; proposal?: string; ask?: string;
  steps?: string[]; server?: string; eta?: string; holder?: string;
  /** A group the report forces. @req FR:reactor/queue/overlay.group */
  group?: string;
  /** The owner answered the ask. @req FR:reactor/queue/overlay.answered */
  answered?: boolean;
  /** The agent sessions of the PR. @req FR:reactor/queue/rows.agent.source */
  sessions?: { url: string; archived?: boolean }[];
}

export interface PrState { owner: Owner; login?: string; blocker: string; link: string; stalled: boolean; source: 'report' | 'rule'; /** The attention label with no written ask. */ noAsk?: boolean }

/**
 * What a read is doing now, for a caller that shows progress.
 * @req FR:reactor/github-connection/step.report
 */
export type ReadStep =
  | { step: 'signin' }
  | { step: 'list'; owner: string; n: number; of: number }
  | { step: 'read'; n: number; of: number }
  | { step: 'detail'; of: number };

/**
 * @req FR:reactor/queue/$queue-row
 */
export interface QueueRow {
  url: string; repo: string; number: number; title: string; action: Action;
  /** Rendered text, one locale. Readers print it as is. */
  reason: string; minutes: number; project: string;
  /** Board group; always set by the queue. */
  group?: GroupId;
  detail?: RowDetail;
}

/**
 * What the board shows beyond the row line.
 * @req FR:reactor/queue/rows.fields
 * @req FR:reactor/queue/overlay.fields
 */
export interface RowDetail {
  /** Title after its type and scope. */
  subject: string;
  type?: 'feat' | 'fix' | 'song' | 'album' | 'AI';
  feature?: string;
  /** Set when the owner did not write the PR. */
  author?: string;
  lines?: number; xeLines?: number;
  updatedAt?: string; wipAt?: string;
  milestone?: { name: string; dueOn?: string };
  latest?: boolean; ignored?: boolean;
  agent?: string;
  /** The emoji policy sets for the repo. @req FR:reactor/queue/rows.emoji */
  emoji?: string;
  verdict?: string; why?: string; blocker?: string; items?: string[];
  context?: string; problem?: string; proposal?: string; ask?: string;
  steps?: string[]; server?: string; holder?: string; eta?: string;
  /** The saved action or comment that put the row in Pending AI action. */
  pending?: { kind: string; at: string };
}
/**
 * @req FR:reactor/queue/$queue-list
 */
export interface QueueList {
  v: 1; at: string; user: string; rows: QueueRow[];
  /** Project names in policy order. @req FR:reactor/queue/policy.projects.order */
  projects?: string[];
  /** PR urls that need live validation, shown as one line. */
  pendingLive: string[];
  /** PRs that need an agent and have none. */
  stalled: number;
  /** Open PRs read but not shown. */
  hidden: number;
  /** Of those, PRs whose head read failed; omitted when none. */
  unread?: number;
  /** PRs left out by a snooze; omitted when none. */
  snoozed?: number;
  /** Set by a host while GitHub's rate limit holds reads: when reads resume. */
  limitedUntil?: string;
}
