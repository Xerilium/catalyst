/**
 * The notices whose cause cleared: each keeps its words with the time it cleared and a short outcome, so the tray shows it as resolved.
 */
import type { Notice } from './types';

/** How long the host keeps a resolved notice, and how many it keeps. */
export const RESOLVED_MS = 60 * 60_000;
export const RESOLVED_MAX = 20;

/** The outcome of each kind of notice when its cause clears with no hint. @req FR:reactor/sweep-driver/block.resolve.outcome */
export const OUTCOME = {
  resumed: 'Resumed',
  signedIn: 'Signed in',
  installed: 'Claude Code installed',
  limits: 'Limits fixed',
  cloud: 'Cloud set up',
  checks: 'Checks passed',
  verified: 'AI test passed',
  local: 'Switched to Local',
  runLocal: 'Running locally',
  runEnded: 'Run ended',
  status: 'Status updated',
  gone: 'No longer needed',
  other: 'Resolved',
} as const;

/**
 * Keeps the open notices of the last view, and turns each one that left into a resolved notice.
 * @req FR:reactor/sweep-driver/block.resolve
 * @req FR:reactor/sweep-driver/block.resolve.outcome
 * @req FR:reactor/sweep-driver/block.resolve.keep
 */
export class NoticeLog {
  private open = new Map<string, { notice: Notice; outcome: string }>();
  private hints = new Map<string, string>();
  private done = new Map<string, Notice>();
  constructor(private readonly now: () => number = Date.now) {}

  /** Sets the outcome of a notice that the owner resolves now, such as a choice of Local. */
  hint(id: string, outcome: string): void { this.hints.set(id, outcome); }

  /**
   * Takes the open notices of this view, each with the outcome it has if its cause clears.
   * A notice that left since the last view is resolved; a resolved notice that opens again is open.
   */
  observe(list: { notice: Notice; outcome: string }[]): void {
    const at = this.now();
    const next = new Map(list.map((x) => [x.notice.id, x]));
    for (const [id, x] of this.open) {
      if (next.has(id)) continue;
      const { action: _a, ...rest } = x.notice;
      this.done.set(id, { ...rest, resolved: { at: new Date(at).toISOString(), outcome: this.hints.get(id) ?? x.outcome } });
      this.hints.delete(id);
    }
    for (const id of next.keys()) this.done.delete(id);
    this.open = next;
    for (const [id, n] of this.done) if (at - Date.parse(n.resolved!.at) > RESOLVED_MS) this.done.delete(id);
    const extra = this.done.size - RESOLVED_MAX;
    if (extra > 0) for (const id of [...this.done.keys()].slice(0, extra)) this.done.delete(id);
  }

  /** The resolved notices, oldest first. */
  resolved(): Notice[] { return [...this.done.values()]; }
}
