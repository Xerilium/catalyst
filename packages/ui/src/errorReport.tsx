/**
 * The one flyout for error details. It always offers Report bug, which opens the feedback form for a Catalyst bug with the error filled in, without personal details.
 * @req FR:reactor/board-page/error.flyout
 * @req FR:reactor/board-page/error.report
 */
import { createContext, useContext, type ReactNode } from 'react';
import { Bug16Regular, Button } from './genesis';
import { Flyout, type FlyoutProps } from './flyout';
import { S } from './strings';

/** What the form starts with. */
export interface ReportPrefill { title: string; actual: string }

/** Opens the feedback form with a prefill; the board page provides it. */
export const ReportContext = createContext<((p: ReportPrefill) => void) | undefined>(undefined);

const ERROR_MAX = 1500;

/**
 * The text of an error with the personal details taken out: home folders, emails, tokens, long keys, and PR and repo names.
 * @req FR:reactor/board-page/error.report.anon
 */
export function anonymize(text: string): string {
  return text
    .replace(/https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+\S*/gi, '[link]')
    .replace(/\b[\w.-]+\/[\w.-]+#\d+/g, '[PR]')
    .replace(/(?:\/Users|\/home)\/[^/\s'"]+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s'"]+/g, '~')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}/g, '[token]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, '[token]')
    .replace(/\b(Bearer|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [token]')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '[token]')
    .slice(0, ERROR_MAX);
}

/**
 * A flyout that shows an error. With `error` set, it shows Report bug at the end; every error details flyout uses it, so none can leave the button out.
 */
export function ErrorFlyout({ error, what, children, ...flyout }: Omit<FlyoutProps, 'actions'> & { /** The error text; with none, the flyout shows no button. */ error?: string; /** What failed, in a few words, for the title of the report. */ what: string; children?: ReactNode }) {
  const report = useContext(ReportContext);
  const button = error !== undefined && (
    <Button size="small" appearance="subtle" icon={<Bug16Regular />} disabled={!report} onClick={() => report?.({ title: what, actual: anonymize(error) })}>{S.errReport}</Button>
  );
  return <Flyout {...flyout} actions={button || undefined}>{children}</Flyout>;
}
