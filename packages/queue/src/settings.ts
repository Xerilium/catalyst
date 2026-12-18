/**
 * The one list of the settings keys that Host and the Settings window save. Pure.
 * @req FR:reactor/queue-feed/edit.keys
 * @req FR:reactor/queue-feed/edit.keys.one
 */

/** The repo rules of the Settings window. */
export const RULE_KEYS = ['queue.owners', 'queue.exclude-repos', 'queue.emoji', 'queue.names', 'queue.collections', 'queue.collection-icons', 'queue.first-repos', 'queue.repo-commands'] as const;

/**
 * Every key a save accepts. A key outside this list is rejected, and a file keeps one it already has.
 * @req FR:reactor/sweep-driver/switch.config
 * @req FR:reactor/sweep-driver/governor.config
 * @req FR:reactor/sweep-driver/merge.allow
 * @req FR:reactor/sweep-driver/auto.tick
 * @req FR:reactor/sweep-driver/cloud.choose
 * @req FR:reactor/sweep-driver/cloud.capacity
 * @req FR:reactor/sweep-driver/cloud.track.timeout
 * @req FR:reactor/sweep-driver/governor.near
 */
export const SETTING_KEYS = [
  ...RULE_KEYS, 'queue.checkouts',
  // The sweep driver.
  'queue.agent.maxWorkers', 'queue.agent.auto', 'queue.agent.autoMin', 'queue.agent.maxSessions', 'queue.agent.maxServers', 'queue.agent.cpu', 'queue.agent.mem',
  'queue.agent.timeoutMin', 'queue.agent.maxRetries', 'queue.agent.serverPattern', 'queue.agent.allow', 'queue.agent.deny', 'queue.agent.chief', 'queue.agent.input',
  'queue.driver.nearPercent',
  // Accepted so an older save does not fail; Host no longer reads it (`FR:reactor/sweep-driver/breaker.parked`).
  'queue.agent.stopAfter',
  // Where runs go.
  'queue.agent.runIn', 'queue.agent.runIn.prs', 'queue.agent.runIn.repos', 'queue.agent.runIn.collections', 'queue.agent.cloudMax', 'queue.agent.cloudTimeoutMin',
  // How often the board polls GitHub.
  'queue.poll.fast-floor', 'queue.poll.idle', 'queue.poll.max', 'queue.poll.discover',
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** Whether a save accepts the key. */
export const isSettingKey = (k: string): k is SettingKey => (SETTING_KEYS as readonly string[]).includes(k);

/** The minutes between the looks of Auto-sweep when `queue.agent.autoMin` is not set. @req FR:reactor/sweep-driver/auto.tick */
export const AUTO_MIN_DEFAULT = 20;
