import type { GroupId, QueueRow } from '../src/schema';

/** The claim of each group as a predicate of the row: a group MUST NOT hold a row that its label contradicts. */
export const CLAIMS: Partial<Record<GroupId, (r: QueueRow) => boolean>> = {
  waiting: (r) => !r.detail?.mine && !!r.detail?.approved,
  'waiting-other': (r) => !!r.detail?.assignee,
  'waiting-gate': (r) => !!r.detail?.mine && !!r.detail?.autopilot && !r.detail?.draft && !(r.detail?.blockers?.threads || r.detail?.blockers?.checks || r.detail?.blockers?.conflict),
  'waiting-review': (r) => !!r.detail?.waitingReview,
  'autopilot-approved': (r) => !!r.detail?.mine && !!r.detail?.approved,
  pending: () => true,
};
