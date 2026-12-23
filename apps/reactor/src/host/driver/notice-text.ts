/**
 * The words of a notice about a PR: `{emoji} {repo} {pr}: {short text}`. The text is at most 12 words and 2 short sentences, and holds no path, command, or id.
 * What the owner may need beyond that goes in the details of the notice and the run log.
 * @req FR:reactor/board-page/notify.pr.prefix
 * @req FR:reactor/board-page/notify.pr.short
 */
export type NoticeEmoji = 'failed' | 'attention' | 'question' | 'done' | 'signin';
export const NOTICE_EMOJI: Record<NoticeEmoji, string> = { failed: '❌', attention: '⚠️', question: '❓', done: '✅', signin: '🔒' };
/** The most words in the text of a notice, after its prefix. */
export const NOTICE_MAX_WORDS = 12;
/** The most sentences in the text of a notice. */
export const NOTICE_MAX_SENTENCES = 2;

/** A path, a command in backticks, a long id, or a URL. */
const PATH = /(?:^|[\s(])(?:~\/|\/|[A-Za-z]:[\\/])\S+|\S+\/\S+\/\S*|`[^`]*`|https?:\/\/\S+|\b[0-9a-f]{12,}\b/;

/** Why the text of a notice breaks the rules, or undefined. */
export function noticeProblem(text: string): string | undefined {
  const body = text.replace(/^\S+ [^:]+: /, '');
  if (PATH.test(body)) return 'holds a path, command, URL, or id';
  const words = body.trim().split(/\s+/).filter(Boolean).length;
  if (words > NOTICE_MAX_WORDS) return `has ${words} words`;
  if ((body.match(/[.?!](\s|$)/g) ?? []).length > NOTICE_MAX_SENTENCES) return 'has more than 2 sentences';
  return undefined;
}

/** The text cut to the rules: no path or command, whole sentences, whole words, at most 12 words. */
export function plainNotice(text: string): string {
  const clean = text.replace(PATH, ' ').replace(/\s+/g, ' ').replace(/\s*\([^)]*\)/g, '').trim();
  const sentences = clean.match(/[^.?!]+[.?!]?/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const out: string[] = [];
  let words = 0;
  for (const s of sentences.slice(0, NOTICE_MAX_SENTENCES)) {
    const w = s.split(' ');
    if (words + w.length > NOTICE_MAX_WORDS) { if (!out.length) { out.push(`${w.slice(0, NOTICE_MAX_WORDS).join(' ').replace(/[.,;:]$/, '')}.`); } break; }
    out.push(/[.?!]$/.test(s) ? s : `${s}.`);
    words += w.length;
  }
  return out.join(' ');
}

/** `{emoji} {who}: {text}`; `who` is one friendly PR name, a list of them, or a count of PRs. */
export function prNotice(kind: NoticeEmoji, who: string | string[], text: string): string {
  const list = Array.isArray(who) ? (who.length > 2 ? `${who.length} PRs` : who.join(', ')) : who;
  return `${NOTICE_EMOJI[kind]} ${list}: ${plainNotice(text)}`;
}
