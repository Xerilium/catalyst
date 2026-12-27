import type { GroupId, QueueRow } from '../src/schema';

/** The claim of each group as a predicate of the row: a group MUST NOT hold a row that its label contradicts. */
export const CLAIMS: Partial<Record<GroupId, (r: QueueRow) => boolean>> = {
  waiting: (r) => !r.detail?.mine && !!r.detail?.approved,
  'waiting-review': (r) => !!r.detail?.waitingReview,
  'autopilot-approved': (r) => !!r.detail?.mine && !!r.detail?.approved,
  pending: () => true,
};
