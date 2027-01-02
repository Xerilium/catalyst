/**
 * The one resolver of the icon of a repo, for every place that shows it (the flyout, Settings, the rail, the chips, the rows, the pane crumb): the value of Settings first
 * (the repo, then its owner), then the icon the host sent with a row, then the fixed default.
 * @req FR:reactor/board-page/filter.repo.emoji
 */
import { repoIcon } from './emoji';

let pairs: [string, string][] = [];
/** Sets the `owner/repo=icon` and `owner=icon` values of Settings that the page read. */
export function setRepoIcons(next: [string, string][]): void { pairs = next; }
/** The icon of a repo. `rowIcon` is the one the host sent with a row of it, when any. */
export function repoIconOf(repo: string, rowIcon?: string): string {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const owner = repo.split('/')[0] ?? repo;
  return pairs.find(([k]) => same(k, repo))?.[1] ?? pairs.find(([k]) => same(k, owner))?.[1] ?? rowIcon ?? repoIcon(repo);
}
