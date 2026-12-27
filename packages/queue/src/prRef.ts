/**
 * The one way a PR is named in any text the owner reads: "{alias} {n}", for example "ABC 2508". Never "#2508".
 * Every producer in the UI and the host calls it; the consistency test fails on a hand-built "#n" in user text.
 * @req FR:reactor/board-page/ui.pr-ref
 */
export const prRef = (alias: string, n: number | string): string => `${alias} ${n}`;
