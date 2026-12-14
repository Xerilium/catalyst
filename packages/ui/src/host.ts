/**
 * What a shell gives the page. No credential is part of it: a host keeps any secret itself.
 */
import type { OpenOptions, PaneHost } from './pane';
import type { Banner, PageState, QueueList, ReadStep, SavedActions, PrAction } from '@xerilium/catalyst-queue/schema';

/** What the host reports while it reads. */
export interface LoadStatus { step?: ReadStep; ownOnly?: boolean }

/** What the page asks of the host. Nothing here merges, approves, or closes a PR. */
export type QueueAction = { type: 'refresh' } | { type: 'run'; /** The `approve` and `autopilot` keys the owner confirmed. */ confirm?: string[] };

/**
 * @req FR:reactor/board-page/open.input
 * @req FR:reactor/board-page/$queue-host
 * @req FR:reactor/board-page/keep.save
 */
export interface QueueHost {
  /** The queue. Rejects with a readable message when the read fails. */
  queue(): Promise<QueueList>;
  /** Calls `fn` when the list may have changed. Returns the unsubscribe. */
  subscribe(fn: () => void): () => void;
  act(action: QueueAction): Promise<void>;
  /** The read step now, and whether only the owner's own repos are read. */
  status?(): Promise<LoadStatus>;
  /** Loads a PR url in the pane, or in the default browser with `external`. */
  open(url: string, options?: OpenOptions): void;
  /** The pane beside the board, when the shell has one. */
  pane?: PaneHost;
  /** The saved actions and comments. @req FR:reactor/actions/$pr-action */
  actions?(): Promise<SavedActions>;
  /** Saves the action of one PR (`owner/repo#n`), or clears it with null. */
  setAction?(key: string, action: Pick<PrAction, 'kind'> | null): Promise<void>;
  /** Saves the comment of one PR, or clears it with null. */
  setComment?(key: string, text: string | null): Promise<void>;
  /** Without an argument, reads the saved page state; with one, saves it. */
  state?(next?: PageState): Promise<PageState>;
  /** Repos (`owner/repo`) where Autopilot is not offered. @req FR:reactor/board-page/act.select.focus */
  focusRepos?(): string[];
  /** Repos (`owner/repo`) that offer the release actions. @req FR:reactor/board-page/act.select.release */
  releaseRepos?(): string[];
  /** The first repos of the policy: they break equal chip counts. @req FR:reactor/board-page/filter.repo.ties */
  firstRepos?(): string[];
  /** The banners above the list; none when there are none. @req FR:reactor/queue-feed/$banner */
  banners?(): Promise<Banner[]>;
}
