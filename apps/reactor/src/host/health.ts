/**
 * Repo health: the Catalyst repos and the other repos that have no Autopilot label. Pure.
 */
import type { CatalystView } from './catalyst';

export interface HealthGroup { /** The repos of this kind. */ repos: number; /** The ones with no Autopilot label. */ missing: number; noAutopilot: string[] }
export interface RepoHealth {
  /** `catalyst init` adds the labels, through the Upgrade or the Install pull request. */
  catalyst: HealthGroup & { fix: 'init' };
  other: HealthGroup;
}

/**
 * The health of the repos, from the Catalyst answer and the repos with no Autopilot label.
 * @req FR:reactor/app/host.health
 * @req FR:reactor/app/host.health.fix
 */
export function repoHealth(view: CatalystView, missing: string[]): RepoHealth {
  const off = new Set(missing.map((r) => r.toLowerCase()));
  const group = (catalyst: boolean): HealthGroup => {
    const names = Object.entries(view.repos).filter(([, r]) => r.catalyst === catalyst).map(([n]) => n);
    const no = names.filter((n) => off.has(n.toLowerCase()));
    return { repos: names.length, missing: no.length, noAutopilot: no };
  };
  return { catalyst: { ...group(true), fix: 'init' }, other: group(false) };
}
