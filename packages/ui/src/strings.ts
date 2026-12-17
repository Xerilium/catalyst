import { ACTION_ICON, ACTION_TEXT, parentOf, type ActionKind, type GroupId, type ParentId, type ReadStep, type RowType } from '@xerilium/catalyst-queue/schema';
import { resolveString } from './genesis';

/**
 * Every UI word in one locale, and the English catalog the app registers with Genesis i18n.
 * Row words (action, reason) come from the queue and its library strings.
 */
export const EN = {
  title: 'Reactor',
  eyebrow: 'Catalyst',
  windowTitle: 'Reactor ({{n}} need you)',
  needsMe: '🎯 Needs me',
  needsMeTip: 'Only groups where the next move is yours: approve, decide, review, live test, Autopilot',
  listLabel: 'Do now, in order',
  empty: 'Nothing waits on you.',
  noMatch: 'No PRs match.',
  settings: 'Settings',
  menu: 'Menu',
  settingsOpen: 'Open Settings',
  settingsTitle: 'Settings',
  settingsBack: 'Back to the board',
  settingsSearch: 'Search settings',
  settingsSearchLabel: 'Search settings',
  sShow: 'Show',
  sShowAll: 'All',
  sShowIncluded: 'Included',
  sShowExcluded: 'Excluded',
  sShowFocus: 'Focus',
  sAddRepoSearching: 'Searching…',
  sAddRepoNone: 'No repo found. Type owner/repo to add it by name.',
  sAddButton: 'Add',
  sAdded: 'Added',
  sNoRepos: 'No repo matches.',
  sInclude: 'Include',
  sFocus: 'Focus',
  sFocusTip: 'Focus keeps Autopilot out of the action select.',
  sRemove: 'Remove',
  sIcon: 'Icon for {{repo}}',
  sPickTitle: 'Choose an icon',
  sPickSearch: 'Search icons',
  sSettingsHint: 'Every change saves at once. Undo is one click away.',
  sCollections: 'Collections',
  sNewCollection: 'New collection',
  sCollectionName: 'Name of collection {{name}}',
  sCollectionRename: 'Rename {{name}}',
  sToastNewCollection: 'Added collection {{name}}.',
  sToastRenameCollection: 'Renamed {{name}} to {{to}}.',
  sToastRemoveCollection: 'Deleted collection {{name}}. Its repos went back to their owners.',
  sAddSourceLabel: 'Search GitHub, or type an owner or owner/repo',
  sAddOwnerHint: 'owner',
  sToastAddSource: 'Added {{src}}.',
  sToastCommand: 'Saved the command for {{name}}.',
  sToastMoveSource: 'Moved {{src}} to {{collection}}.',
  sRepoName: 'Name of {{repo}}',
  sRepoRename: 'Rename {{repo}}',
  sToastName: 'Named {{repo}} {{name}}.',
  sToastNameAuto: '{{repo}} uses its repo name.',
  sNoCollections: 'No collection yet.',
  sAppearance: 'Appearance',
  sTheme: 'Theme',
  sThemeLight: 'Light',
  sThemeDark: 'Dark',
  sAboutSuiteName: 'Catalyst',
  sMoreFor: 'More for {{name}}',
  sCollapse: 'Collapse {{name}}',
  sExpand: 'Expand {{name}}',
  sShowOnBoard: 'Show {{name}} on board',
  sToastHidden: 'Hid {{name}} from the board.',
  sToastShown: 'Showing {{name}} on the board.',
  sIncludes: 'Includes',
  sIncludesEdit: 'Edit includes…',
  sIncludesClose: 'Close includes',
  sIncludesHint: 'Add an owner or a repo. Use * to match any text, like microsoft/finops-* or */docs. A wildcard matches the repos and owners the board already knows.',
  sIncludesAdd: 'Add owner or repo',
  sIncludesPlaceholder: 'owner or owner/repo',
  sIncludesAddButton: 'Add to includes',
  sIncludesEmpty: 'Nothing included yet. Add an owner or repo.',
  sIncludesDuplicate: 'Already in this collection',
  sIncludeEntry: 'Edit {{rule}}',
  sIncludeEntryName: 'Entry {{rule}}',
  sRemoveRule: 'Remove {{rule}}',
  sNoRules: 'Nothing included yet. Add an owner or repo.',
  sToastRuleEdit: 'Changed {{from}} to {{to}} in {{name}}.',
  sRepoCount: '{{n}} repos',
  sOpenCount: '{{n}} open',
  sFirstLabel: 'Get started',
  sSignedIn: 'Reading PRs as {{user}}.',
  sPickSearchEmpty: 'No icons match “{{q}}”. Try another word.',
  sPickResults: 'Results',
  sPickCategories: 'Icon categories',
  sPickDefault: 'Use default',
  sPickIcons: 'Icons',
  sPickEmoji: 'Emoji',
  sThemeSystem: 'System',
  sAboutTitle: 'About Reactor',
  sAboutHeadline: 'Development in perpetual motion.',
  sAboutTagline: 'Autonomous engineering orchestration across your entire repository ecosystem.',
  sAboutVersion: 'v{{version}}',
  sAboutCopyright: '© {{year}} Xerilium LLC',
  sToastRemoveOwner: 'Removed {{name}}. Its repos left the board.',
  sToastIconDefault: '{{repo}} uses its default icon.',
  sRename: 'Rename',
  sChangeIcon: 'Change icon…',
  sMoveUpItem: 'Move up',
  sMoveDownItem: 'Move down',
  sDeleteCollection: 'Delete collection',
  sToastRuleAdd: 'Added {{rule}} to {{name}}.',
  sToastRuleRemove: 'Removed {{rule}} from {{name}}.',
  sMoveToCollection: 'Move to collection',
  sNewCollectionItem: 'New collection…',
  sOpenOnGitHub: 'Open on GitHub',
  sRemoveAccount: 'Remove the account to drop it',
  sFirstTitle: 'Choose what the board reads',
  sFirstHint: 'Only your own repos are read until you add an owner or a repo.',
  sFirstOwner: 'Add a GitHub account',
  sFirstRepo: 'Add a repo',
  sSaved: 'Saved',
  sSaveFailed: 'Could not save. {{message}}',
  sToastExcluded: 'Excluded {{repo}}. {{n}} PRs left the board.',
  sToastIncluded: 'Included {{repo}}.',
  sToastFlagOn: '{{flag}} on for {{repo}}.',
  sToastFlagOff: '{{flag}} off for {{repo}}.',
  sToastIcon: 'Icon of {{repo}} saved.',
  sToastRemoveRepo: 'Removed {{repo}}.',
  sToastMove: 'Moved {{name}}.',
  sToastUndone: 'Undone.',
  sLoading: 'Reading the policy…',
  sUnavailable: 'This host cannot edit the policy.',
  boardSettings: 'Settings',
  settingsLine: 'Settings',
  about: 'About',
  madeByLine: 'Xerilium',
  toggleSidebar: 'Toggle sidebar',
  sidebarLabel: 'Filters',
  sidebarRepos: 'Repos',
  sidebarResize: 'Resize sidebar',
  emptyRefresh: 'Refresh',
  firstTitle: 'Choose what Reactor reads',
  firstHint: 'No owner or repo is set. Reactor reads only your own repos until you add some.',
  errorTitle: 'Could not read the board',
  loadingGroups: 'Loading the board',
  keySettings: 'Open Settings',
  keyNav: 'Show or hide navigation',
  keyScope: 'Move to the scope rail',
  toggleRail: 'Show or hide navigation',
  needsLens: 'Show',
  railAllShort: 'All',
  togglePane: 'Show or hide the PR pane',
  filters: 'Filters',
  railLabel: 'Scope',
  navAvatar: 'Avatar of {{user}}',
  sAccount: 'Account',
  sAcctViaLine: 'Signed in via {{source}}',
  sAcctSource: 'Token source',
  sAcctOrder: 'Tried in this order: {{order}}',
  sAcctAuto: 'Automatic',
  sAcctNone: 'No sign-in found. Run `gh auth login`, or set GITHUB_TOKEN.',
  sAcctSwitch: 'Switch account',
  sAcctOut: 'Sign out',
  sAcctOutNote: 'Sign out clears the GitHub sign-in of the PR pane. Your token comes from {{source}}; end it there to stop reading.',
  sAcctNoPane: 'The PR pane is part of the desktop app, so there is no sign-in to clear here.',
  sAcctName: 'github.com/{{user}}',
  navTipNeeds: 'Needs me · {{n}}',
  railNeeds: 'Needs me',
  railAll: 'All PRs',
  railRepos: '{{n}} repos',
  railMilestones: 'Milestones',
  railMore: 'More',
  pinTip: '{{name}} · {{open}} open',
  pinRemove: 'Remove from navigation',
  pinRemoveKey: 'Remove from navigation (Delete)',
  milestoneSearch: 'Search milestones',
  milestoneNoMatch: 'No milestone matches',
  railCollectionTip: '{{name}} · {{needs}} need you · {{open}} open',
  railSelectAll: 'Select all',
  railSelectNone: 'Select none',
  searchClear: 'Clear search',
  refreshTip: 'Refresh from GitHub · updated {{age}} ago ({{time}})',
  staleAge: 'Updated {{age}} ago',
  activeFilters: 'Active filters',
  removeFilter: 'Remove filter: {{name}}',
  clearFilters: 'Clear filters',
  loading: 'Loading pull requests…',
  retry: 'Try again',
  ownOnly: 'Only your own repos are read. To add owners,',
  ownOnlyLink: 'open Settings',
  refresh: 'Refresh',
  details: 'Details',
  stalledChip: 'Stalled: {{reason}}',
  noRepoName: 'No milestone',
  filtered: 'Filtered',
  footerLabel: 'Repository links',
  repoPulls: '{{repo}} · open pull requests',
  repoFiltered: '{{repo}} · milestone {{ms}}',
  noMilestoneWord: 'no milestone',
  etaWord: 'Review ETA',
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
  unread: '{{prs}} could not be read.',
  search: 'Search PRs',
  searchLabel: 'Search PRs',
  shownLine: '{{n}} of {{all}} open',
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
  agentTitle: 'Owner session: {{title}}',
  sinceUpdate: 'Since last update',
  linesTip: 'Lines changed',
  xeTip: '.xe/ lines changed',
  toggle: 'Toggle details',
  actionLabel: 'Action for the AI',
  actionTitle: 'Action for the AI: Done, Review, Snooze, Approve, Autopilot, Sweep, Comment',
  draftPrefix: 'Draft: ',
  commentLabel: 'Comment',
  commentHint: 'Comment for AI on this PR',
  edit: 'Edit',
  clear: 'Clear',
  agoM: '{{n}}m',
  agoH: '{{n}}h',
  agoD: '{{n}}d',
  dAction: 'Action',
  dComment: 'Comment',
  dStatus: 'Status',
  dWaitingOn: 'Waiting on',
  draftChip: 'Draft',
  dMilestone: 'Milestone',
  dDue: 'due {{date}}',
  dSize: 'Size',
  dUpdated: 'Updated',
  dAgo: '{{age}} ago',
  dAuthorLine: 'Author: {{author}}',
  dDraftLine: 'Draft PR',
  dActionText: '{{text}} · set {{age}} ago',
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
  dWipText: 'WIP label added {{age}} ago',
  dFailed: 'Failed',
  noServer: 'No server running',
  save: 'Save',
  cancel: 'Cancel',
  bannerMore: '+{{n}} more · details',
  bannerDetails: 'details',
  bannerAffected: 'Affected:',
  bannerLabel: 'Banners',
  undo: 'Undo',
  actBusy: 'Working…',
  approveDialog: 'Approve this PR?',
  approveDetail: 'This submits your approving review on {{repo}} #{{n}}: {{title}}',
  approveGo: 'Approve',
  approveCancel: 'Cancel',
  commentSaved: 'Saved a comment on {{repo}} #{{n}}.',
  snoozedUntil: 'Snoozed until {{date}}',
  snoozedSome: 'Snoozed',
  latestNone: 'Repos without one: no-milestone PRs',
  keysTitle: 'Keyboard shortcuts',
  keysClose: 'Close',
  keyMove: 'Move between rows',
  keyOpen: 'Load the PR in the pane',
  keyExternal: 'Open in the default browser',
  keyDetails: 'Open or close details',
  keyAction: 'Action menu',
  keyComment: 'Comment',
  keySearch: 'Search',
  keyGroup: 'Jump to a Needs me group',
  keyEscape: 'Clear search, then close menus',
  keyPane: 'Toggle the pane',
  keySwitch: 'Switch board and pane',
  keyHelp: 'This sheet',
  retryNow: 'Retry',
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
  paneMissingTitle: 'Sign in to GitHub to open this PR',
  paneMissingHint: 'This PR is private or does not exist for signed-out visitors.',
  paneHiddenTitle: 'This PR is not visible to your GitHub account.',
  paneHiddenHint: 'It may be private to an organization you have not joined, or it may not exist.',
  paneSignInButton: 'Sign in',
  paneSignInOther: 'Sign in with another account',
  paneRetry: 'Retry',
  paneBrowser: 'Open in browser',
  paneAllow: 'Allow {{host}}',
  paneDismiss: 'Dismiss',
  type_feat: 'Feature',
  type_fix: 'Fix',
  type_song: 'Song',
  type_album: 'Album',
  type_AI: 'Action item',
  type_FR: 'Feature request',
  type_docs: 'Docs',
  type_chore: 'Chore',
  type_CI: 'CI',
  type_refactor: 'Refactor',
  type_spec: 'Spec',
  type_perf: 'Performance',
  type_test: 'Test',
  type_build: 'Build',
  type_style: 'Style',
  type_revert: 'Revert',
  type_other: 'Other',
  act_none: '⚡',
  act_clear: '✖ Clear {{icon}}',
  act_done: 'Done',
  act_review: 'Review',
  act_snooze: 'Snooze',
  act_approve: 'Approve',
  act_autopilot: 'Autopilot',
  act_sweep: 'Sweep',
  act_live: 'Live test',
  act_refresh: 'Refresh',
  act_assist: 'Assist',
  act_blocker: 'Release: Blocker',
  act_priority: 'Release: Priority',
  act_stretch: 'Release: Stretch',
  act_remove: '✖ Remove {{name}}',
  act_comment: 'Comment…',
  act_editComment: 'Edit comment',
  group_pending: '⏳ Pending AI action',
  'group_grp-review': '👀 Needs review',
  group_approval: 'AI recommends approval',
  group_review: 'AI recommends changes',
  group_unreviewed: 'Pending AI review',
  group_decision: '🧭 Needs decision',
  group_live: '🔬 Needs live test',
  'group_grp-needs-autopilot': '🏷️ Needs Autopilot',
  'group_autopilot-approved': 'Approved',
  'group_autopilot-attention': 'Needs attention',
  group_autopilot: 'Pending review',
  'group_autopilot-draft': 'Draft',
  'group_grp-autopilot': '🤖 Autopilot',
  'group_sweep-active': 'Sweep in progress',
  group_sweep: 'Pending sweep',
  'group_grp-paused': '⏸️ Paused',
  group_paused: 'Paused by label',
  group_snoozed: 'Snoozed',
  'group_grp-waiting': '⌛ Waiting on others',
  group_waiting: 'Pending merge',
  group_changes: 'Pending changes',
  'group_waiting-draft': 'Draft',
  group_fit: '❓ Does not fit a group',
  sLayout: 'Group layout',
  sLayoutHint: 'Layered nests sub-groups under their parent.',
  sLayoutLayered: 'Layered',
  sLayoutFlat: 'Flat',
  sCommands: 'Agent commands',
  sCommandsHint: 'What an agent runs for Review and Sweep. {pr} stands for the PR number and {repo} for owner/repo. Separate steps with a semicolon. Empty uses the default.',
  sCmdReviewCatalyst: 'Review, Catalyst repo',
  sCmdSweepCatalyst: 'Sweep, Catalyst repo',
  sCmdReviewOther: 'Review, other repo',
  sCmdSweepOther: 'Sweep, other repo',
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
/** The tip and label of a stalled row. @req FR:reactor/board-page/open.rows.stalled */
export const stalledText = (reason: string) => t('stalledChip', { reason });
export const unreadText = (n: number) => t('unread', { prs: prs(n) });

/**
 * The title of a group, with its emoji. @req FR:reactor/board-page/open.groups
 * @req FR:reactor/board-page/open.groups.titles
 */
export const groupTitle = (id: GroupId | ParentId): string => t(`group_${id}`);
/**
 * The title of a leaf group in the Flat layout: `Parent: Child`, or its own title when it has no parent.
 * @req FR:reactor/board-page/open.groups.flat
 */
export const flatTitle = (id: GroupId): string => { const p = parentOf(id); return p ? `${groupTitle(p)}: ${groupTitle(id)}` : groupTitle(id); };
/** The name of one action kind, without its icon. @req FR:reactor/board-page/act.select.words */
export const actionName = (kind: ActionKind): string => t(`act_${kind}`);
/** The icon and name of one action kind, as the menu shows it. */
export const actionWord = (kind: ActionKind): string => `${ACTION_ICON[kind]} ${actionName(kind)}`;
/** The one-line description of an action kind. @req FR:reactor/board-page/act.select.words */
export const actionText = (kind: ActionKind): string => ACTION_TEXT[kind];
/** The name of a PR type, for its tooltip and accessible name. @req FR:reactor/board-page/open.rows.type.tip */
export const typeName = (type: RowType): string => t(`type_${type}`);
/**
 * `15m`, `9h`, `2d`: the time since a moment, rounded to the nearest unit.
 * @req FR:reactor/board-page/open.rows.extras.age
 */
export function sinceText(ms: number): string {
  const m = Math.max(0, ms / 60_000);
  if (m < 60) return t('agoM', { n: Math.round(m) });
  if (m < 1440) return t('agoH', { n: Math.round(m / 60) });
  return t('agoD', { n: Math.round(m / 1440) });
}
/**
 * The title of the Snoozed group: the soonest end of its rows, as `Snoozed until Dec 14`.
 * @req FR:reactor/board-page/open.groups.snoozed
 */
export function snoozedTitle(ends: (string | undefined)[]): string {
  const at = ends.map((e) => Date.parse(e ?? '')).filter((x) => x > 0).sort((a, b) => a - b)[0];
  return at === undefined ? S.snoozedSome : t('snoozedUntil', { date: new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) });
}

/**
 * `n of N open PRs shown.`
 * @req FR:reactor/board-page/open.shown
 */
export const shownText = (n: number, all: number) => t('shownLine', { n, all });

/**
 * `Mmm d hh:mm` for an ISO time; any other text stays as the report wrote it.
 * @req FR:reactor/board-page/open.rows.extras.eta
 */
export function etaText(eta: string): string {
  if (!/^\d{4}-\d\d-\d\dT/.test(eta)) return eta;
  const d = new Date(eta);
  if (Number.isNaN(d.getTime())) return eta;
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()} ${hm}`;
}
