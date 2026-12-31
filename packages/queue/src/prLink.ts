/**
 * The link another app uses to show one PR in Reactor. Pure, so the shell, the page, and the tests share one rule.
 */
export interface PrLink { owner: string; repo: string; number: number }

const MAX_LENGTH = 256;
/** Read from the raw text: A URL parser would fold `..` and decode `%xx` before the check. */
const LINK = /^reactor:\/\/([a-z0-9][a-z0-9_-]{0,38})\/([a-z0-9_.-]{1,100})\/(?:pull\/)?([1-9][0-9]{0,8})\/?$/i;

/**
 * The PR of a link, or null for any other text.
 * @req FR:reactor/app/link.@url
 * @req FR:reactor/app/link.parse
 */
export function parsePrLink(url: unknown): PrLink | null {
  if (typeof url !== 'string' || url.length > MAX_LENGTH) return null;
  const m = LINK.exec(url);
  if (!m) return null;
  const [, owner, repo, number] = m as unknown as [string, string, string, string];
  return repo === '.' || repo.includes('..') ? null : { owner, repo, number: Number(number) };
}

/** @req FR:reactor/app/link.parse.address */
export const prAddress = (l: PrLink): string => `https://github.com/${l.owner}/${l.repo}/pull/${l.number}`;

/**
 * The Reactor link of a github.com PR address, or null.
 * @req FR:reactor/app/link.copy
 */
export function reactorLinkOf(address: string): string | null {
  const m = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/pull\/(\d+)(?:[/?#]|$)/.exec(address);
  if (!m) return null;
  const link = `reactor://${m[1]}/${m[2]}/${m[3]}`;
  return parsePrLink(link) ? link : null;
}
