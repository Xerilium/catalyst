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
  // Adopt bot PRs of the owner's repos, and which bots. @req FR:reactor/queue/rows.adopted
  'queue.adoptBots', 'queue.bots',
  // The model of the lean passes that write a review brief or resolve a blocker. @req FR:reactor/sweep-driver/brief.model
  'queue.briefModel',
  // The sweep driver.
  'queue.agent.maxWorkers', 'queue.agent.auto', 'queue.agent.autoMin', 'queue.agent.maxSessions', 'queue.agent.maxServers', 'queue.agent.pushRebase', 'queue.autoResolve', 'queue.agent.terse', 'queue.agent.web', 'queue.agent.webSites', 'queue.agent.worktreeDays', 'queue.agent.cpu', 'queue.agent.mem',
  'queue.agent.timeoutMin', 'queue.agent.maxRetries', 'queue.agent.serverPattern', 'queue.agent.allow', 'queue.agent.deny', 'queue.agent.chief', 'queue.agent.input',
  'queue.driver.nearPercent',
  // Tori's switch and caps. @req FR:reactor/tori/run.fix
  'tori.fix', 'tori.maxTurnsPerHour', 'tori.maxTurnsPerDay', 'tori.issues.confirm',
  // Whether the Agents list reaches Claude Desktop sessions through the bridge. @req FR:reactor/releases/agents.list
  'agents.desktopBridge',
  // Whether Reactor starts the safe follow-ups by itself. @req FR:reactor/followups/policy.setting
  'queue.followups.auto',
  // Whether the first Loop of a session shows its cost note. @req FR:reactor/actions/loop.cost.host
  'queue.loop.confirm',
  // The run time limit of a Loop, in minutes. @req FR:reactor/actions/loop.timeout
  'queue.loop.timeoutMin',
  // The model and the effort of a local run: the global default, then one for each action. @req FR:reactor/sweep-driver/settings.card.model
  'queue.agent.model', 'queue.agent.effort', 'queue.agent.model.sweep', 'queue.agent.model.review', 'queue.agent.model.update', 'queue.agent.effort.sweep', 'queue.agent.effort.review', 'queue.agent.effort.update',
  // Accepted so an older save does not fail; Host no longer reads it (`FR:reactor/sweep-driver/breaker.parked`).
  'queue.agent.stopAfter',
  // Where runs go.
  'queue.agent.runIn', 'queue.agent.runIn.prs', 'queue.agent.runIn.repos', 'queue.agent.runIn.collections', 'queue.agent.cloudMax', 'queue.agent.cloudTimeoutMin', 'queue.agent.localTimeoutMin', 'queue.agent.quickSlots', 'queue.agent.quickSlotsAuto', 'queue.agent.cloudDir', 'queue.agent.worktreeGB',
  // How often the board polls GitHub.
  'queue.poll.fast-floor', 'queue.poll.idle', 'queue.poll.max', 'queue.poll.discover', 'queue.poll.runtimeChangePct',
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/**
 * The name of a setting as the Settings page shows it, for a History entry that says what changed; the key itself when it has no name.
 * @req FR:reactor/sweep-driver/config.history
 */
const SETTING_NAMES: Record<string, string> = {
  'queue.agent.auto': 'Auto-sweep', 'queue.agent.autoMin': 'Auto-sweep interval', 'queue.agent.maxSessions': 'Max sessions', 'queue.agent.maxServers': 'Max servers', 'queue.autoResolve': 'Resolve answered threads', 'queue.agent.terse': 'Short AI reports', 'queue.agent.web': 'Let AI read sites', 'queue.agent.webSites': 'Sites AI may read', 'queue.agent.worktreeDays': 'Working folder cleanup age', 'queue.agent.pushRebase': 'Push rebased branches',
  'queue.agent.cpu': 'CPU limit', 'queue.agent.mem': 'Memory limit', 'queue.agent.timeoutMin': 'Run time limit', 'queue.agent.maxRetries': 'Max retries',
  'queue.agent.cloudDir': 'Cloud folder', 'queue.agent.worktreeGB': 'Working folder size limit', 'queue.agent.cloudMax': 'Max cloud sessions', 'queue.agent.cloudTimeoutMin': 'Cloud run time limit', 'queue.agent.localTimeoutMin': 'Local run time limit', 'queue.agent.quickSlots': 'Status updates at once', 'queue.agent.quickSlotsAuto': 'Status updates at once, automatic', 'queue.agent.runIn': 'Where runs go',
  'queue.briefModel': 'Brief model', 'queue.agent.model': 'Model', 'queue.agent.effort': 'Effort', 'queue.driver.nearPercent': 'Near-limit percent', 'queue.names': 'Repo names', 'queue.checkouts': 'Checkouts',
  'queue.poll.runtimeChangePct': 'CI run time change that notifies', 'queue.followups.auto': 'Suggested tasks', 'tori.fix': 'Let Tori fix problems', 'queue.loop.confirm': 'Loop cost note', 'queue.loop.timeoutMin': 'Loop time limit',
};
export const settingName = (key: string): string => SETTING_NAMES[key] ?? key;

/** The effort levels of `claude --effort`. @req FR:reactor/sweep-driver/settings.card.model */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
/** A model alias such as `sonnet`, or a model id such as `claude-sonnet-4-5` or `claude-opus-4-1[1m]`. */
const MODEL = /^(?:[a-z][a-z0-9]{1,23}|claude-[a-z0-9][a-z0-9.\-]{1,60}(?:\[[a-z0-9]+\])?)$/i;
/**
 * The plain message for a model or effort value that Reactor will not pass on, or undefined when the value is fine. An empty value means the Claude Code default.
 * @req FR:reactor/sweep-driver/settings.card.model
 */
export function agentValueProblem(key: string, value: string): string | undefined {
  const v = value.trim();
  if (!v) return undefined;
  if (/^queue\.agent\.model(\.|$)/.test(key)) return MODEL.test(v) ? undefined : `${v} is not a model alias or a model id. Use an alias such as sonnet, or an id such as claude-sonnet-4-5.`;
  if (/^queue\.agent\.effort(\.|$)/.test(key)) return (EFFORTS as readonly string[]).includes(v.toLowerCase()) ? undefined : `${v} is not an effort level. Use ${EFFORTS.join(', ')}.`;
  return undefined;
}
/** The action of a kind of work: an update is any other agent run. */
export const actionOf = (kind: string): 'sweep' | 'review' | 'update' => (kind === 'sweep' ? 'sweep' : kind === 'review' ? 'review' : 'update');
/**
 * The model and the effort of a run: the one for its action, else the global one, else none. A saved value that is not valid is left out, so a bad file never starts a run with a bad flag.
 * @req FR:reactor/sweep-driver/settings.card.model
 */
/** The smallest sufficient model for a brief: the setting, else Haiku. @req FR:reactor/sweep-driver/brief.model */
export function briefModel(values: Record<string, string | undefined>): string {
  const v = (values['queue.briefModel'] ?? '').trim();
  return /^[\w.\-\[\]]{1,60}$/.test(v) ? v : 'haiku';
}

export function agentChoice(values: Record<string, string | undefined>, kind: string): { model?: string; effort?: string } {
  const pick = (base: 'model' | 'effort'): string | undefined => {
    for (const k of [`queue.agent.${base}.${actionOf(kind)}`, `queue.agent.${base}`]) {
      const v = (values[k] ?? '').trim();
      if (v && !agentValueProblem(k, v)) return base === 'effort' ? v.toLowerCase() : v;
    }
    return undefined;
  };
  const model = pick('model');
  const effort = pick('effort');
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** Whether a save accepts the key. */
export const isSettingKey = (k: string): k is SettingKey => (SETTING_KEYS as readonly string[]).includes(k);

/** The minutes between the looks of Auto-sweep when `queue.agent.autoMin` is not set. @req FR:reactor/sweep-driver/auto.tick */
export const AUTO_MIN_DEFAULT = 20;

/** The display names of `queue.names` (`owner/repo=Name;…`), by `owner/repo` in lowercase. */
const namesOf = (names: Record<string, string> | string | undefined): Record<string, string> => {
  if (typeof names !== 'string') return names ?? {};
  return Object.fromEntries(names.split(';').flatMap((e) => { const i = e.indexOf('='); const k = e.slice(0, i).trim().toLowerCase(); const v = e.slice(i + 1).trim(); return i > 0 && k && v ? [[k, v]] : []; }));
};

/**
 * The name the owner reads for a repo, or for a PR key `owner/repo#n`: the friendly name in `queue.names` when one is set, else `owner / repo`.
 * `names` is the map of the list (lowercase keys) or the raw `queue.names` setting.
 * @req FR:reactor/board-page/names.label
 * @req FR:reactor/sweep-driver/block.notice.names
 */
/**
 * The friendly name of a PR: its repo by `repoLabel`, then the number, such as `FinOps hubs 1213`.
 * @req FR:reactor/sweep-driver/block.notice.names.pr
 */
export function prLabel(key: string, names?: Record<string, string> | string): string {
  const hash = key.indexOf('#');
  return hash < 0 ? repoLabel(key, names) : `${repoLabel(key.slice(0, hash), names)} ${key.slice(hash + 1)}`;
}

export function repoLabel(repoOrKey: string, names?: Record<string, string> | string): string {
  const hash = repoOrKey.indexOf('#');
  const repo = hash < 0 ? repoOrKey : repoOrKey.slice(0, hash);
  const name = (namesOf(names)[repo.toLowerCase()] ?? repo).replaceAll(/\s*\/\s*/g, ' / ');
  return hash < 0 ? name : `${name} ${repoOrKey.slice(hash)}`;
}
