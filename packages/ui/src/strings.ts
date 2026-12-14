import type { ActionKind, GroupId, ReadStep } from '@xerilium/catalyst-queue/schema';
import { resolveString } from './genesis';

/**
 * Every UI word in one locale, and the English catalog the app registers with Genesis i18n.
 * Row words (action, reason) come from the queue and its library strings.
 */
export const EN = {
  title: 'Reactor',
  listLabel: 'Do now, in order',
  empty: 'Nothing waits on you.',
  noMatch: 'No PRs match the filters.',
  loading: 'Loading pull requests…',
  retry: 'Try again',
  ownOnly: 'Only your own repos are read. To add owners, create .xe/config/reactor.json with {"queue.owners":"org-a,org-b"}.',
  refresh: 'Refresh',
  details: 'Details',
  pendingLive: 'Pending live review:',
  none: 'none',
  updated: 'Updated',
  min: 'min',
  ageSeconds: '{{n}} s ago',
  ageMinutes: '{{n}} min ago',
  ageHours: '{{n}} h ago',
  stepSignin: 'Signing in to GitHub…',
  stepList: 'Listing PRs for {{owner}} ({{n}} of {{of}})…',
  stepRead: 'Reading PR {{n}} of {{of}}…',
  stepDetail: 'Reading comments, files, and checks of {{prs}}…',
  limit: 'Rate limited. Retry at {{time}}.',
  prOne: '{{n}} PR',
  prMany: '{{n}} PRs',
  stalled: '{{prs}} stalled with no agent.',
  hidden: '{{prs}} not shown.',
  unread: '{{prs}} could not be read.',
  run: 'Run actions',
  runTip: 'Ask the host to run every saved action',
  search: 'Filter by number, title or repo',
  searchLabel: 'Filter PRs',
  snoozed: '{{n}} snoozed till Monday',
  shown: '{{n}} of {{all}} open PRs shown',
  asOf: 'As of {{time}} ({{age}})',
  latest: 'Latest',
  latestTip: 'Latest milestone per repo',
  milestones: 'Milestone',
  milestoneMenu: 'All milestones',
  noMilestone: 'None',
  noMilestoneTip: 'No milestone',
  ln: '{{n}} ln',
  xe: '.xe {{n}}',
  eta: 'ETA {{eta}}',
  server: 'Running server',
  agent: 'Owner session',
  ignored: 'ignored',
  ignoredTip: 'Ignored by the sweep',
  sinceUpdate: 'Since last update',
  linesTip: 'Lines changed',
  xeTip: '.xe/ lines changed',
  toggle: 'Toggle details',
  actionLabel: 'Action',
  commentLabel: 'Comment',
  commentHint: 'Press Cmd+Enter or Ctrl+Enter to save',
  edit: 'Edit',
  clear: 'Clear',
  agoM: '{{n}}m',
  agoH: '{{n}}h',
  agoD: '{{n}}d',
  dAction: 'Action',
  dActionText: '{{kind}} · set {{age}} ago',
  dContext: 'Context',
  dProblem: 'Problem',
  dProposal: 'Proposal',
  dBlocker: 'Blocker',
  dWhy: 'Why',
  dReason: 'Reason',
  dVerdict: 'Verdict',
  dSteps: 'Test steps',
  dAuthor: 'Author',
  dWip: 'WIP label',
  dWipText: 'added {{age}} ago',
  dFailed: 'Failed',
  noServer: 'No server running',
  save: 'Save',
  cancel: 'Cancel',
  runConfirm: 'These need your go before they run: {{keys}}.',
  runGo: 'Run them',
  runFailed: '{{n}} failed to run.',
  paneLabel: 'PR pane',
  paneBack: 'Back',
  paneForward: 'Forward',
  paneReload: 'Reload',
  paneStop: 'Stop',
  paneExternal: 'Open in default browser',
  paneMore: 'More',
  paneClose: 'Close pane',
  paneAddress: 'Address',
  paneResize: 'Resize pane',
  paneCopy: 'Copy link',
  paneZoomIn: 'Zoom in',
  paneZoomOut: 'Zoom out',
  paneZoomReset: 'Reset zoom',
  paneFind: 'Find in page',
  paneSignOut: 'Sign out',
  paneEmptyTitle: 'Select a PR to read it here',
  paneEmptyHint: 'Click a PR number, or press Enter on a row.',
  paneNext: 'Open next: {{chip}}',
  paneSignIn: 'Sign in to GitHub once. Reactor remembers it.',
  paneBlocked: 'Blocked: {{host}}.',
  paneError: "Can't reach GitHub.",
  paneStale: 'This PR is no longer in the list.',
  paneRetry: 'Retry',
  paneBrowser: 'Open in browser',
  paneDismiss: 'Dismiss',
  typeFeat: 'Feature',
  typeFix: 'Fix',
  typeSong: 'Song',
  typeAlbum: 'Album',
  typeAI: 'Action item',
  act_none: '⚡',
  act_clear: '✖ Clear {{kind}}',
  act_done: '✅ Done',
  act_review: '🔍 Review',
  act_snooze: '💤 Snooze',
  act_approve: '👍 Approve',
  act_autopilot: '🏷️ Autopilot',
  act_sweep: '🔄 Sweep',
  act_live: '🧪 Live test',
  act_refresh: '🔃 Refresh',
  act_assist: '🪄 Assist',
  act_comment: '💬 Comment',
  group_pending: '⏳ Pending AI action',
  group_approval: '✅ Needs approval',
  group_decision: '🧭 Needs decision',
  group_review: '👀 Needs review',
  group_live: '🔬 Needs live test',
  'group_autopilot-approved': '🏷️ Needs Autopilot · approved',
  group_autopilot: '🏷️ Needs Autopilot',
  group_sweep: '🤖 Autopilot · needs sweep',
  'group_autopilot-review': '🤖 Autopilot · needs review',
  group_paused: '⏸️ Paused',
  group_changes: '✍️ Pending changes',
  group_fit: '❓ Does not fit a group',
} as const;

type Key = keyof typeof EN;
type Vars = Record<string, string | number>;

const fill = (s: string, v: Vars = {}) => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(v[k] ?? ''));

/**
 * One word or line: the active Genesis catalog first, English when none is loaded.
 * @req FR:reactor/board-page/look.words
 */
export const t = (key: Key, vars?: Vars): string => resolveString(`reactor.${key}`, vars) || fill(EN[key], vars);

/** The words as properties, so `S.title` reads like the key. */
export const S = new Proxy({} as Record<Key, string>, { get: (_, key: string) => t(key as Key) });

/** `12 s ago`, `3 min ago`, `2 h ago`. */
export function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return t('ageSeconds', { n: s });
  if (s < 3600) return t('ageMinutes', { n: Math.floor(s / 60) });
  return t('ageHours', { n: Math.floor(s / 3600) });
}

/** The loading line for one read step. */
export function stepText(s: ReadStep): string {
  switch (s.step) {
    case 'signin': return t('stepSignin');
    case 'list': return t('stepList', { owner: s.owner, n: s.n, of: s.of });
    case 'read': return t('stepRead', { n: s.n, of: s.of });
    case 'detail': return t('stepDetail', { prs: prs(s.of) });
  }
}

/** `Rate limited. Retry at 14:05.` in local time. */
export const limitText = (iso: string) => { const d = new Date(iso); return t('limit', { time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }); };

export const prs = (n: number) => t(n === 1 ? 'prOne' : 'prMany', { n });
export const stalledText = (n: number) => t('stalled', { prs: prs(n) });
export const hiddenText = (n: number) => t('hidden', { prs: prs(n) });
export const unreadText = (n: number) => t('unread', { prs: prs(n) });

/** The title of a group, with its emoji. @req FR:reactor/board-page/open.groups */
export const groupTitle = (id: GroupId): string => t(`group_${id}`);
/** The words of one action kind, `none` for the empty choice. @req FR:reactor/board-page/act.select */
export const actionWord = (kind: ActionKind | 'comment' | 'none'): string => t(`act_${kind}`);
/** `15m`, `9h`, `2d`: the time since a moment. */
export function sinceText(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return t('agoM', { n: m });
  if (m < 1440) return t('agoH', { n: Math.floor(m / 60) });
  return t('agoD', { n: Math.floor(m / 1440) });
}
export const snoozedText = (n: number) => t('snoozed', { n });
