/**
 * Every time limit of the host in one place: how long to wait, how often to look, how long to keep.
 * Each name ends in its unit (_MS, _MIN, _DAYS). Limits the owner changes live in `driver/limiters.ts`.
 * A new number of milliseconds MUST be named here: `tests/limits-scan.test.ts` refuses a bare one in host code.
 * @req NFR:reactor/sweep-driver/perf.limits
 */

// electron/main.ts
/** How often the shell checks whether to keep the computer awake. @req FR:reactor/app/host.awake */
export const AWAKE_CHECK_MS = 10_000;

// electron/host-link.ts
/** The longest the host process may take to answer ready. */
export const READY_MS = 30_000;
/** A second stop within this time is not started again. */
export const RESTART_WINDOW_MS = 60_000;

// electron/host-process.ts
/** The most often the host tells the shell its state. */
export const HOST_PROCESS_STATE_MS = 250;

// electron/quit.ts
/** The longest the app waits for its runs at quit. @req FR:reactor/sweep-driver/run.stop.quit */
export const QUIT_WAIT_MS = 2500;
/** The longest the app waits to stop its own work when no run is active: a read or a timer never holds the quit. @req FR:reactor/sweep-driver/run.stop.quit.fast */
export const QUIT_FAST_MS = 1000;
/** How often a quit when done looks for the end of the runs. */
export const DONE_POLL_MS = 2000;
/** The longest a quit when done waits for runs: the runs go on after the app quits and the next start takes them back, so a longer wait only idles the free slots. @req FR:reactor/sweep-driver/run.stop.quit.cap */
export const DRAIN_CAP_MS = 5 * 60_000;
/** How long the keyboard must be quiet before the countdown starts, and how often the wait looks again. @req FR:reactor/sweep-driver/run.stop.quit.settle */
export const IDLE_MS = 10_000;
export const QUIT_RECHECK_MS = 5_000;
export const SNOOZE_MS = 60_000;

// electron/webread.ts
export const WEB_READ_TIMEOUT_MS = 20_000;

// acks.ts
/** An ack leaves the row an hour after the handled comment, so a finished action never stays. @req FR:reactor/sweep-driver/ack.row */
export const ACK_MS = 60 * 60_000;

// agents-bridge.ts
export const LIST_TTL_MS = 60_000;
export const CALL_TIMEOUT_MS = 90_000;
export const BREAKER_MS = 10 * 60_000;
/** The fewest minutes between two probes of an unavailable bridge, even when the owner asks. */
export const REPROBE_MS = 10 * 60_000;

// agents.ts
export const EVENTS_TTL_MS = 30_000;

// blockwatch.ts
export const BLOCK_MS = 25;
export const KEEP_MS = 5_000;
export const MAX_BLOCK_LOGS_PER_MIN = 30;

// catalyst.ts
export const TTL_MS = 10 * 60_000;

// chat/chat.ts
export const COMMANDS_WAIT_MS = 3000;

// driver/adopt.ts
/** `ps` shows the start to the second, so a start within this many ms is the same process. */
export const SAME_MS = 2000;
/** The most days an output file of a run that is not active stays. */
export const KEEP_DAYS = 3;

// driver/causes.ts
/** The wait before one run tries again while a systemic cause holds. @req FR:reactor/sweep-driver/breaker.recheck */
export const CAUSES_RECHECK_MS = 5 * 60_000;

// driver/cleanup.ts
/** A request or a comment younger than this stays. @req FR:reactor/sweep-driver/clean.keep */
export const GRACE_MS = 120_000;
/** How long the state of one PR read from GitHub is kept. */
export const CLEANUP_STATE_MS = 10 * 60_000;

// driver/dependents.ts
/** The native list of a PR is read again after this long, and at most this many are read in one pass. */
// @req FR:reactor/sweep-driver/depends.read
export const NATIVE_FRESH_MS = 10 * 60_000;

// driver/disk.ts
/** A scan that runs longer than this is killed. */
export const SCAN_TIMEOUT_MS = 20_000;
/** A measured value is kept this long before a scan runs again. */
export const SCAN_FRESH_MS = 10 * 60_000;
/** A child of a folder too big for one scan is measured again after this long, or when it changes. @req FR:reactor/sweep-driver/monitor.storage.scan.children */
export const SCAN_CHILD_FRESH_MS = 24 * 60 * 60_000;

// driver/doctor.ts
/** One doctor session per signature in this time. @req FR:reactor/sweep-driver/doctor.bound */
export const DOCTOR_WINDOW_MS = 60 * 60_000;

// driver/driver-support.ts
/** Auto-sweep work that waited this long goes before the rest, so no PR starves. @req FR:reactor/sweep-driver/run.order.starve */
export const STARVE_MS = 4 * 3_600_000;
/** A status update past this wall clock stops, so a hung one never holds one of the few status places. @req FR:reactor/sweep-driver/run.timeout.status */
export const STATUS_LIMIT_MS = 10 * 60_000;
export const TICK_MS = 10_000;
export const SAMPLE_MS = 5_000;
/** How often the queue snapshot goes to the log. @req FR:reactor/sweep-driver/snapshot.log */
export const SNAPSHOT_MS = 60_000;
/** A snapshot with no change still goes to the log this often. */
export const HEARTBEAT_MS = 5 * 60_000;
/** A repeat of the same action on the same PR within this time updates its note. @req FR:reactor/sweep-driver/context.history.merge */
export const MERGE_MS = 60_000;
/** How long Stop and save waits for the runs to save. */
export const SAVE_WAIT_MS = 120_000;
/** How often the sessions and servers are read. */
export const INVENTORY_MS = 15_000;
/** The wait before a retry. @req FR:reactor/sweep-driver/run.retry.backoff */
export const BACKOFF_MS = 30_000;
export const RESOLVE_WAIT_MS = 60_000;
/** How long a bot has to rebase its own PR before Reactor resolves it. @req FR:reactor/sweep-driver/bot.rebase */
export const BOT_REBASE_WAIT_MS = 10 * 60_000;
/** How often Driver reads a bot PR to see whether the bot rebased it. */
export const BOT_POLL_MS = 60_000;
/** How long a PR rests after the AI gave up on its conflict. @req FR:reactor/sweep-driver/decision.rebase.fail */
export const RESOLVE_REST_MS = 30 * 60_000;

// driver/driver-wip.ts
/** How long a repo with no WIP label is left alone before the add is tried again. */
export const NO_LABEL_MS = 6 * 3_600_000;

// driver/executor-cloud.ts
/** The first wait before the host reads the PR; each next wait doubles up to `POLL_MAX_MS`. @req FR:reactor/sweep-driver/cloud.track */
export const POLL_MS = 30_000;
export const POLL_MAX_MS = 120_000;
/** The most time `claude --cloud` gets to print the link. */
export const START_MS = 120_000;
/** The wait for the result of a cloud check of a repo, in minutes. */
export const CHECK_MIN = 20;

// driver/host.ts
/** How often a host that waits for the lock tries again. */
export const LOCK_RETRY_MS = 30_000;
/** How often the host tidies the output files of runs. */
export const RUNS_TIDY_MS = 3_600_000;
/** How often the host checks again what runs need. @req FR:reactor/sweep-driver/switch.state.check */
export const CHECK_MS = 60_000;
/** How often a cloud run that waits for a result is read again. */
export const CLOUD_READ_MS = 5 * 60_000;
/** How often the host asks the scheduler whether a look is due. */
export const AUTO_CHECK_MS = 60_000;

// driver/lock.ts
/** The start of one process may differ this much between two readings. */
export const START_SLACK_MS = 10_000;

// driver/memory.ts
export const STEP_MS = 60_000;

// driver/migrate.ts
/** The most time between a logged Auto-sweep request and the saved action it wrote: both come from one call. */
export const MATCH_MS = 5_000;

// driver/quota.ts
export const CRITICAL_MS = 15 * 60_000;

// driver/resolve-threads.ts
export const RESOLVE_EVERY_MS = 2 * 60_000;

// driver/resolved.ts
/** How long the host keeps a resolved notice, and how many it keeps. */
export const RESOLVED_MS = 60 * 60_000;

// driver/runner.ts
/** The wait for a process to exit after its result, before Reactor stops it. */
export const RESULT_GRACE_MS = 30_000;

// driver/sampler.ts
export const WIN_TREE_MS = 15_000;
/** The port list costs more than `ps`, so it is read at most every 15 seconds. @req FR:reactor/sweep-driver/governor.census.server */
export const PORTS_MS = 15_000;
/** One `vm_stat` read serves the samples of this long. */
export const VM_MS = 4_000;
/** The tree and the usage of one sample share one process list read. */
export const ROWS_MS = 1_000;

// driver/scheduler.ts
/** A status check holds for a PR in the same state this long. */
export const CHECK_FRESH_MS = 6 * 3_600_000;
/** The least time between two actions the scheduler queues for one PR. @req FR:reactor/sweep-driver/auto.cooldown */
export const COOLDOWN_MS = 60 * 60_000;

// driver/stale-wip.ts
export const STALE_WIP_MS = 24 * 3_600_000;
/** The wait before the same PR is tried again. @req FR:reactor/sweep-driver/stale.wip.once */
export const RETRY_MS = 3_600_000;

// driver/status.ts
/** The least time between two status updates of one PR. @req FR:reactor/sweep-driver/status.cooldown */
export const STATUS_COOLDOWN_MS = 60 * 60_000;

/** How long Reactor tries no merge in a repo with no Catalyst of its own. @req FR:reactor/sweep-driver/merge.bundled.none */
export const NO_MERGE_MS = 24 * 60 * 60_000;

// driver/verify.ts
/** The limit of one test. @req FR:reactor/sweep-driver/verify.same */
export const VERIFY_MS = 90_000;
/** The least time between two tests the host runs by itself after a failed one. @req FR:reactor/sweep-driver/verify.auto */
export const RETEST_MS = 15 * 60_000;

// driver/worktree.ts
/** How long one read of the workspace numbers serves. @req FR:reactor/sweep-driver/view.workspace */
export const STATS_MS = 60_000;

// followups.ts
/** How long a suggested task of a closed or merged PR stays. @req FR:reactor/followups/track.drop */
export const DROP_MS = 30 * 24 * 3_600_000;
export const HOUR_MS = 3_600_000;

// github-meter.ts
export const DAY_MIN = 24 * 60;

// handler.ts
/** The longest wait for the read of an installed PR before the answer. @req FR:reactor/app/host.install.refresh */
export const REFRESH_WAIT_MS = 30_000;

// intents.ts
/** Intents that end well leave the journal at once; a failed one stays this long for the page to show. */
export const KEEP_FAILED_MS = 10 * 60_000;

// queue.ts
/** The least wait before a timed read, so a check that is due now never spins the timer. */
export const WAKE_MIN_MS = 5_000;
/** How late a timer may fire before the host counts it as a wake from sleep. */
export const WAKE_LATE_MS = 120_000;

// read-gate.ts
/**
 * The board read goes first: a new install waits for a read in flight, for a few seconds at most, so a slow disk or a busy CPU never stretches the read.
 * @req FR:reactor/sweep-driver/read.priority
 */
export const READ_WAIT_MS = 5_000;

// rpc.ts
/** The longest a request waits for an answer before it fails. */
export const CALL_MS = 10_000;

// stall.ts
/**
 * Logs each stall of the main loop over 200 ms: a timer that should fire every 50 ms fires late by the length of the stall.
 * @req NFR:reactor/sweep-driver/perf.stall
 */
export const STALL_MS = 200;
/** A gap this long is a sleep of the computer or a jump of the clock, never a stall of the loop. */
export const SLEEP_GAP_MS = 30_000;

// token.ts
export const TOKEN_TTL_MS = 60_000;

// Calls to tools
/** A quick probe of a local tool: gh, the login shell. */
export const TOOL_PROBE_MS = 4000;
/** One long tool call: an install, a status command, a program run. */
export const TOOL_RUN_MS = 10 * 60_000;
/** One check of the first-run setup. */
export const SETUP_PROBE_MS = 6000;
/** A long tool call: feedback, resuming a session in the desktop app. */
export const TOOL_LONG_MS = 30_000;
/** A short tool call: the process sampler, opening a link. */
export const TOOL_SHORT_MS = 10_000;
/** One git call that makes or removes a worktree. */
export const WORKTREE_CALL_MS = 5 * 60_000;
/** Reading the start time of one process. */
export const PS_LOOKUP_FAST_MS = 3000;
/** Reading one process or the process table. */
export const PS_LOOKUP_MS = 5000;
/** A medium tool call: a git read, opening an app, the setup shell. */
export const TOOL_MEDIUM_MS = 20_000;
/** The longest one chat reply takes. */
export const TORI_REPLY_MS = 120_000;

// Timers
/** How long an open Tori with no turn and no page waits before it frees its session. @req FR:reactor/chat/tori.sessions */
export const TORI_IDLE_MS = 30 * 60_000;
/** The most often the saved tags of the board reach the disk. */
export const ETAG_SAVE_MS = 2000;
/** How long the request file waits for more changes before it is written. */
export const DISPATCH_WRITE_MS = 25;
/** How often a chat on an agent session looks for its new output. */
export const CHAT_AGENT_POLL_MS = 5000;
/** How long a look that found work held back waits before it looks again. */
export const LOOK_RETRY_MS = 30_000;
/** The longest the network probe waits for GitHub. */
export const NET_PROBE_MS = 5000;
/** How long the window waits after the last move or resize before it keeps its place. */
export const WINDOW_SAVE_MS = 400;
/** How long the board read stays current before the next read. */
export const BOARD_TTL_MS = 60_000;
/** The shortest time between two reads that the refresh button asks for. */
export const BOARD_REFRESH_CAP_MS = 10_000;

// electron/host-link.ts (quit)
/** The longest the shell waits for the host process to stop or close at quit. @req NFR:reactor/sweep-driver/perf.quit */
export const HOST_STOP_MS = 1500;

/** The wait before the first look at repos that moved or went, and the time between looks. @req FR:reactor/github-connection/read.moved */
export const REPO_WATCH_FIRST_MS = 30_000;
export const REPO_WATCH_EVERY_MS = 30 * 60_000;

/** A ready Autopilot PR that did not merge is tried again after this long. @req FR:reactor/sweep-driver/merge.ready.retry */
export const MERGE_RETRY_MS = 30 * 60_000;
/** The wait before the second and last comment sweep after one failed. @req FR:reactor/sweep-driver/merge.read.sweep.once */
export const READ_RETRY_MS = 60 * 60_000;
/** The longest wait after the same refusal on the same head, again and again. @req FR:reactor/sweep-driver/merge.ready.retry.backoff */
export const MERGE_RETRY_MAX_MS = 4 * 60 * 60_000;

/** An automatic sweep waits this long for the rerun of a failed check. @req FR:reactor/sweep-driver/checks.rerun.hold */
export const RERUN_WAIT_MS = 30 * 60_000;
/** A rerun refused because the workflow still runs is asked again after this long. @req FR:reactor/sweep-driver/checks.rerun */
export const RERUN_RETRY_MS = 5 * 60_000;

/** A chat hook waits this long for the owner on a card, A hook that times out blocks nothing. @req FR:reactor/chat/guard.override */
export const CHAT_HOOK_WAIT_MS = 24 * 60 * 60_000;
/** How long the relay waits for a notice that a message is held before it counts as sent. */
export const RELAY_HOLD_WAIT_MS = 10_000;
/** How long the relay has to make the send, its first start included. */
export const RELAY_CALL_WAIT_MS = 60_000;
