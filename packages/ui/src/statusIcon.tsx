/**
 * The one icon of a status: a warning is the triangle with an exclamation mark in the warning token,
 * a critical status is the circle with an exclamation mark in the critical token, and info and success have their own.
 * Every status icon in the app comes from here, so no triangle is drawn or typed by hand.
 * @req FR:reactor/board-page/look.status.icon
 */
import type { ReactElement } from 'react';
import { CheckmarkCircle16Filled, ErrorCircle16Filled, Info16Filled, Warning16Filled } from './genesis';

export type StatusTone = 'warning' | 'critical' | 'info' | 'success';

const ICONS = { warning: Warning16Filled, critical: ErrorCircle16Filled, info: Info16Filled, success: CheckmarkCircle16Filled } as const;

/** The status tone of a tone name the app uses: warn, error, done, and the like. */
export const statusTone = (tone: string | undefined): StatusTone => (tone === 'error' || tone === 'critical' ? 'critical' : tone === 'info' ? 'info' : tone === 'done' || tone === 'success' || tone === 'ok' ? 'success' : 'warning');

export function StatusIcon({ tone, className }: { tone: StatusTone; className?: string }): ReactElement {
  const Icon = ICONS[tone];
  return <span className={className ? `rx-si ${className}` : 'rx-si'} data-tone={tone} aria-hidden><Icon /></span>;
}
