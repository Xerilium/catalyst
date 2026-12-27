/**
 * What the owner's settings say, read as plain values: the switch, the time limits, the retries, the server pattern, and the note of a changed setting.
 * Every function is pure: it reads the values it is given and nothing else.
 */
import { settingName } from '@xerilium/catalyst-queue/settings';
import { DEFAULT_SERVER_PATTERN } from './sampler';
import type { Note } from './types';

/** @req FR:reactor/sweep-driver/switch.config */
export const isOn = (values: Record<string, string>): boolean => /^(true|on|yes|1)$/i.test((values['queue.agent.auto'] ?? '').trim());

/** The wall clock of a run, in ms. @req FR:reactor/sweep-driver/run.timeout.flag */
export function timeoutMs(values: Record<string, string>): number {
  const n = Number(values['queue.agent.timeoutMin']);
  return (Number.isInteger(n) && n >= 1 && n <= 240 ? n : 15) * 60_000;
}

/** The wall clock of a run on this Mac, in ms: `queue.agent.localTimeoutMin`, 5 to 1440, default 60. A safety stop for a hung agent. @req FR:reactor/sweep-driver/run.timeout.local */
export function localTimeoutMs(values: Record<string, string>): number {
  const n = Number(values['queue.agent.localTimeoutMin']);
  return (Number.isInteger(n) && n >= 5 && n <= 1440 ? n : 60) * 60_000;
}

/**
 * The wall clock of a Loop on this Mac, in ms: `queue.loop.timeoutMin`, 5 to 1440, default 120, longer than the standard limit because a loop runs several rounds.
 * @req FR:reactor/actions/loop.timeout
 */
export function loopTimeoutMs(values: Record<string, string>): number {
  const n = Number(values['queue.loop.timeoutMin']);
  return (Number.isInteger(n) && n >= 5 && n <= 1440 ? n : 120) * 60_000;
}

/** The retries after the first try: `queue.agent.maxRetries`, 0 to 5, default 3. @req FR:reactor/sweep-driver/run.retry */
export function maxRetries(values: Record<string, string>): number {
  const v = values['queue.agent.maxRetries']?.trim();
  const n = Number(v);
  return v && Number.isInteger(n) && n >= 0 && n <= 5 ? n : 3;
}

/** The server pattern of the settings, or the default. @req FR:reactor/sweep-driver/governor.tree.server */
export function serverPattern(values: Record<string, string>): RegExp {
  const p = values['queue.agent.serverPattern']?.trim();
  if (!p) return DEFAULT_SERVER_PATTERN;
  try { return new RegExp(p, 'i'); } catch { return DEFAULT_SERVER_PATTERN; }
}

/** One setting a save changed; an empty value is not set. */
export interface ConfigChange { key: string; from: string; to: string }
/**
 * The History note of one changed setting, by the owner.
 * @req FR:reactor/sweep-driver/config.history
 */
export function configNote(c: ConfigChange): Omit<Note, 'at'> {
  const short = (v: string) => (v.length > 60 ? `${v.slice(0, 59)}…` : v);
  const text = !c.to ? `You cleared ${settingName(c.key)}.` : !c.from ? `You set ${settingName(c.key)} to ${short(c.to)}.` : `You changed ${settingName(c.key)} from ${short(c.from)} to ${short(c.to)}.`;
  return { key: c.key, kind: 'config', text, from: c.from, to: c.to, by: 'owner' };
}
