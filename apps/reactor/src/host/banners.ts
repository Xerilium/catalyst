/**
 * The banners an owner or an agent writes to a file, read on each request.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Banner } from '@xerilium/catalyst-queue/schema';

/** The banners file: `REACTOR_BANNERS_FILE`, else `~/.catalyst/banners.json`. @req FR:reactor/queue-feed/banners.store */
export function bannersFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_BANNERS_FILE || join(homedir(), '.catalyst', 'banners.json');
}

const SEVERITIES: readonly string[] = ['critical', 'warning', 'info'];
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);

/**
 * The banners of the file. A missing file, bad JSON, or a value that is not an array gives none; an entry with no title or known severity is dropped.
 * @req FR:reactor/queue-feed/banners.empty
 * @req FR:reactor/queue-feed/banners.shape
 * @req FR:reactor/queue-feed/$banner
 */
export function readBanners(file: string): Banner[] {
  let x: unknown;
  try { x = JSON.parse(readFileSync(file, 'utf8')); } catch { return []; }
  if (!Array.isArray(x)) return [];
  return x.flatMap((e): Banner[] => {
    if (!e || typeof e !== 'object') return [];
    const o = e as Record<string, unknown>;
    if (typeof o.title !== 'string' || !o.title.trim() || typeof o.sev !== 'string' || !SEVERITIES.includes(o.sev)) return [];
    const detail = strings(o.detail), prs = strings(o.prs);
    return [{ sev: o.sev as Banner['sev'], title: o.title.trim(), ...(detail ? { detail } : {}), ...(prs ? { prs } : {}) }];
  });
}
