/**
 * Data shapes of the PR library: GitHub facts in, the queue out.
 */
export type CiState = 'passing' | 'failing' | 'pending' | 'none';
export type Owner = 'me' | 'reviewer' | 'ci' | 'runner' | 'none';
export type Action = 'autopilot' | 'publish' | 'approve' | 'signoff' | 'decide' | 'validate';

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
  url: string; repo: string; number: number; title: string; author: string; draft: boolean;
  createdAt: string; updatedAt: string; headOid: string; headAt?: string; body: string;
  labels: string[]; assignees: string[]; requested: string[]; reviews: PrReview[];
  mergeable: string; checks: PrCheck[];
  threads?: PrThread[]; comments?: PrComment[]; files?: PrFile[]; pendingReview?: PrPendingReview;
  /** Set when the head read failed, so the PR is hidden for that reason. */
  unread?: boolean;
}

/** A report record an agent writes about one PR. */
export interface PrReport { state?: string; blocker?: string; nextAction?: string; owner: string; headSha?: string; link?: string }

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
}
/**
 * @req FR:reactor/queue/$queue-list
 */
export interface QueueList {
  v: 1; at: string; user: string; rows: QueueRow[];
  /** PR urls that need live validation, shown as one line. */
  pendingLive: string[];
  /** PRs that need an agent and have none. */
  stalled: number;
  /** Open PRs read but not shown. */
  hidden: number;
  /** Of those, PRs whose head read failed; omitted when none. */
  unread?: number;
  /** Set by a host while GitHub's rate limit holds reads: when reads resume. */
  limitedUntil?: string;
}
