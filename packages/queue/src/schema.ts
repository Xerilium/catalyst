/**
 * Data shapes of the PR library: GitHub facts in, the queue out.
 */
export type CiState = 'passing' | 'failing' | 'pending' | 'none';
export type Owner = 'me' | 'reviewer' | 'ci' | 'runner' | 'none';
export type Action = 'autopilot' | 'publish' | 'approve' | 'signoff' | 'decide' | 'validate' | 'review' | 'sweep' | 'wait';

/**
 * Board groups (leaves), in attention order.
 * @req FR:reactor/queue/groups.first
 * @req FR:reactor/queue/groups.tree
 * @req FR:reactor/queue/groups.tree.id
 */
export const GROUP_ORDER = [
  'pinned', 'pending', 'draft-review', 'publish', 'approval', 'review', 'unreviewed', 'decision', 'live-active', 'live', 'my-wip', 'autopilot-approved', 'autopilot-attention', 'autopilot', 'autopilot-draft',
  'paused', 'snoozed', 'waiting', 'waiting-review', 'changes', 'recommend-wait', 'waiting-wip', 'waiting-draft', 'fit',
] as const;
/** `sweep` is read from a list an older host saved; no host writes it. @req FR:reactor/queue/groups.sweep */
export type GroupId = (typeof GROUP_ORDER)[number];

/** The parents of the group tree. @req FR:reactor/queue/groups.tree */
export const PARENT_ORDER = ['grp-review', 'grp-live', 'grp-needs-autopilot', 'grp-paused', 'grp-waiting'] as const;
export type ParentId = (typeof PARENT_ORDER)[number];

/**
 * The sub-groups of each parent, in order. A group in no parent stands alone.
 * @req FR:reactor/queue/groups.tree
 */
export const GROUP_TREE: Record<ParentId, readonly GroupId[]> = {
  'grp-review': ['draft-review', 'publish', 'approval', 'review', 'unreviewed'],
  'grp-live': ['live-active', 'live'],
  'grp-needs-autopilot': ['autopilot-approved', 'autopilot-attention', 'autopilot', 'autopilot-draft'],
  'grp-paused': ['paused', 'snoozed'],
  'grp-waiting': ['waiting', 'waiting-review', 'changes', 'recommend-wait', 'waiting-wip', 'waiting-draft'],
};
/** The parent of a leaf group, or undefined for a group that stands alone. */
export const parentOf = (g: GroupId): ParentId | undefined => PARENT_ORDER.find((p) => GROUP_TREE[p].includes(g));

/**
 * The subgroups of Queued for AI, by action type, in order: AI sessions running now, status checks (Refreshing PR status), reviews, updates (any AI action that changes or answers a PR), and PRs Reactor holds with the WIP label.
 * @req FR:reactor/queue/groups.pending.sub
 */
export const QUEUED_SUBS = ['running', 'review', 'update', 'checking', 'wip'] as const;
export type QueuedSub = (typeof QUEUED_SUBS)[number];

/**
 * The ids of groups that an older host saved and that the approved tree no longer holds, with the leaf each one reads as. Read from an old saved list, never written.
 * @req FR:reactor/queue/groups.tree.legacy
 */
export const LEGACY_GROUP_ID: Readonly<Record<string, GroupId>> = { 'waiting-other': 'changes', 'waiting-gate': 'pending', 'autopilot-review': 'pending' };
/** The leaf a saved group id reads as: a current id stays, a legacy id maps, and an unknown id is undefined. */
export const normalizeGroup = (id: string): GroupId | undefined => ((GROUP_ORDER as readonly string[]).includes(id) ? (id as GroupId) : LEGACY_GROUP_ID[id]);
/** The sub-group a saved Queued for AI sub reads as: `merge` was part of Updates. */
export const normalizeSub = (sub: string): QueuedSub | undefined => (sub === 'merge' ? 'update' : (QUEUED_SUBS as readonly string[]).includes(sub) ? (sub as QueuedSub) : undefined);

/**
 * True when an Autopilot PR is approved with no failing check, conflict, open thread, or requested change.
 * @req FR:reactor/queue/groups.pending.autopilot.split
 */
export function approvedClean(r: { detail?: { approved?: boolean; blockers?: { checks?: unknown; threads?: unknown; conflict?: boolean; changes?: unknown; stale?: boolean } } }): boolean {
  const b = r.detail?.blockers;
  return !!r.detail?.approved && !(b && (b.checks || b.threads || b.conflict || b.changes || b.stale));
}

/**
 * The groups where the next move is the owner's: approve, decide, review, live test, Autopilot.
 * @req FR:reactor/board-page/filter.needs.groups
 * @req FR:reactor/queue/groups.tree.needs
 */
export const NEEDS_ME_GROUPS: readonly GroupId[] = ['draft-review', 'publish', 'approval', 'review', 'decision', 'live-active', 'live', 'autopilot-approved', 'autopilot-attention', 'autopilot', 'autopilot-draft'];
/** True when the group is a Needs me group. */
export const isNeedsMe = (g: GroupId | undefined): boolean => !!g && NEEDS_ME_GROUPS.includes(g);

/** Title types a row carries. @req FR:reactor/queue/rows.type */
export const ROW_TYPES = ['feat', 'fix', 'song', 'album', 'AI', 'FR', 'docs', 'chore', 'CI', 'refactor', 'spec', 'perf', 'test', 'build', 'style', 'revert', 'other'] as const;
export type RowType = (typeof ROW_TYPES)[number];
/** The emoji of each type. @req FR:reactor/queue/rows.type */
export const TYPE_EMOJI: Record<RowType, string> = {
  feat: '💎', fix: '🛠️', song: '🎵', album: '💿', AI: '📋', FR: '💡', docs: '📝', chore: '🧹', CI: '⚙️', refactor: '♻️', spec: '📐', perf: '⚡', test: '🧪', build: '📦', style: '🎨', revert: '⏪', other: '•',
};
/** The tooltip name of each type. @req FR:reactor/queue/rows.type */
export const TYPE_NAME: Record<RowType, string> = {
  feat: 'Feature', fix: 'Fix', song: 'Song', album: 'Album', AI: 'Action item', FR: 'Feature request', docs: 'Docs', chore: 'Chore', CI: 'CI', refactor: 'Refactor', spec: 'Spec', perf: 'Performance', test: 'Test', build: 'Build', style: 'Style', revert: 'Revert', other: 'Other',
};

/** The kinds of saved action. @req FR:reactor/actions/set.kinds */
/** The contract of the button of a fix Reactor offers: call `route`, or open `link` in the page when the fix is page-only. @req FR:reactor/sweep-driver/decision.cta.action */
export interface CtaAction { kind: 'retry' | 'sign-in' | 'update-catalyst' | 'fix-with-ai' | 'run-local' | 'open-pr' | 'open-session' | 'start-auto-sweep' | 'open-settings' | 'open-monitoring'; label: string; route?: { method: 'POST' | 'PUT'; path: string; body?: Record<string, unknown> }; link?: 'settings:account' | 'settings' | 'monitoring' | 'pr'; /** The page `open-session` opens. */ url?: string }

export const ACTION_KINDS = ['done', 'review', 'snooze', 'approve', 'ready', 'request-changes', 'pin', 'autopilot', 'sweep', 'live', 'refresh', 'blocker', 'priority', 'stretch', 'assist', 'assign-me', 'hand-off', 'assign-back', 're-request-review', 'run-now', 'loop', 'loop-autopilot', 'approve-merge'] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
/** The kinds that set a label on the PR, one click to add and one to remove. @req FR:reactor/actions/label */
export const FLAG_KINDS = ['live', 'blocker', 'priority', 'stretch'] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];
/** The flag a label name sets, whatever style the repo names it in. @req FR:reactor/queue/rows.fields.flags */
export function flagOfLabel(name: string): FlagKind | undefined {
  if (/needs[^a-z]*live[^a-z]*test/i.test(name)) return 'live';
  if (/release[^a-z]*blocker/i.test(name)) return 'blocker';
  if (/release[^a-z]*priority/i.test(name)) return 'priority';
  if (/release[^a-z]*stretch/i.test(name)) return 'stretch';
  return undefined;
}
/** The kinds that work only when the repo has their label. @req FR:reactor/queue/rows.labels */
export const LABEL_ACTION_KINDS = ['autopilot', ...FLAG_KINDS] as const;
export type LabelActionKind = (typeof LABEL_ACTION_KINDS)[number];
/** The kinds an agent does; the host records a request for each. @req FR:reactor/actions/dispatch.record */
export const DISPATCH_KINDS = ['review', 'sweep', 'assist', 'loop'] as const;
export type DispatchKind = (typeof DISPATCH_KINDS)[number];
/** The icon of each kind. @req FR:reactor/actions/set.kinds.text */
export const ACTION_ICON: Record<ActionKind, string> = {
  'run-now': '▶️', done: '✅', review: '🔍', snooze: '💤', approve: '👍', 'approve-merge': '👍', ready: '🚀', 'request-changes': '✋', pin: '📌', autopilot: '🤖', sweep: '🧹', live: '🔬', refresh: '🔄', 'assign-me': '🙋', 'hand-off': '🤝', 're-request-review': '🔁', 'assign-back': '↩️', assist: '🪄', blocker: '⛔', priority: '⭐', stretch: '🍒', loop: '🔁', 'loop-autopilot': '🔁',
};

/** One-line description of each kind. @req FR:reactor/actions/set.kinds.text */
export const ACTION_TEXT: Record<ActionKind, string> = {
  done: 'Done: I did it, refresh the row',
  review: 'Review: Ask an agent to review it',
  loop: 'Loop: Run review and update rounds until the review is clean. Uses more tokens.',
  'loop-autopilot': 'Loop, then Autopilot: Run the loop, then add Autopilot if it ends clean. Uses more tokens.',
  snooze: 'Snooze: Pause until Monday',
  'run-now': 'Run now: Start the AI on it now, ahead of the queue',
  approve: 'Approve: Submit my approval',
  'approve-merge': 'Approve and merge: Approve this bot PR, then merge it',
  ready: 'Take out of draft: Make the draft ready for review',
  'assign-me': 'Assign to me: It is my turn',
  'hand-off': 'Hand off: Assign it to someone else',
  'assign-back': 'Assign back to me: Take it back',
  're-request-review': 'Ask for a new review: The reviewer looks again',
  'request-changes': 'Request changes: Submit a separate review that requests changes',
  pin: 'Pin: Keep it in Pinned, first on the page',
  autopilot: 'Autopilot: Add the label, then ask for a sweep',
  sweep: 'Sweep: Ask an agent to sweep it',
  live: 'Needs live test: Add or remove the label',
  refresh: 'Refresh: Read this PR again now',
  assist: 'Assist: Ask an agent to move it forward',
  blocker: 'Release blocker: Add or remove the label',
  priority: 'Release priority: Add or remove the label',
  stretch: 'Release stretch: Add or remove the label',
};
/** @req FR:reactor/actions/$dispatch-request */
/** What started a request: the owner's click, Run now, an Autopilot click, Tori, Auto-sweep, a brief, or a follow-up of the sweep driver. @req FR:reactor/chat/activity.detail */
export type RequestOrigin = 'owner' | 'run-now' | 'autopilot' | 'tori' | 'auto-sweep' | 'brief' | 'follow-up';
export interface DispatchRequest { id: string; key: string; kind: DispatchKind; origin?: RequestOrigin; repoClass: 'catalyst' | 'other'; command?: string; /** Where this one request runs, over the setting. @req FR:reactor/sweep-driver/cloud.local */ runIn?: 'local' | 'cloud'; /** A lean pass for a brief: the smallest sufficient model. @req FR:reactor/sweep-driver/brief.model */ lean?: boolean; /** How many times the owner asked again while this request was open; an ask ends a park. @req FR:reactor/sweep-driver/wip.held.park */ asked?: number; /** A Loop the owner chained to Autopilot: the label goes on only when the loop ends clean. @req FR:reactor/actions/loop.autopilot */ then?: 'autopilot'; /** The answer of the owner to the question of the loop this one goes on from. @req FR:reactor/actions/loop.resume */ answer?: string; /** The chain ran once: no restart or second click adds the label again. @req FR:reactor/actions/loop.autopilot.once */ chained?: boolean; status: 'queued' | 'claimed' | 'done' | 'failed' | 'cancelled'; at: string }
/**
 * What the host answers to an action: one plain line, and the details that apply.
 * @req FR:reactor/actions/set.result
 */
export interface ActResult { key: string; kind: ActionKind; message: string; label?: string; added?: boolean; /** The action also took a draft out of draft first. @req FR:reactor/actions/autopilot.ready */ ready?: boolean; request?: DispatchRequest; until?: string; /** True when the host journaled the intent and works on it after this answer. @req FR:reactor/actions/intent */ pending?: boolean; /** The id of the journaled intent. */ intent?: string; /** The PR, the action (the key of its label), and the state of a journaled action, for the page to build its sentence. @req FR:reactor/actions/intent.context */ pr?: string; action?: string; state?: 'requested' | 'queued' | 'started' | 'done' | 'failed' }
/** @req FR:reactor/queue/$pr-action */
export interface PrAction { key: string; kind: ActionKind; at: string; until?: string; error?: string }
/** @req FR:reactor/queue/$pr-comment */
export interface PrSavedComment { key: string; text: string; at: string; /** Where the note stands: saved, delivered to the live chat session of the PR, or seen by its agent. Saved when absent. @req FR:reactor/chat/note.deliver */ delivery?: 'saved' | 'delivered' | 'seen' }
/** The saved actions and comments of every PR. */
export interface SavedActions { actions: PrAction[]; comments: PrSavedComment[]; /** Intents the host works on or failed lately, so a reloaded page shows the rows as pending. @req FR:reactor/actions/intent.pending */ pending?: { id: string; key: string; kind: string; op?: 'add' | 'remove'; replaces?: FlagKind; at: string; status: 'pending' | 'running' | 'done' | 'failed'; error?: string }[] }
/** What a Focus walkthrough covers when it is not the whole selection. @req FR:reactor/focus/$focus-state */
export interface FocusScope { group?: GroupId; parent?: string; keys?: string[]; /** Every repo, whatever the filter. @req FR:reactor/focus/enter.button.menu */ all?: boolean; /** A narrower or wider set than the view: without pinned PRs, the selected collections in every repo, or only their latest. @req FR:reactor/focus/enter.button.menu */ variant?: 'nopins' | 'collections' | 'latest' }
/** The walkthrough the owner left or stopped, kept with the page state. @req FR:reactor/focus/$focus-state */
export interface FocusSaved {
  on: boolean; scope?: FocusScope; mode: 'all' | 'quick' | 'box'; boxMinutes?: number; current?: string;
  skipped: string[]; snoozed: string[]; done: string[]; pinned: string[]; usedMin: number; startedAt: string; spentMs: number; savedAt: string;
  /** What each finished card did, for the report at the end. @req FR:reactor/focus/progress.summary.persist */
  outcomes?: Record<string, FocusOutcome>;
}
/** The outcome of one finished card: the action sent, the answer, the snooze time, and whether the send failed. */
export interface FocusOutcome { label: string; answer?: string; until?: string; failed?: boolean; title?: string }
/** @req FR:reactor/board-page/open.list */
export type ListView = 'layered' | 'flat' | 'ranked';
/** The page state the owner keeps. @req FR:reactor/board-page/keep.save */
export interface PageState { /** The groups the owner opened or closed, by group id; a group not here takes its default. @req FR:reactor/board-page/keep.owner.only */ open?: Record<string, boolean>;
  /** 2 once the open states an older build wrote as defaults were dropped. @req FR:reactor/board-page/keep.owner.migrate */
  openV?: number; details?: Record<string, boolean>; repos?: string[]; milestones?: string[];
  /** Milestones pinned in the navigation, by name. @req FR:reactor/board-page/filter.milestone.pin */
  pins?: string[];
  /** The Needs me toggle. @req FR:reactor/board-page/filter.needs.keep */
  act?: boolean;
  /** The Pinned view: only the pinned PRs. @req FR:reactor/board-page/filter.pinned.keep */
  pinnedOnly?: boolean;
  /** The List choice: groups under their parents, groups on one level, or one ranked list; Layered when unset. @req FR:reactor/board-page/open.list.keep */
  layout?: ListView;
  /** Comment drafts by `owner/repo#n`. @req FR:reactor/board-page/keep.save */
  drafts?: Record<string, string>;
  /** Update time (ISO 8601) of each PR when the page loaded it, by `owner/repo#n`. @req FR:reactor/board-page/read.viewed.keep */
  viewed?: Record<string, string>;
  /** The pane state; `hosts` are the extra sign-in hosts the owner confirmed. @req FR:reactor/app/pane.secure.auth.keep */
  /** The Focus walkthrough. @req FR:reactor/focus/enter.resume */
  focus?: FocusSaved;
  pane?: { open?: boolean; width?: number; url?: string; hosts?: string[]; /** The PR strip under the toolbar is open; closed when absent. */ strip?: boolean } }

export interface PrCheck { name: string; state: 'pass' | 'fail' | 'pending' | 'action' | 'skip'; startedAt?: string; required?: boolean; /** The run or status page. @req FR:reactor/github-connection/read.ci.link */ url?: string }
export interface PrComment { author: string; body: string; url?: string; at?: string }
export interface PrThread { /** The GraphQL id, to resolve the thread. */ nodeId?: string; /** The code under the thread changed since: it is answered by the push. @req FR:reactor/queue/rows.blockers.answered */ outdated?: boolean; resolved: boolean; lastAuthor: string; lastBody: string; url?: string; id?: number; comments?: PrComment[] }
export interface PrFile { path: string; additions: number; deletions: number }
export interface PrReview { author: string; state: string; body?: string; /** Head commit the review covers. */ commitOid?: string }
/** The owner's pending (not submitted) review. */
export interface PrPendingReview { url: string; body: string; comments: { path: string; body: string }[] }

/**
 * What GitHub says about one open PR, normalized.
 * @req FR:reactor/queue/$queue-facts
 */
export interface QueueFacts {
  milestone?: { name: string; dueOn?: string; /** GitHub reports the milestone closed. @req FR:reactor/queue/rows.milestone */ closed?: boolean };
  /** When the WIP label was added. */
  wipAt?: string;
  url: string; repo: string; number: number; title: string; author: string; draft: boolean;
  /** The branches of the PR: a base that is the head of another open PR stacks it on that PR. @req FR:reactor/queue/rows.blocked-by.stack */
  baseRef?: string; headRef?: string;
  /** The PR branch is in a fork. @req FR:reactor/github-connection/read.bot-login */
  fork?: boolean;
  createdAt: string; updatedAt: string; headOid: string; headAt?: string; body: string;
  labels: string[]; /** The color of each label, by name, without the `#`. */ labelColors?: Record<string, string>; assignees: string[]; requested: string[]; reviews: PrReview[];
  mergeable: string; /** The merge state of GitHub: CLEAN, UNSTABLE (non-required checks only), BLOCKED, DIRTY, BEHIND, or HAS_HOOKS. @req FR:reactor/queue/groups.claims */ mergeState?: string; checks: PrCheck[];
  /** GitHub review decision, such as `REVIEW_REQUIRED`. @req FR:reactor/github-connection/read.review */
  reviewDecision?: string;
  threads?: PrThread[]; comments?: PrComment[]; files?: PrFile[]; pendingReview?: PrPendingReview;
  /** Set when the head read failed, so the PR is hidden for that reason. */
  unread?: boolean;
}

/** A report record an agent writes about one PR. */
export interface PrReport {
  state?: string; blocker?: string; nextAction?: string; owner: string; headSha?: string; link?: string;
  verdict?: string; why?: string; items?: string[]; context?: string; problem?: string; proposal?: string; ask?: string;
  /** The button of a fix that Reactor offers, such as Sign in: no question. @req FR:reactor/sweep-driver/decision.cta */
  cta?: string;
  /** What the button of `cta` does: a host route to call, or a page link. @req FR:reactor/sweep-driver/decision.cta.action */
  ctaAction?: CtaAction;
  /** The structured question of the AI that the row answers. @req FR:reactor/decisions/panel.where */
  question?: import('./question').QuestionSet;
  steps?: string[]; server?: string; eta?: string; holder?: string;
  /** The state of the dev server Reactor runs for a live test, and why none runs. @req FR:reactor/queue/groups.live.active */
  serverState?: 'starting' | 'running' | 'queued' | 'blocked'; /** When the server began to start, ISO. */ serverStartedAt?: string; /** The fix or comment of the owner was handled. @req FR:reactor/sweep-driver/live.ack */ ack?: { at: string; text: string }; serverNote?: string; /** The PR body has no test plan. @req FR:reactor/queue/groups.live.plan */ noTestPlan?: boolean;
  /** A group the report forces. @req FR:reactor/queue/overlay.group */
  group?: string;
  /** The owner answered the ask. @req FR:reactor/queue/overlay.answered */
  answered?: boolean;
  /** The agent sessions of the PR. @req FR:reactor/queue/rows.agent.source */
  sessions?: { url: string; title?: string; archived?: boolean }[];
  /** The ask tag, one to three words. @req FR:reactor/queue/rows.tag.source */
  tag?: string;
  /** What the report asks about, when the host raised it: a decision kind, so no page matches the text of a row. @req FR:reactor/sweep-driver/decision.rebase */
  decisionKind?: string;
  /** Raised by the host, not an agent: it holds for any head commit. @req FR:reactor/queue/overlay.pinned */
  pinned?: boolean;
}

/**
 * One problem that touches many PRs; `GET /api/banners` answers a list of these.
 * @req FR:reactor/queue-feed/$banner
 */
export interface Banner { sev: 'critical' | 'warning' | 'info'; title: string; detail?: string[]; prs?: string[] }

export interface PrState { owner: Owner; login?: string; blocker: string; link: string; stalled: boolean; source: 'report' | 'rule'; /** The attention label with no written ask. */ noAsk?: boolean }

/**
 * What a read is doing now, for a caller that shows progress.
 * @req FR:reactor/github-connection/step.report
 */
export type ReadStep =
  | { step: 'signin' }
  | { step: 'list'; owner: string; n: number; of: number }
  | { step: 'read'; n: number; of: number }
  /** The PRs read in full so far (`n`) of the PRs to read (`of`). @req FR:reactor/github-connection/read.progress.prs */
  | { step: 'detail'; of: number; n?: number };

/**
 * @req FR:reactor/queue/$queue-row
 */
export interface QueueRow {
  url: string; repo: string; number: number; title: string; action: Action;
  /** Rendered text, one locale. Readers print it as is. */
  reason: string; minutes: number; collection: string;
  /** Board group; always set by the queue. */
  group?: GroupId;
  /** What the host works on for this PR now, so the row shows as pending, also after a reload. @req FR:reactor/actions/intent.pending */
  intents?: { kind: string; op?: 'add' | 'remove'; replaces?: FlagKind; status: 'pending' | 'running' | 'failed'; error?: string }[];
  /** False only when the repo does not have the Autopilot label. A list saved before has none, which means true. @req FR:reactor/queue/rows.autopilot */
  autopilotAvailable?: boolean;
  /** The label actions whose label the repo or the PR has; none while the repo's labels are unknown. @req FR:reactor/queue/rows.labels */
  labelActions?: LabelActionKind[];
  /** True when the label asks for a step that the PR is not ready for, such as `Needs: Review` with open threads. @req FR:reactor/queue/rows.stale */
  stale?: boolean;
  /** Why the label is stale, in plain words. @req FR:reactor/queue/rows.stale */
  staleReason?: string;
  detail?: RowDetail;
}

/**
 * What the board shows beyond the row line.
 * @req FR:reactor/queue/rows.fields
 * @req FR:reactor/queue/overlay.fields
 */
/**
 * The blockers the current PR data shows; `stale` marks a Needs attention label with none.
 * @req FR:reactor/queue/rows.blockers
 * @req FR:reactor/queue/rows.blockers.label
 */
export interface RowBlockers {
  checks?: { name: string; state: PrCheck['state']; url?: string }[];
  threads?: { count: number; /** The open threads by severity, when their first comments say it, and the words for the row (`2 blockers, 5 should fix`). */ severity?: { blocker?: number; 'should-fix'?: number; suggestion?: number }; severityLine?: string; /** How many of the open threads the push outdated; they still block the merge. */ outdated?: number; author?: string; snippet?: string; url?: string };
  conflict?: boolean; changes?: string[]; review?: boolean; stale?: boolean;
}

export interface RowDetail {
  /** Title after its type and scope. */
  subject: string;
  /** The place of the PR in score order, 1 first, and why it ranks there. @req FR:reactor/queue/list.rank.row */
  rank?: number;
  rankWhy?: string;
  type?: RowType;
  /** The owner's own draft PR. @req FR:reactor/queue/rows.draft */
  draft?: boolean;
  /** One to three words that name the ask. @req FR:reactor/queue/rows.tag */
  tag?: string;
  /** The kind of the decision this row asks, when the host raised it. @req FR:reactor/sweep-driver/decision.rebase */
  decisionKind?: string;
  /** Title of the session that owns the PR. @req FR:reactor/queue/rows.agent.title */
  agentTitle?: string;
  /** True in a Needs me group. @req FR:reactor/board-page/filter.needs.groups */
  needsMe?: boolean;
  feature?: string;
  /** Set when the owner did not write the PR. */
  author?: string;
  lines?: number; xeLines?: number;
  /** Added lines, deleted lines, and changed files. @req FR:reactor/queue/rows.fields.size */
  added?: number; deleted?: number; files?: number;
  /** What the current PR data shows blocks it. @req FR:reactor/queue/rows.blockers */
  blockers?: RowBlockers;
  updatedAt?: string; wipAt?: string;
  /** When the head commit was made, and whether the PR has the WIP label now. @req FR:reactor/queue/rows.fields.wip */
  headAt?: string; /** The time of the newest comment or review of a person. @req FR:reactor/decisions/card.fresh */ saidAt?: string; wip?: boolean;
  /** Tori, the healer of Reactor, works on this PR: what she does now. @req FR:reactor/sweep-driver/gauge.popover.tori */
  tori?: { state: 'fixing' | 'watching'; since: string; what: string };
  /** The PR this one is stacked on, as `owner/repo#n`: merging that PR unblocks this one. @req FR:reactor/focus/order.score.unblock */
  stackedOn?: string;
  /** The open PRs this one waits on, from its base branch and its body. @req FR:reactor/queue/rows.blocked-by.row */
  waitsOn?: { repo: string; number: number; title: string; url: string }[];
  /** True on a pinned row, which shows only in Pinned; the group it came from, and when it was pinned. @req FR:reactor/queue/groups.pinned */
  pinned?: boolean; pinnedFrom?: GroupId; pinnedAt?: string;
  /** Why a list rule would hide this pinned PR; the row shows in Pinned anyway. @req FR:reactor/queue/groups.pinned.always */
  pinnedHidden?: 'hidden' | 'snoozed' | 'excluded';
  /** The state of CI. @req FR:reactor/sweep-driver/queue.totals.idle */
  ci?: CiState;
  /** True when the PR is approved: the review decision, or an approval and no request for changes. @req FR:reactor/queue/groups.pending.autopilot.split */
  approved?: boolean;
  /** The reviewer an Autopilot PR waits on. @req FR:reactor/queue/groups.others.review */
  waitingReview?: string;
  /** A check has waited over an hour: the sweep looks at it; nothing is awaited. @req FR:reactor/queue/groups.claims */
  checksStuck?: boolean;
  /** The merge state of GitHub for the PR. */
  mergeState?: string;
  /** The labels the decision logic reads (Autopilot, Paused, WIP, any `Needs:`), sorted; a change of it counts as a change of the PR. @req FR:reactor/queue/rows.fields.labelkey */
  labelKey?: string;
  /** An open Autopilot PR of the owner. @req FR:reactor/queue/groups.sweep */
  autopilot?: boolean;
  /** The named gate outside Reactor that the PR waits on. @req FR:reactor/queue/groups.sweep */
  gate?: string;
  /** Why no run will act on the PR, shown on the row. @req FR:reactor/sweep-driver/queue.held */
  held?: string;
  /** The owner has a draft (pending) review on the PR. @req FR:reactor/queue/rows.fields.draftreview */
  draftReview?: boolean;
  /** The author answered a thread the owner started, and nobody answered back. @req FR:reactor/queue/groups.changes.replied */
  authorReplied?: boolean;
  /** The head commit, and the count of reviews, comments, and thread comments read. @req FR:reactor/queue/rows.fields.activity */
  head?: string; talk?: number;
  milestone?: { name: string; dueOn?: string; /** GitHub reports the milestone closed. @req FR:reactor/queue/rows.milestone */ closed?: boolean };
  latest?: boolean;
  /** The flags the PR's labels set. @req FR:reactor/queue/rows.fields.flags */
  flags?: FlagKind[];
  liveTest?: { steps: string[]; summary?: string; done?: boolean };
  /** The one importance label the PR has, the highest when it has several. @req FR:reactor/queue/rows.fields.importance */
  importance?: 'blocker' | 'priority' | 'stretch';
  /** The actions that are valid for this PR; the page shows no other. @req FR:reactor/queue/valid.actions */
  validActions?: ActionKind[];
  /** The labels of the PR with their colors, and the PRs that merging it unblocks. @req FR:reactor/queue/rows.labels.colors */
  labels?: { name: string; color?: string }[];
  unblocks?: { repo: string; number: number; num: number; title: string }[];
  /** The review card: the AI's brief, all its concerns ranked by severity with their total, the size, and true while the review is not done. @req FR:reactor/queue/rows.review */
  /** The review card as one object. @req FR:reactor/queue/rows.review */
  review?: { brief?: string; verdict?: 'approve' | 'request-changes' | 'discuss'; concerns?: { text: string; file?: string; line?: number }[]; concernsTotal?: number; size?: string };
  brief?: string;
  concerns?: string[];
  concernsTotal?: number;
  size?: { files: number; added: number; deleted: number };
  preparing?: boolean;
  /** One plain phrase of what to do next. @req FR:reactor/focus/card.content.why */
  doNext?: string;
  /** Deep context of a decision, for the collapsed More context block. @req FR:reactor/decisions/context.more */
  moreContext?: string;
  /** True when the signed-in user wrote the PR. @req FR:reactor/queue/rows.fields.mine */
  mine?: boolean;
  /** The login that is assigned or was handed the PR, set only when it is not the owner; it says nothing about the state. @req FR:reactor/queue/rows.assignee */
  assignee?: string;
  /** The PR is assigned to the owner. @req FR:reactor/queue/rows.assignee */
  assignedToMe?: boolean;
  /** The owner handed it off, so Assign back shows. @req FR:reactor/queue/rows.assignee */
  handedOff?: boolean;
  /** A bot PR that Reactor assigned to the owner, or marked as the owner's own. @req FR:reactor/queue/rows.adopted */
  adopted?: 'bot';
  /** A bot wrote the PR, so it is approved rather than put on Autopilot. @req FR:reactor/queue/rows.bot */
  bot?: boolean;
  /** The owner took the bot PR over with Approve and merge. */
  takenOver?: boolean;
  /** A push came after the owner's approval. @req FR:reactor/queue/rows.bot.approve-again */
  approveAgain?: boolean;
  /** Each action label the PR has: Autopilot and the flags, so the menu can hide an applied one. @req FR:reactor/queue/rows.fields.applied */
  applied?: LabelActionKind[];
  /** When the owner's snooze ends, ISO 8601. @req FR:reactor/queue/groups.snoozed.until */
  snoozedUntil?: string;
  agent?: string;
  /** The emoji policy sets for the repo. @req FR:reactor/queue/rows.emoji */
  emoji?: string;
  verdict?: string; why?: string; blocker?: string; items?: string[];
  context?: string; problem?: string; proposal?: string; ask?: string;
  /** The button of a fix that Reactor offers, such as Sign in: no question. @req FR:reactor/sweep-driver/decision.cta */
  cta?: string;
  /** What the button of `cta` does: a host route to call, or a page link. @req FR:reactor/sweep-driver/decision.cta.action */
  ctaAction?: CtaAction;
  /** The structured question of the AI, shown as a panel. @req FR:reactor/decisions/panel.where */
  question?: import('./question').QuestionSet;
  steps?: string[]; server?: string; /** The state of the dev server of a live test. @req FR:reactor/board-page/open.rows.extras.server.state */ serverState?: 'starting' | 'running' | 'queued' | 'blocked'; /** When the server began to start, ISO. @req FR:reactor/sweep-driver/live.started */ serverStartedAt?: string; /** The fix or comment of the owner was handled. @req FR:reactor/sweep-driver/live.ack */ ack?: { at: string; text: string }; /** Why no server runs, in plain words. @req FR:reactor/queue/groups.live.active */ serverNote?: string; /** The PR body has no test plan. @req FR:reactor/queue/groups.live.plan */ noTestPlan?: boolean; holder?: string; eta?: string;
  /** Why the row is stalled: no agent works on it. Set only on the owner's own PRs. @req FR:reactor/queue/rows.stalled */
  stalled?: string;
  /** The live test for the Test details flyout: plain steps, a summary, and whether every box of the validation section is checked. @req FR:reactor/queue/rows.fields.livetest */
  /** The saved action or comment that put the row in Pending AI action. */
  pending?: { kind: string; at: string };
  /** Set while Reactor does or will do work on the PR: the subgroup of Queued for AI, the kind of work, and why it waits. @req FR:reactor/queue/groups.pending.reactor */
  /** The text of the decision card: the one source of its title, question, cause, and actions. @req FR:reactor/decisions/quality.card */
  decision?: import("./card").DecisionCard;
  /** The owner's review of another person's PR that is not approved: the open threads, the state, and the words of the last note, linked. @req FR:reactor/queue/rows.reviewed */
  reviewed?: { threads: number; state: string; note?: string; url?: string };
  queued?: { sub: QueuedSub; /** An Updates row that merges the PR. */ merge?: boolean; kind?: string; why?: string; /** The place in the processing order of the whole backlog, 1 first. @req FR:reactor/sweep-driver/queue.rank */ rank?: number; /** Who started it: the owner asked, or Auto-sweep found it. @req FR:reactor/sweep-driver/queue.tag */ origin?: 'asked' | 'auto'; /** An Autopilot PR. */ autopilot?: boolean; /** An Autopilot PR that is approved with no blocker. */ approved?: boolean; /** When the work entered the queue, ISO. @req FR:reactor/sweep-driver/queue.reason */ since?: string; /** Why the host put it where it is: the owner asked, a release blocker or priority, a pin, or it waited too long. @req FR:reactor/sweep-driver/queue.reason */ nextReason?: 'request' | 'pinned' | 'blocker' | 'priority' | 'waited' };
  /** Set on a Sweep in progress row that has a WIP label and no run of Reactor. @req FR:reactor/queue/groups.pending.reactor */
  wipNote?: string;
}
/**
 * What the host did for one refresh request.
 * @req FR:reactor/queue-feed/fresh.@http.refresh.result
 */
export interface RefreshResult {
  /** `updated`: a read changed the queue. `current`: a read changed nothing. `capped`: no read, the last one is too new. `limited`: no read, a rate limit holds. */
  state: 'updated' | 'current' | 'capped' | 'limited';
  /** When the read the answer rests on began. */
  readAt: string;
  added: number; changed: number; removed: number;
  /** Set while a rate limit holds reads. */
  limitedUntil?: string;
  /** Set for `capped`: the age of the last read. */
  ageMs?: number;
}

/** Why a read PR is not shown: a PR named in `queue.exclude`, or a PR that does not ask the owner. `draft`, `approved`, and `focus` appear only in older saved lists. */
export type HiddenWhy = 'draft' | 'approved' | 'focus' | 'excluded' | 'others';

/**
 * @req FR:reactor/queue/$queue-list
 */
/**
 * How the host reads GitHub now, for Monitoring: each repo's last and next check, and the quota left.
 * @req FR:reactor/github-connection/poll.view
 */
export interface PollView {
  repos: { repo: string; checkedAt?: string; nextAt: string; /** Open PRs with CI running. */ running: number }[];
  /** The quota GitHub reported last, by resource (`core`, `graphql`, `search`). */
  budget: Record<string, { remaining: number; limit: number; resetAt: string }>;
  /** Set while the quota is low: scheduled reads wait until this time. */
  heldUntil?: string;
  discoveredAt?: string;
}

export interface QueueList {
  v: 1; at: string; user: string; rows: QueueRow[];
  /** The rows come from an older row shape and are read again. @req FR:reactor/queue-feed/fresh.cache.disk.shape.version */
  stale?: boolean;
  /** The rows are from the last session and no read has confirmed them yet. @req FR:reactor/queue-feed/fresh.cache.marked */
  cached?: boolean;
  /** Collection names in policy order. @req FR:reactor/queue/policy.projects.order */
  collections?: string[];
  /** Display name by `owner/repo`; omitted when none. @req FR:reactor/queue/policy.names */
  names?: Record<string, string>;
  /** Known repos, rows or not; omitted when none. @req FR:reactor/queue/policy.repos */
  repos?: { repo: string; collection: string }[];
  /** Repo names (no owner) that sort first within a collection, in policy order; omitted when none. @req FR:reactor/queue/policy.first-repos */
  firstRepos?: string[];
  /** @deprecated Older saved lists only; live validation PRs are rows of Needs live test. */
  pendingLive?: string[];
  /** Rows flagged stalled. @req FR:reactor/queue/rows.stalled */
  stalled: number;
  /** @deprecated Older saved lists only; each stalled row carries `detail.stalled`. */
  stalledPrs?: string[];
  /** Open PRs read and kept off the list: excluded, or not asking the owner. @req FR:reactor/queue/hidden.count */
  hidden: number;
  /** The hidden PRs with the reason each is hidden; omitted when none. @req FR:reactor/queue/hidden.why */
  hiddenPrs?: { url: string; why: HiddenWhy }[];
  /** Of those, PRs whose head read failed; omitted when none. */
  unread?: number;
  /** The state GitHub answered for each pinned PR (`owner/repo#n`) in this read; a PR with no answer is left out. @req FR:reactor/github-connection/read.pinned.state */
  pinStates?: Record<string, 'open' | 'merged' | 'closed'>;
  /** Set by a host while GitHub's rate limit holds reads: when reads resume. */
  limitedUntil?: string;
}

/** One open milestone of a repo. @req FR:reactor/actions/milestone.list */
export interface Milestone { number: number; title: string; dueOn?: string }
/** The milestone change the owner picked: one there is, none, or a new one with an optional due date (`YYYY-MM-DD`). @req FR:reactor/actions/milestone.set */
export type MilestoneChange = { number: number | null } | { title: string; dueOn?: string };
/** Which waits a pick sets: what this PR waits on, or what waits on it. @req FR:reactor/actions/blocks.@http */
export type BlockWay = 'blockedBy' | 'blocks';
/** Another open PR of the repo. `locked` says why its wait cannot change. @req FR:reactor/actions/blocks.list */
export interface BlockChoice { number: number; title: string; waits: boolean; locked?: 'cycle' | 'stack' | 'text'; /** It has the same milestone as the PR. */ inMilestone?: boolean }
export interface BlockChoices { choices: BlockChoice[]; /** The milestone of the PR. */ milestone?: string }
