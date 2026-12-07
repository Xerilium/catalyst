/**
 * What a shell gives the page. No credential is part of it: a host keeps any secret itself.
 */
import type { QueueList, ReadStep } from '@xerilium/catalyst-queue/schema';

/** What the host reports while it reads. */
export interface LoadStatus { step?: ReadStep; ownOnly?: boolean }

/** The only action the page sends. Nothing here merges, approves, or closes. */
export type QueueAction = { type: 'refresh' };

/**
 * @req FR:reactor/board-page/open.input
 * @req FR:reactor/board-page/$queue-host
 */
export interface QueueHost {
  /** The queue. Rejects with a readable message when the read fails. */
  queue(): Promise<QueueList>;
  /** Calls `fn` when the list may have changed. Returns the unsubscribe. */
  subscribe(fn: () => void): () => void;
  act(action: QueueAction): Promise<void>;
  /** The read step now, and whether only the owner's own repos are read. */
  status?(): Promise<LoadStatus>;
  /** Shows a PR url outside the page. */
  open(url: string): void;
}
