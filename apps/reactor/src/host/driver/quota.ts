/**
 * The GitHub quota that holds reads, as the driver view shows it.
 * @req FR:reactor/sweep-driver/view.quota.detail
 */
import type { PollView } from '@xerilium/catalyst-queue/schema';
import { CRITICAL_MS } from '../limits';

/** `critical` when the reset is more than 15 minutes away or the quota was hit before within the hour; `warn` otherwise. @req FR:reactor/sweep-driver/view.quota.severity */
export type QuotaSeverity = 'warn' | 'critical';
export interface QuotaView { resetAt: string; detail: string; severity: QuotaSeverity; resource?: string; remaining?: number; limit?: number }


const NAMES: Record<string, string> = { core: 'REST', graphql: 'GraphQL', search: 'search' };

/** The quota under a tenth left, or held by the poll: what hit, its request counts, and when it resets. */
export function quotaOf(p: Pick<PollView, 'budget' | 'heldUntil'> | undefined, now: number, earlierHits = 0): QuotaView | undefined {
  if (!p) return undefined;
  const low = Object.entries(p.budget)
    .filter(([, x]) => x.limit > 0 && x.remaining < x.limit * 0.1 && Date.parse(x.resetAt) > now)
    .sort((a, b) => a[1].remaining / a[1].limit - b[1].remaining / b[1].limit)[0];
  const held = p.heldUntil && Date.parse(p.heldUntil) > now ? p.heldUntil : undefined;
  if (!low && !held) return undefined;
  const severityOf = (iso: string): QuotaSeverity => (Date.parse(iso) - now > CRITICAL_MS || earlierHits > 0 ? 'critical' : 'warn');
  const at = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (low) {
    const [resource, b] = low;
    return { resetAt: held ?? b.resetAt, severity: severityOf(held ?? b.resetAt), resource, remaining: b.remaining, limit: b.limit, detail: `GitHub ${NAMES[resource] ?? resource} requests: ${b.remaining} of ${b.limit} left. Reactor waits to read until ${at(held ?? b.resetAt)}, when the limit resets.` };
  }
  return { resetAt: held!, severity: severityOf(held!), detail: `GitHub allows few requests. Reactor waits to read until ${at(held!)}, when the limit resets.` };
}
