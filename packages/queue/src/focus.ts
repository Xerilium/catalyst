/**
 * Focus: the pure scoring of the PRs that wait on the owner, so the order is the same everywhere and every position explains itself.
 * @req FR:reactor/focus/order.score
 */
import { isStep } from './path';
import { prRef } from './prRef';
import { isNeedsMe, type FocusSaved, type FocusScope, type GroupId, type QueueRow } from './schema';

export type FocusMode = 'all' | 'quick' | 'box';

/** One card of the walkthrough: the row and the values that placed it. @req FR:reactor/focus/$focus-card */
export interface FocusCard {
  key: string; row: QueueRow; tier: number; unblock: number; minutes: number; why: string; action: string;
  /** One click settles it: a clear approve, or a decision with a recommended option. */
  quick: boolean;
}

export interface FocusOptions {
  now: number; mode?: FocusMode; boxMinutes?: number;
  pinned?: string[]; skipped?: string[]; done?: string[]; snoozed?: string[];
  /** Minutes of effort the done cards used, which count against a time box. @req FR:reactor/focus/batch.box.used */
  usedMin?: number;
  /** The card on screen, which stays first. */
  current?: string;
  /** A card the owner moved to the place after the current one. */
  next?: string;
}

const DAY = 86_400_000;
export const QUICK_MINUTES = 2;
export const MAX_PINNED = 3;
export const MAX_RUN = 2;

/** A follow-up row has no PR number, so its own id keys it. @req FR:reactor/focus/card.task.key */
export const focusKey = (r: Pick<QueueRow, 'repo' | 'number'>): string => {
  const f = (r as { followup?: { id: string } }).followup;
  return f ? `followup:${f.id}` : `${r.repo}#${r.number}`;
};

const groupOf = (r: QueueRow): GroupId | undefined => (r.detail?.pinned ? r.detail.pinnedFrom : r.group);

/** True while the PR sits in a group that waits on the owner. @req FR:reactor/focus/queue.set @req FR:reactor/focus/queue.set.never @req FR:reactor/focus/queue.set.group */
// @req FR:reactor/focus/queue.set.stalled
export const waitsOnOwner = (r: QueueRow): boolean => isNeedsMe(groupOf(r)) || !!r.detail?.stalled;

const questionsOf = (r: QueueRow) => r.detail?.question?.questions ?? [];

/** @req FR:reactor/focus/order.score.effort */
// @req FR:reactor/focus/order.score.effort.decision
export function effortOf(r: QueueRow): number {
  const qs = questionsOf(r);
  const base = qs.length ? (qs.every((q) => q.options?.some((o) => o.recommended)) ? 1 : qs.length) : r.minutes;
  // Threads and files add time: one minute for two threads, one for each 25 files. Always a whole minute, and at least one.
  const extra = (r.detail?.blockers?.threads?.count ?? 0) / 2 + (r.detail?.files ?? 0) / 25;
  return Math.max(1, Math.round(base + extra));
}

const quickOf = (r: QueueRow): boolean => {
  const qs = questionsOf(r);
  return qs.length ? qs.every((q) => q.options?.some((o) => o.recommended)) : r.action === 'approve' && r.minutes <= 1;
};

const tierBy = (days: number): number => (days <= 3 ? 0 : days <= 14 ? 1 : 2);

/** The base tier from the importance label and the milestone, before aging. */
function baseTier(r: QueueRow, now: number): number {
  const d = r.detail;
  const parts: number[] = [3];
  if (d?.importance) parts.push({ blocker: 0, priority: 1, stretch: 2 }[d.importance]);
  const due = d?.milestone?.dueOn ? Date.parse(d.milestone.dueOn) : NaN;
  if (!Number.isNaN(due) && !d?.milestone?.closed) parts.push(tierBy((due - now) / DAY));
  return Math.min(...parts);
}

/** @req FR:reactor/focus/order.score.tier @req FR:reactor/focus/order.score.age */
// @req FR:reactor/focus/order.score.tier.0
// @req FR:reactor/focus/order.score.tier.1
// @req FR:reactor/focus/order.score.tier.2
// @req FR:reactor/focus/order.score.tier.3
// @req FR:reactor/focus/order.score.age.floor
export function tierOf(r: QueueRow, now: number): number {
  const since = r.detail?.updatedAt ? Date.parse(r.detail.updatedAt) : NaN;
  const aged = Number.isNaN(since) ? 0 : Math.floor(Math.max(0, now - since) / (3 * DAY));
  return Math.max(0, baseTier(r, now) - aged);
}

/** @req FR:reactor/focus/order.score.unblock */
// @req FR:reactor/focus/order.score.unblock.stack
// @req FR:reactor/focus/order.score.unblock.none
export function unblockOf(r: QueueRow, all: QueueRow[]): number {
  if (groupOf(r)?.startsWith('autopilot')) return 2;
  const k = focusKey(r);
  return all.some((o) => o !== r && o.detail?.stackedOn === k) ? 1 : 0;
}

const LABEL = { blocker: 'Blocker', priority: 'Priority', stretch: 'Stretch' } as const;

/** One line of at most 8 words: the release or milestone, what it unblocks, and the minutes. @req FR:reactor/focus/order.why @req FR:reactor/focus/order.why.parts */
// @req FR:reactor/focus/order.why.unblock
// @req FR:reactor/focus/order.why.minutes
export function whyLine(c: Pick<FocusCard, 'tier' | 'unblock' | 'minutes' | 'action'>, r: QueueRow, all: QueueRow[] = []): string {
  const parts: string[] = [];
  const d = r.detail;
  if (c.tier < 3) parts.push(d?.importance ? LABEL[d.importance] : d?.milestone?.name ?? 'Due soon');
  if (c.unblock === 2) parts.push('unblocks Autopilot');
  else if (c.unblock === 1) { const k = focusKey(r); const o = all.find((x) => x.detail?.stackedOn === k); parts.push(o ? `unblocks ${prRef(o.repo, o.number)}` : 'unblocks a PR'); }
  if (!parts.length) parts.push(c.action);
  parts.push(`${c.minutes} min`);
  return parts.join(' · ');
}

// @req FR:reactor/focus/order.score.values
function build(r: QueueRow, all: QueueRow[], now: number): FocusCard {
  const tier = tierOf(r, now);
  const unblock = unblockOf(r, all);
  const minutes = effortOf(r);
  const c = { key: focusKey(r), row: r, tier, unblock, minutes, action: r.action, quick: quickOf(r), why: '' };
  // A milestone is named in place of the label when no importance label sets the tier.
  return { ...c, why: whyLine(c, r, all) };
}

// @req FR:reactor/focus/order.quick
const cmp = (a: FocusCard, b: FocusCard): number =>
  a.tier - b.tier || b.unblock - a.unblock || +b.quick - +a.quick || a.minutes - b.minutes || a.key.localeCompare(b.key);

/** Limits a run of one repo to MAX_RUN while another repo of the same tier waits. @req FR:reactor/focus/order.mix */
function mix(cards: FocusCard[]): FocusCard[] {
  const out: FocusCard[] = [];
  const rest = [...cards];
  while (rest.length) {
    const last = out.slice(-MAX_RUN);
    const run = last.length === MAX_RUN && last.every((c) => c.row.repo === last[0]!.row.repo);
    let i = 0;
    if (run) {
      const j = rest.findIndex((c) => c.row.repo !== last[0]!.row.repo && c.tier === rest[0]!.tier);
      if (j > 0) i = j;
    }
    out.push(rest.splice(i, 1)[0]!);
  }
  return out;
}

/** Moves each card after the cards of the PRs it waits on; a cycle keeps its order. @req FR:reactor/focus/order.waits */
function afterBlockers(cards: FocusCard[]): FocusCard[] {
  const by = new Map(cards.map((c) => [c.key.toLowerCase(), c]));
  const out: FocusCard[] = [];
  const seen = new Set<FocusCard>();
  const put = (c: FocusCard) => {
    if (seen.has(c)) return;
    seen.add(c);
    for (const w of c.row.detail?.waitsOn ?? []) { const b = by.get(`${w.repo}#${w.number}`.toLowerCase()); if (b) put(b); }
    out.push(c);
  };
  cards.forEach(put);
  return out;
}

/**
 * The queue in order for one walkthrough. Pinned cards lead, then the rest by tier, unblock value, and effort; skipped cards go last, and done or snoozed ones leave.
 * @req FR:reactor/focus/order.stable
 * @req FR:reactor/focus/batch.quick
 * @req FR:reactor/focus/batch.box
 * @req FR:reactor/focus/order.steer
 * @req FR:reactor/focus/order.steer.skip
 * @req FR:reactor/focus/order.steer.next
 */
export function focusQueue(rows: QueueRow[], o: FocusOptions): FocusCard[] {
  const gone = new Set([...(o.done ?? []), ...(o.snoozed ?? [])]);
  const skipped = new Set(o.skipped ?? []);
  const waiting = rows.filter((r) => waitsOnOwner(r) && isStep(r));
  let cards = waiting.map((r) => build(r, waiting, o.now)).filter((c) => !gone.has(c.key));
  if (o.mode === 'quick') cards = cards.filter((c) => c.minutes <= QUICK_MINUTES);
  const pins = (o.pinned ?? []).slice(0, MAX_PINNED);
  const pinned = pins.map((k) => cards.find((c) => c.key === k)).filter((c): c is FocusCard => !!c);
  const free = mix(cards.filter((c) => !pins.includes(c.key) && !skipped.has(c.key)).sort(cmp));
  const late = cards.filter((c) => !pins.includes(c.key) && skipped.has(c.key)).sort(cmp);
  let q = [...pinned, ...afterBlockers([...free, ...late])];
  // @req FR:reactor/focus/batch.box.skip
  // @req FR:reactor/focus/batch.box.stop
  if (o.mode === 'box') {
    let left = (o.boxMinutes ?? 0) - (o.usedMin ?? 0);
    q = q.filter((c) => { if (c.minutes > left) return false; left -= c.minutes; return true; });
  }
  if (o.current && o.next && o.current !== o.next) {
    const n = q.find((c) => c.key === o.next);
    const at = q.findIndex((c) => c.key === o.current);
    if (n && at >= 0) { q = q.filter((c) => c !== n); q.splice(q.findIndex((c) => c.key === o.current) + 1, 0, n); }
  }
  return q;
}

/** Minutes left: the effort of the cards from the position on. @req FR:reactor/focus/progress.line */
export const timeLeft = (q: FocusCard[], from: number): number => q.slice(from).reduce((n, c) => n + c.minutes, 0);

/** A saved walkthrough is dropped after this long with no activity. @req FR:reactor/focus/enter.resume.expire */
export const RESUME_MS = 12 * 3_600_000;

/** True when two scopes cover the same cards. */
export const sameScope = (a?: FocusScope, b?: FocusScope): boolean =>
  !!a?.all === !!b?.all && (a?.variant ?? '') === (b?.variant ?? '') && (a?.group ?? '') === (b?.group ?? '') && (a?.parent ?? '') === (b?.parent ?? '') && [...(a?.keys ?? [])].sort().join('\n').toLowerCase() === [...(b?.keys ?? [])].sort().join('\n').toLowerCase();

/**
 * The saved walkthrough when it still applies: the same scope, and not idle for 12 hours.
 * @req FR:reactor/focus/enter.resume.card
 * @req FR:reactor/focus/enter.resume.scope
 */
export function resumeFocus(saved: FocusSaved | undefined, scope: FocusScope | undefined, now: number): FocusSaved | undefined {
  if (!saved || !sameScope(saved.scope, scope)) return undefined;
  const at = Date.parse(saved.savedAt);
  return Number.isNaN(at) || now - at > RESUME_MS ? undefined : saved;
}

/** One action of the card as an agent reads it. @req FR:reactor/focus/agent.read.card */
export interface FocusActionView { id: string; label: string }
/** What Focus shows, as the page publishes it for an agent. @req FR:reactor/focus/$focus-snapshot */
export interface FocusSnapshot {
  on: boolean; position?: number; total?: number; minutesLeft?: number; mode?: FocusMode;
  queue?: { pr: string; title: string; why: string; minutes: number }[];
  current?: { pr: string; title: string; why: string; recommendation: string; primary?: FocusActionView; alternatives: FocusActionView[]; question?: boolean };
}
/** The commands an agent sends; none merges a PR. @req FR:reactor/focus/agent.act.kinds */
export type FocusCommand = { id?: number; type: 'run' | 'skip' | 'later' | 'next' | 'prev' | 'undo' | 'pin' | 'answer' | 'exit'; action?: string; option?: number; button?: string };
