/**
 * The one place that turns a failure into words for the owner.
 * @req FR:reactor/board-page/look.states.error
 */
import { S } from './strings';

/** What a browser says when it cannot reach the host. */
const LOST = /failed to fetch|networkerror|load failed|fetch failed|network request failed/i;

/** The plain sentence of a failure: the message of the host as it is, a lost connection in one sentence, else `That failed.` */
export function errorText(e: unknown, fallback: string = S.errUnknown): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message : '';
  if (LOST.test(raw)) return S.errNetwork;
  return raw.trim() || fallback;
}
