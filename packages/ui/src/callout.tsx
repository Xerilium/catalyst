/**
 * The one callout: a colored block with a tone, for a state the owner should see (the Sweep banner, the stop card, a note in a flyout).
 * The tone is one of four words, and each has one color for every use. Build no other colored banner by hand.
 * @req FR:reactor/board-page/look.callout.shared
 */
import type { HTMLAttributes, ReactNode } from 'react';
import { Button } from './genesis';
import './callout.css';

export type Tone = 'info' | 'warn' | 'critical' | 'success';

/** The tone of a cause or a note, in the words of the tone vocabulary. */
export const calloutTone = (t: 'warn' | 'error' | 'critical' | 'info' | 'success'): Tone => (t === 'error' ? 'critical' : t);

/** The tone of a notice of the tray: only an error is critical, only a warning is warn. */
export const noticeTone = (k: 'done' | 'info' | 'warning' | 'error'): Tone => (k === 'error' ? 'critical' : k === 'warning' ? 'warn' : k === 'done' ? 'success' : 'info');

/** The container: a tone, a role that follows it, and the shared look. Critical is an alert; the rest are status. */
export function Callout({ tone, as: As = 'div', className = '', children, ...rest }: { tone: Tone; as?: 'div' | 'section'; className?: string; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'>) {
  return <As className={`rx-callout rx-capn rx-sb ${className}`.trim()} data-tone={tone} role={As === 'section' ? undefined : tone === 'critical' ? 'alert' : 'status'} {...rest}>{children}</As>;
}

/**
 * The action of a callout: a button in the tone of the callout (the colors live in `callout.css`). `secondary` is the quiet second action.
 * @req FR:reactor/board-page/look.callout.cta
 */
export function CalloutAction({ onClick, secondary, children, className = '', ...rest }: { onClick: () => void; secondary?: boolean; children: ReactNode; className?: string } & Omit<HTMLAttributes<HTMLElement>, 'onClick' | 'className' | 'children'>) {
  return <Button size="small" appearance={secondary ? 'subtle' : 'outline'} {...(secondary ? {} : { 'data-appearance': 'primary' })} className={`${secondary ? 'rx-callout-cta2' : 'rx-callout-cta rx-sbc'} ${className}`.trim()} onClick={onClick} {...rest}>{children}</Button>;
}
