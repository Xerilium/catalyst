/**
 * What a shell gives the page. No credential is part of it: a host keeps any secret itself.
 */
import type { PrLink } from '@xerilium/catalyst-queue/prLink';
import type { OpenOptions, PaneHost } from './pane';
import type { Platform } from './platform';
import type { DriverView, Preflight, Run, Usage, Verification } from './capacity';
import type { ActResult, ActionKind, Banner, FlagKind, PageState, PollView, QueueList, ReadStep, RefreshResult, SavedActions, BlockChoices, BlockWay, Milestone, MilestoneChange } from '@xerilium/catalyst-queue/schema';
import type { FocusCommand, FocusSnapshot } from '@xerilium/catalyst-queue/focus';

/** What the host reports while it reads. */
export interface LoadStatus { step?: ReadStep; ownOnly?: boolean }

/** A menu command the shell sends to the page. */
export type ShellCommand = 'settings' | 'scope' | 'shortcuts' | 'refresh' | 'nav' | 'nav-size';

/** The repo rules the Settings window reads and saves, as the policy route answers them. */
export interface PolicyView { file: string; values: Record<string, string>; repos: { repo: string; collection: string; excluded: boolean }[] }

/** Where the sign-in comes from, as the account route answers it. Nothing secret is part of it. @req FR:reactor/github-connection/auth.account */
export interface AccountView { source: 'env' | 'gh' | null; picked: 'auto' | 'env' | 'gh'; order: ('env' | 'gh')[]; sources: { id: 'env' | 'gh'; label: string; has: boolean }[] }

/** Each repo's Catalyst class and installed version, and a newer Reactor release when there is one. @req FR:reactor/app/host.catalyst */
/** Where a command suggestion comes from. @req FR:reactor/app/host.commands */
export type CommandSource = 'repo' | 'user' | 'plugin' | 'builtin';
export interface CommandSuggestion { name: string; source: CommandSource; plugin?: string; /** The id of the platform that has it. */ platform?: string }
/** A platform found on the machine: whether Reactor can run it yet, and why not. @req FR:reactor/app/host.commands.platform */
export interface CommandPlatform { id: string; name: string; runs: boolean; reason?: string }
/** The commands of every agent platform found, Claude Code first, and of each repo's local clone (no path when none was found). */
export interface CommandsView { platforms: CommandPlatform[]; commands: CommandSuggestion[]; repos: Record<string, { path?: string; clone?: string; commands: CommandSuggestion[] }> }
/** What an install or upgrade opened; `labels` is set when the owner asked for them. */
export interface CatalystPr { number: number; url: string; /** False when the host could not put the PR on the board. @req FR:reactor/app/host.install.refresh */ listed?: boolean; labels?: { applied: boolean; failed: { label: string; reason: string }[]; note?: string } }
/**
 * What a failed install or upgrade throws, beside its short message: the raw output, and for a branch an earlier run left, the code, the branch, and its open pull request.
 * @req FR:reactor/app/host.install.error
 * @req FR:reactor/app/host.install.branch
 */
export interface CatalystPrFailure { message: string; details?: string; /** The host saw no clear cause, so the page says its own sentence. @req FR:reactor/app/host.install.error */ generic?: boolean; code?: 'pr-open' | 'branch-exists' | 'up-to-date'; branch?: string; pr?: { number: number; url: string; listed?: boolean } }
/** What to do with a branch an earlier run left with no pull request. */
export type BranchMode = 'reuse' | 'new';
/** What an upgrade does with the branch there: `reset` puts it back on the default branch first. @req FR:reactor/app/host.upgrade.options */
export type UpgradeMode = BranchMode | 'reset';
/** What the host knows of the upgrade branch of a repo. @req FR:reactor/app/host.upgrade.check */
export interface UpgradeCheck { branch: string; pr?: { number: number; url: string; autopilot: boolean; listed?: boolean }; targetsLatest: boolean; version: string }
/** The Autopilot label of the policy, and the named repos that do not have it. @req FR:reactor/app/host.autopilot */
export interface AutopilotView { missing: string[]; label: { name: string; color: string; description: string } }
/** A package manager an install or an upgrade can use. @req FR:reactor/app/host.install.pm */
export type Pm = 'npm' | 'pnpm' | 'yarn' | 'bun';
/** The package manager of a repo, and where it came from: its lock file, its owner's repos, or the default. */
export interface PmView { pm: Pm; from: 'repo' | 'owner' | 'default' }
/** What the host knows of Catalyst in one repo; another repo has its install state too. @req FR:reactor/app/host.catalyst.install */
export interface RepoCatalyst { catalyst: boolean; version?: string; installBranch?: string; installPr?: { number: number; url: string; state: 'open' | 'merged' | 'closed'; listed?: boolean }; installUnknown?: boolean; /** The upgrade branch to the current version, while it is on GitHub. @req FR:reactor/app/host.catalyst.upgrade */ upgradeBranch?: string; /** The newest upgrade PR to the current version. */ upgradePr?: { number: number; url: string; state: 'open' | 'merged' | 'closed'; listed?: boolean; /** True when the PR has the Autopilot label; unknown when missing. */ autopilot?: boolean }; upgradeUnknown?: boolean }
export interface CatalystView { current: string; repos: Record<string, RepoCatalyst>; reactor?: { latest: string; url: string } }

/** The Sweep Manager: whether one runs, where it works, and the most workers. @req FR:reactor/sweep-driver/run.worktree */
export interface ManagerView { status: 'running' | 'idle' | 'not-found'; session?: string; sessionName?: string; pinned?: string; folder: string; defaultFolder: string; maxWorkers: number }

/** What the page asks of the host. Nothing here merges or closes a PR. */
export type QueueAction = { type: 'refresh'; /** The PRs of the current view as `owner/repo#n`, in view order; left out for the whole board. @req FR:reactor/board-page/state.refresh.scope */ view?: string[]; /** The milestones selected, so the host reads all of their PRs. */ milestones?: string[] };

/**
 * @req FR:reactor/board-page/open.input
 * @req FR:reactor/board-page/$queue-host
 * @req FR:reactor/board-page/keep.save
 * @req FR:reactor/board-page/read.@host
 * @req FR:reactor/board-page/read.input
 */
import type { AgentInfo, AgentRole, AgentScope } from './agents';
export type { AgentInfo, AgentRole, AgentScope } from './agents';

export interface QueueHost {
  /** The queue. Rejects with a readable message when the read fails. */
  queue(): Promise<QueueList>;
  /** Calls `fn` when the list may have changed. Returns the unsubscribe. */
  subscribe(fn: () => void): () => void;
  /** Does the action. A refresh answers what the host did, and rejects with the host's message (and `resetAt` when rate limited) when the read fails. @req FR:reactor/board-page/state.refresh.result */
  act(action: QueueAction): Promise<RefreshResult | void>;
  /** Opens the app log in the system's default app. @req FR:reactor/board-page/settings.log */
  openLog?(): Promise<void>;
  /** Shows the log file in the system file manager. */
  revealLog?(): Promise<void>;
  /** The read step now, and whether only the owner's own repos are read. */
  status?(): Promise<LoadStatus>;
  /** Loads a PR url in the pane, or in the default browser with `external`. */
  open(url: string, options?: OpenOptions): void;
  /** The pane beside the board, when the shell has one. */
  pane?: PaneHost;
  /** The saved actions and comments. @req FR:reactor/queue/$pr-action */
  actions?(): Promise<SavedActions>;
  /**
   * Does the action on one PR (`owner/repo#n`) now, and answers what happened; or clears its snooze or queued request with null.
   * Rejects with the host's plain message when the step fails. `op` says add or remove for a flag.
   * @req FR:reactor/actions/set.result
   */
  setAction?(key: string, action: { kind: ActionKind; /** The login to assign, for `hand-off`. @req FR:reactor/board-page/act.handoff */ assignee?: string; op?: 'add' | 'remove'; /** The importance label this one swaps out: the host removes it and adds this one in one step. @req FR:reactor/board-page/act.select.importance */ replaces?: FlagKind; /** True after the owner confirmed the risk the host named, such as a pending draft review. @req FR:reactor/board-page/act.draft */ confirm?: string[] } | null): Promise<ActResult | void>;
  /** Shares what Focus shows with an agent, and takes its commands. @req FR:reactor/focus/agent.read @req FR:reactor/focus/agent.act */
  focus?: { publish(s: FocusSnapshot): void; onCommand(fn: (c: FocusCommand) => void): () => void };
  /** Saves the comment of one PR, or clears it with null. */
  setComment?(key: string, text: string | null): Promise<void>;
  /** Without an argument, reads the saved page state; with one, saves it. */
  state?(next?: PageState): Promise<PageState>;
  /** The banners above the list; none when there are none. @req FR:reactor/queue-feed/$banner */
  banners?(): Promise<Banner[]>;
  /** The platform of the shell, so the page writes the right keys. @req FR:reactor/app/native.keys */
  platform?: Platform;
  /** Calls `fn` for a menu command of the shell. Returns the unsubscribe. @req FR:reactor/board-page/keys.settings */
  onCommand?(fn: (c: ShellCommand) => void): () => void;
  /** Asks the owner in a native sheet; the page uses its own dialog without one. @req FR:reactor/app/host.bridge.confirm */
  /** The people of a repo the owner can hand a PR to. @req FR:reactor/board-page/act.handoff */
  collaborators?(repo: string): Promise<{ login: string; name?: string }[]>;
  /** The open milestones of a repo, soonest first. @req FR:reactor/actions/milestone.list */
  milestones?(repo: string): Promise<Milestone[]>;
  /** Sets, removes, or creates the milestone of one PR; rejects with the host's plain message. @req FR:reactor/actions/milestone.set */
  setMilestone?(key: string, change: MilestoneChange): Promise<{ message: string }>;
  /** The other open PRs of the repo, and which waits are there, in the named direction. @req FR:reactor/actions/blocks.list */
  blockChoices?(key: string, way: BlockWay): Promise<BlockChoices>;
  /** Saves the waits of one direction, as changes only. @req FR:reactor/actions/blocks.line */
  setBlocks?(key: string, way: BlockWay, change: { add: number[]; remove: number[] }): Promise<{ message: string }>;
  confirm?(o: { message: string; detail?: string; confirm: string; cancel: string }): Promise<boolean>;
  /** Sets the system theme of the window: system, light, or dark. */
  setTheme?(mode: 'system' | 'light' | 'dark'): void;
  /** Whether the window is full screen, so the traffic lights are gone. @req FR:reactor/app/native.titlebar.lights */
  fullscreen?(): Promise<boolean>;
  /** Calls `fn` when the window enters or leaves full screen. Returns the unsubscribe. */
  onFullscreen?(fn: (on: boolean) => void): () => void;
  /** Calls `fn` for a link to one PR from another app. To listen says the board is ready for one. Returns the unsubscribe. @req FR:reactor/app/link.wait */
  onLink?(fn: (link: PrLink) => void): () => void;
  /** The shell tells the page the instant the owner chooses Quit (menu, Cmd+Q, window close), before the host answers. @req FR:reactor/sweep-driver/quit.local */
  onQuitting?(fn: () => void): () => void;
  /** The shell sends one plain line each time the quit changes step. @req FR:reactor/sweep-driver/quit.local.status */
  onQuitStatus?(fn: (text: string) => void): () => void;
  /** Opens the shell's menu under the header button, on a platform whose menu bar hides. @req FR:reactor/app/native.menu.windows.button */
  menu?(): void;
  /** Creates an issue in Xerilium/catalyst with the owner's own words, and answers it. @req FR:reactor/app/host.feedback */
  /** Makes error details safe for a bug report: no personal paths, names, or emails, and no secrets. @req FR:reactor/board-page/error.report.anon */
  anonymize?(text: string): Promise<string>;
  createIssue?(issue: { title: string; body: string }): Promise<{ number: number; url: string }>;
  /** The app version, when the shell has one. @req FR:reactor/app/host.version */
  version?: string;
  /** Opens the About panel, when the shell has one. */
  about?(): void;
  /** Without an argument, reads the repo rules; with one, saves those `queue.*` keys and answers the new rules. @req FR:reactor/board-page/settings.input */
  policy?(next?: Record<string, string>): Promise<PolicyView>;
  /** Without an argument, reads where the sign-in comes from; with a source, reads from it and answers the new view. @req FR:reactor/board-page/settings.account */
  account?(pick?: AccountView['picked']): Promise<AccountView>;
  /** Which of the repos are Catalyst repos and the version each runs. @req FR:reactor/app/host.catalyst */
  catalyst?(repos: string[]): Promise<CatalystView>;
  /** Reads one repo again: its Catalyst config, install branch, and install PR. @req FR:reactor/app/host.catalyst.refresh */
  refreshCatalyst?(repo: string): Promise<RepoCatalyst>;
  /** The Sweep Manager now. @req FR:reactor/sweep-driver/run.worktree */
  manager?(): Promise<ManagerView>;
  /** Starts the Sweep Manager; the page asks the owner first. @req FR:reactor/sweep-driver/run.worktree */
  startManager?(): Promise<ManagerView>;
  /** The commands and skills the owner has, with their source, and those of each named repo. @req FR:reactor/app/host.commands */
  commands?(repos: string[]): Promise<CommandsView>;
  /** Installs Catalyst in a repo by a pull request, with no AI; the page asks the owner first. @req FR:reactor/app/host.install */
  installCatalyst?(input: { repo: string; platform: string[]; setup?: 'auto' | 'manual'; labels?: boolean; branch?: BranchMode; pm?: Pm }): Promise<CatalystPr>;
  /** The package manager an install of the repo should use. @req FR:reactor/app/host.install.pm */
  catalystPm?(repo: string): Promise<PmView>;
  /** Which of the repos do not have the Autopilot label, and the label Enable Autopilot creates. @req FR:reactor/app/host.autopilot */
  autopilot?(repos: string[]): Promise<AutopilotView>;
  /** Creates the Autopilot label in a repo, with no AI; the page asks the owner first. @req FR:reactor/app/host.autopilot.enable */
  enableAutopilot?(repo: string): Promise<{ repo: string; label: AutopilotView['label']; created: boolean }>;
  /** Whether an install or upgrade can run here, and why not. @req FR:reactor/app/host.install.can */
  canInstallCatalyst?(): Promise<{ ok: boolean; reason?: string }>;
  /** Upgrades Catalyst in a repo to a version by a pull request, with no AI; the page asks the owner first. @req FR:reactor/app/host.upgrade */
  upgradeCatalyst?(input: { repo: string; version: string; autopilot?: boolean; mode?: UpgradeMode }): Promise<CatalystPr>;
  /** Whether the upgrade branch of a repo targets the latest release, and its PR. @req FR:reactor/app/host.upgrade.check */
  upgradeCheck?(repo: string): Promise<UpgradeCheck>;
  /** Adds the Autopilot label to the upgrade PR of a repo. @req FR:reactor/app/host.upgrade.autopilot */
  enableUpgradeAutopilot?(input: { repo: string; number: number }): Promise<void>;
  /** The step of the upgrade of a repo, or of adding Autopilot to its PR: for a spinner. @req FR:reactor/app/host.upgrade.progress */
  catalystProgress?(repo: string): Promise<{ repo: string; step: 'idle' | 'upgrading' | 'autopilot' | 'done' | 'failed'; number?: number; note?: string; at?: string }>;
  /** Opens the working folder of the manager in the file manager, and makes it first when it is missing. */
  revealManager?(): Promise<void>;
  /** Asks the shell for a folder with a native picker; null when the owner cancels. The shell has none in a browser. */
  pickFolder?(): Promise<string | null>;
  /** Up to 20 `owner/repo` names on GitHub that match the text. */
  searchRepos?(q: string): Promise<string[]>;
  /** The sweep driver: its switch, run state, and capacity. @req FR:reactor/sweep-driver/switch.@http.get */
  driver?(): Promise<DriverView>;
  /** Pauses or resumes new runs; the runs that go on. @req FR:reactor/sweep-driver/switch.@http.pause */
  pauseDriver?(paused: boolean): Promise<DriverView>;
  /** Ends the wait to quit with `false`. @req FR:reactor/sweep-driver/quit.toast */
  drainDriver?(on: boolean): Promise<void>;
  /** Answers the quit toast: quit now, keep the app open, or wait one more minute. */
  /** The in-app chat with the agent of a PR. @req FR:reactor/board-page/act.chat */
  chat?: import('./chat').ChatHost;
  quitDriver?(action: 'now' | 'cancel' | 'snooze'): Promise<void>;
  /** Dismisses the ack line of a PR. @req FR:reactor/board-page/row.ack.dismiss */
  dismissAck?(repo: string, number: number): Promise<void>;
  /** Pauses Auto-sweep, then asks every running session to save and stop. An older host leaves it out; the page then pauses and stops each run with save. @req FR:reactor/sweep-driver/gauge.popover.state */
  stopAndSave?(): Promise<DriverView>;
  /** Pauses and lets running work finish; an older host leaves it out and the page only pauses. @req FR:reactor/sweep-driver/stop.finish */
  stopFinish?(): Promise<DriverView>;
  /** Ends every session now, with no save. @req FR:reactor/sweep-driver/monitor.force */
  forceStop?(): Promise<DriverView>;
  /** Reads every repo and looks for work now; fails while Auto-sweep is off or paused. @req FR:reactor/sweep-driver/sweep.now */
  sweepNow?(view?: string[]): Promise<DriverView>;
  /** Clears the parked and handled marks and reads every PR once; requests and runs stay. @req FR:reactor/sweep-driver/status.menu */
  rebuildQueue?(): Promise<DriverView>;
  /** Each repo's last and next check of GitHub and the rate-limit budget. @req FR:reactor/github-connection/poll.view */
  polling?(): Promise<PollView>;
  /** What uses the machine now, read on request. @req FR:reactor/sweep-driver/governor.top.@http */
  driverUsage?(top?: number): Promise<Usage>;
  /** The active and recent runs. @req FR:reactor/sweep-driver/registry.@http.list */
  runs?(): Promise<Run[]>;
  /** The check before the switch turns on. @req FR:reactor/sweep-driver/preflight.check.@http */
  preflight?(): Promise<Preflight>;
  /** Runs the AI test through the runner of real runs, and answers its result. @req FR:reactor/sweep-driver/verify.@http */
  verifyAi?(): Promise<Verification>;
  /** Settings > Storage: removes the worktrees nobody needs, one bounded pass. @req FR:reactor/sweep-driver/run.worktree.clean */
  cleanWorktrees?(): Promise<{ worktrees: number; kept: number }>;
  /** Removes the failed runs; answers how many. @req FR:reactor/sweep-driver/monitor.clear.@http */
  clearFailedRuns?(): Promise<number>;
  /** Stops one run; with `save`, it saves the work of the session first, when the session reports `canSaveStop`. @req FR:reactor/sweep-driver/registry.@http.stop @req FR:reactor/sweep-driver/monitor.procs.stop */
  stopRun?(id: string, opts?: { save?: boolean }): Promise<void>;
  /** Stops a server that Reactor started; a refusal answers `ok: false` with the reason. @req FR:reactor/sweep-driver/servers.stop */
  stopServer?(pid: number): Promise<{ ok: boolean; reason?: string }>;
  /** Calls `fn` when a run or the capacity changed. Returns the unsubscribe. @req FR:reactor/sweep-driver/registry.@http.events */
  onRuns?(fn: () => void): () => void;
  /** Whether cloud runs can set a model and effort; `cloud: false` turns those controls off for cloud runs. @req FR:reactor/sweep-driver/settings.card.model.cloud */
  aiSettings?(): Promise<{ cloud: boolean }>;
  /** The cloud check of each repo, and the runs that wait for a result. @req FR:reactor/sweep-driver/cloud.validate.keep */
  cloud?(): Promise<CloudView>;
  /** Starts a cloud check of a repo, only on request; answers the state at once. @req FR:reactor/sweep-driver/cloud.validate */
  validateCloud?(repo: string): Promise<RepoCloudCheck>;
  /** Reads the PR once for a cloud run that waits for a result. @req FR:reactor/sweep-driver/cloud.track.repoll */
  recheckCloudRun?(id: string): Promise<{ found: boolean; message?: string }>;
  /** Starts the cloud setup of a repo: copy, trust, check. @req FR:reactor/sweep-driver/cloud.setup.@http */
  setupCloud?(repo: string): Promise<CloudSetupState>;
  /** Calls `fn` with the terminal output and each step of the setup of a repo. Returns the unsubscribe. */
  onCloudSetup?(repo: string, fn: (e: CloudSetupEvent) => void): () => void;
  /** Sends keys to the terminal of the setup. */
  cloudSetupInput?(repo: string, data: string): Promise<void>;
  /** Sets the size of the terminal of the setup. */
  cloudSetupResize?(repo: string, cols: number, rows: number): Promise<void>;
  /** Stops the setup of a repo. */
  stopCloudSetup?(repo: string): Promise<void>;
  /** The setup items and their states. @req FR:reactor/setup/first.@http */
  setup?(): Promise<SetupView>;
  setupRecheck?(): Promise<SetupView>;
  /** Relaunches Reactor so it reads the new PATH. */
  setupRestart?(): Promise<void>;
  setupSkip?(id: SetupId, on: boolean): Promise<SetupView>;
  /** Starts one install, only on a click. */
  setupInstall?(id: SetupId, via?: 'npm'): Promise<SetupView>;
  /** Starts one sign-in in the terminal, only on a click. */
  setupSignin?(id: SetupId): Promise<SetupView>;
  setupStop?(id: SetupId): Promise<void>;
  setupStep?(id: SetupId): Promise<void>;
  /** The repos Reactor can no longer see, and the repos that moved. @req FR:reactor/github-connection/read.gone.readd */
  reposGone?(): Promise<GoneView>;
  /** Removes a repo that went away from the repos Reactor reads, and answers the list again. @req FR:reactor/github-connection/read.gone.readd */
  repoRemove?(repo: string): Promise<GoneView>;
  /** Asks about a repo that went away again; GitHub showing it clears the entry. Answers the list again. @req FR:reactor/github-connection/read.gone.readd */
  repoReadd?(repo: string): Promise<GoneView>;
  /** Saves owner and repo names to the repos Reactor reads; a bad name is refused with a plain message. @req FR:reactor/setup/repos.save */
  setupRepos?(names: string[]): Promise<SetupView>;
  /** Keeps the choice of one optional repo step. @req FR:reactor/setup/wizard.defaults */
  setupOption?(id: SetupOptionId, choice: 'chosen' | 'skipped'): Promise<SetupView>;
  /** Calls `fn` with the terminal output of a row. Returns the unsubscribe. */
  onSetupOut?(id: SetupId, fn: (data: string) => void): () => void;
  setupInput?(id: SetupId, data: string): Promise<void>;
  setupResize?(id: SetupId, cols: number, rows: number): Promise<void>;
  /** Posts to a route the host named, such as the action of a notice or a choice of a setup prompt, and answers its JSON. @req FR:reactor/board-page/notify.action */
  post?(path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** The details of a host notice by its id, or undefined when it is gone. @req FR:reactor/board-page/notify.details */
  noticeDetail?(id: string): Promise<import('./driver').NoticeDetail | undefined>;
  /** The agent sessions of the owner, found through the session tools. @req FR:reactor/releases/agents.list */
  agents?(): Promise<import('./agents').AgentList>;
  /** Changes the role or the scopes of one agent and answers it. @req FR:reactor/releases/agents.role.store */
  agentSet?(id: string, change: { role?: AgentRole; scopes?: AgentScope[] }): Promise<AgentInfo>;
  /** The follow-ups: separate work a session found or the owner named. @req FR:reactor/followups/list */
  /** The one line of a draft PR: what it does and its facts. @req FR:reactor/focus/layout.question.plain.autopilot.draft */
  tldr?(key: string): Promise<string | undefined>;
  followups?(): Promise<import('@xerilium/catalyst-queue/followups').Followup[]>;
  /** The suggestions from GitHub facts that the owner did not dismiss. @req FR:reactor/followups/facts.show */
  suggestions?(): Promise<import('@xerilium/catalyst-queue/suggestions').Suggestion[]>;
  /** @req FR:reactor/followups/facts.dismiss */
  dismissSuggestion?(id: string): Promise<void>;
  /** Starts, dismisses, or edits one follow-up; rejects with the host's plain message. @req FR:reactor/followups/list.start */
  followupAct?(id: string, act: 'start' | 'dismiss' | 'edit', body?: { brief?: string }): Promise<void>;
  /** The repos the Comment box offers for a PR, and the Catalyst repo. @req FR:reactor/followups/own.option.repos */
  followupOptions?(key: string): Promise<{ repos: string[]; catalyst?: string }>;
  /** Posts the comment and starts a fresh follow-up session, with no approval. A match answers `match` and starts nothing. @req FR:reactor/followups/own.start */
  startFollowup?(input: { key: string; repo: string; kind: string; text: string; anyway?: boolean }): Promise<{ ok: true } | { ok: false; message: string; match?: import('@xerilium/catalyst-queue/followups').Followup }>;
}

/** The last cloud check of a repo. Mirrors the host. @req FR:reactor/sweep-driver/cloud.validate.keep */
export interface RepoCloudCheck { state: 'checking' | 'pass' | 'fail'; at: string; reason?: string; url?: string }
/** The cloud state of the host: the check of each repo, by lowercase name, and the ids of the runs that wait for a result. */
export interface CloudView { repos: Record<string, RepoCloudCheck>; waiting: string[] }
/** The state of the cloud setup of a repo. Mirrors the host. @req FR:reactor/sweep-driver/cloud.setup */
/** Why a setup step failed, when the host can tell. @req FR:reactor/sweep-driver/cloud.setup.failure */
export type CloudSetupCause = 'no-network' | 'no-access' | 'folder-exists' | 'disk' | 'declined' | 'no-answer' | 'no-claude' | 'timeout' | 'signed-out' | 'no-pr' | 'usage';
export interface CloudSetupState { repo: string; step: 'copy' | 'trust' | 'check' | 'done' | 'fail'; terminal?: 'panel' | 'app' | 'none'; dir?: string; reason?: string; /** The typed cause of a failure; an older host leaves it out. */ cause?: CloudSetupCause; check?: RepoCloudCheck }
export type CloudSetupEvent = { type: 'out'; data: string } | { type: 'state'; state: CloudSetupState };

/** One item of the setup check. Mirrors the host. @req FR:reactor/setup/$item */
export type SetupId = 'git' | 'node' | 'gh' | 'claude' | 'github-auth' | 'claude-auth' | 'catalyst';
export interface SetupItem {
  id: SetupId; state: 'ready' | 'missing' | 'needs-signin' | 'checking' | 'skipped' | 'blocked'; actual: 'ready' | 'missing' | 'needs-signin' | 'checking' | 'blocked';
  version?: string; needs: SetupId[]; purpose: 'board' | 'ai' | 'catalyst';
  install?: { command: string; source: string; channel: string; page?: string; channelMissing?: 'brew' | 'winget' };
  reason: string; /** Installed, but not on the PATH Reactor read: it needs a restart to see it. @req FR:reactor/setup/install.verify.path */ restart?: boolean; hold?: SetupId | 'offline'; repos?: string[]; skipped: boolean; via?: string; expired?: boolean;
  session?: { kind: 'install' | 'signin'; terminal: 'panel' | 'app' | 'none'; command: string; failed?: string };
}
export type SetupOptionId = 'collections' | 'catalyst' | 'autopilot' | 'commands' | 'cloud';
/** The quiet list of repos that went away or moved. */
export interface GoneView { gone: { repo: string; at: string; cause: string }[]; moved: { from: string; to: string; at: string }[] }
export interface SetupView { platform: string; offline: boolean; /** How many repos the GitHub sign-in can read, and why the read failed; absent before GitHub is signed in. @req FR:reactor/setup/repos.count */ repos?: { found: number; error?: string }; items: SetupItem[]; ready: number; done: boolean; step?: SetupId; lastPass?: string; options?: Partial<Record<SetupOptionId, 'chosen' | 'skipped'>> }

/** A failed request of the host: the message of its body and the HTTP status, so a page can tell a closed question (409) from a failure by the status. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'ApiError'; }
}
