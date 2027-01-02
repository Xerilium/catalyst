/**
 * The words of a notice about a PR: `{repo} {pr}: {short text}`, with no emoji, because the icon of the notice carries the tone.
 * The text is at most 12 words and 2 short sentences, and holds no path, command, or id.
 * What the owner may need beyond that goes in the details of the notice and the run log.
 * @req FR:reactor/board-page/notify.pr.prefix
 * @req FR:reactor/board-page/notify.pr.short
 * @req FR:reactor/board-page/notify.tone
 * @req FR:reactor/board-page/notify.cta
 */
/** The most words in the text of a notice, after its prefix. */
export const NOTICE_MAX_WORDS = 12;
/** The most sentences in the text of a notice. */
export const NOTICE_MAX_SENTENCES = 2;

/** A path, a command in backticks, a long id, or a URL. */
const PATH = /(?:^|[\s(])(?:~\/|\/|[A-Za-z]:[\\/])\S+|\S+\/\S+\/\S*|`[^`]*`|https?:\/\/\S+|\b[0-9a-f]{12,}\b/;

/** An emoji or a pictograph. */
const EMOJI = /\p{Extended_Pictographic}/u;

/** Why the text of a notice breaks the rules, or undefined. */
export function noticeProblem(text: string): string | undefined {
  const body = text.replace(/^[^:.!?]+: /, '');
  if (EMOJI.test(text)) return 'holds an emoji';
  if (PATH.test(body)) return 'holds a path, command, URL, or id';
  const words = body.trim().split(/\s+/).filter(Boolean).length;
  if (words > NOTICE_MAX_WORDS) return `has ${words} words`;
  if ((body.match(/[.?!](\s|$)/g) ?? []).length > NOTICE_MAX_SENTENCES) return 'has more than 2 sentences';
  return undefined;
}

/** The text cut to the rules: no path or command, whole sentences, at most 12 words. A sentence that is too long is cut at a word and ends with `…`, so the cut shows. */
export function plainNotice(text: string): string {
  const clean = text.replace(PATH, ' ').replace(/\s+/g, ' ').replace(/\s*\([^)]*\)/g, '').trim();
  const sentences = clean.match(/[^.?!]+[.?!]?/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const out: string[] = [];
  let words = 0;
  for (const s of sentences.slice(0, NOTICE_MAX_SENTENCES)) {
    const w = s.split(' ');
    if (words + w.length > NOTICE_MAX_WORDS) { if (!out.length) { out.push(`${w.slice(0, NOTICE_MAX_WORDS).join(' ').replace(/[.,;:]$/, '')}…`); } break; }
    out.push(/[.?!]$/.test(s) ? s : `${s}.`);
    words += w.length;
  }
  return out.join(' ');
}

/** `{who}: {text}`; `who` is one friendly PR name, a list of them, or a count of PRs. */
export function prNotice(who: string | string[], text: string): string {
  const list = Array.isArray(who) ? (who.length > 2 ? `${who.length} PRs` : who.join(', ')) : who;
  return `${list}: ${plainNotice(text)}`;
}

/** The text of a notice without its fix, which shows apart; a text that is only the fix stays. @req FR:reactor/sweep-driver/notice.fix.once */
export function noEcho(text: string, fix: string | undefined): string {
  if (!fix) return text;
  return text.split(fix).join(' ').replace(/\s+/g, ' ').trim() || text;
}

/** The part of a notice that the rules read. */
export interface RuledNotice { kind: 'warning' | 'error' | 'info'; text: string; persistent?: boolean; action?: unknown; details?: { choices?: unknown[] } }

/**
 * Why a notice breaks the rules of the tray, or undefined: no emoji; a warning or an error offers an action, because only an owner who must act earns that tone; an info notice offers an action or clears itself.
 * @req FR:reactor/board-page/notify.tone
 * @req FR:reactor/board-page/notify.cta
 */
export function noticeRuleProblem(n: RuledNotice): string | undefined {
  if (EMOJI.test(n.text)) return 'holds an emoji';
  const acts = !!n.action || !!n.details?.choices?.length;
  if (n.kind !== 'info' && !acts) return `is a ${n.kind} and asks for no action`;
  if (n.kind === 'info' && !acts && !n.persistent) return 'is info with no action and no end';
  return undefined;
}
