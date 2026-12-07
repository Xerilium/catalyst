import type { ReadStep } from '@xerilium/catalyst-queue/schema';
import { resolveString } from './genesis';

/**
 * Every UI word in one locale, and the English catalog the app registers with Genesis i18n.
 * Row words (action, reason) come from the queue and its library strings.
 */
export const EN = {
  title: 'Pull requests',
  listLabel: 'Do now, in order',
  empty: 'Nothing waits on you.',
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
} as const;

type Key = keyof typeof EN;
type Vars = Record<string, string | number>;

const fill = (s: string, v: Vars = {}) => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(v[k] ?? ''));

/**
 * One word or line: the active Genesis catalog first, English when none is loaded.
 * @req FR:reactor/board-page/look.words
 */
export const t = (key: Key, vars?: Vars): string => resolveString(`reactor.${key}`, vars) || fill(EN[key], vars);

/** The plain words as properties, so `S.title` reads like the key. */
type Plain = 'title' | 'listLabel' | 'empty' | 'loading' | 'retry' | 'ownOnly' | 'refresh' | 'details' | 'pendingLive' | 'none' | 'updated' | 'min';
export const S = new Proxy({} as Record<Plain, string>, { get: (_, key: string) => t(key as Plain) });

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
