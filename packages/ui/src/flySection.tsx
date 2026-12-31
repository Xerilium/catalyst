/**
 * The sections of the sweep flyout are built here: a titled section with a count at its right edge, and a row whose last 48 px hold two fixed slots.
 * Every section and row shares the one right edge, so a count, a test figure, and a chevron end in the same place.
 * @req FR:reactor/sweep-driver/gauge.popover.order
 */
import type { HTMLAttributes, ReactNode } from 'react';

/** A section: its title (or a control that opens it), its figure at the right edge, and its body. */
export function FlySection({ title, figure, head, className, children, ...rest }: {
  title: string; /** The count or figure at the right edge. */ figure?: ReactNode; /** Replaces the plain title, for a section whose title opens something. */ head?: ReactNode; className?: string; children?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, 'title' | 'className' | 'children'>) {
  return (
    <section className={className ? `rx-sesb ${className}` : 'rx-sesb'} aria-label={title} {...rest}>
      <div className="rx-sesh">{head ?? <span>{title}</span>}{figure !== undefined && <span className="rx-m">{figure}</span>}</div>
      {children}
    </section>
  );
}

/** A row: the main text, then a stop control, a note, and a chevron, each only as wide as it needs, so the text gets the rest. */
export function FlyRow({ main, note, stop, chevron }: { main: ReactNode; note?: ReactNode; stop?: ReactNode; chevron?: ReactNode }) {
  return (
    <li className="rx-srv">
      {main}
      <span className="rx-srvs-stop">{stop}</span>
      <span className="rx-m rx-srvn">{note}</span>
      <span className="rx-srvs-chev">{chevron}</span>
    </li>
  );
}
