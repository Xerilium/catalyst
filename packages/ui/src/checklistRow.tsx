/**
 * One row of a checklist: a mark, a name over one line, a state, and one trailing control. The active row opens its body under the line.
 * @req FR:reactor/setup/walk.dialog.states
 */
import type { HTMLAttributes, ReactNode } from 'react';

export function ChecklistRow({ mark, name, line, state, trailing, active, lineFail, children, ...rest }: {
  mark: ReactNode; name: ReactNode; line?: ReactNode; /** The state as text, beside the mark. */ state?: ReactNode; trailing?: ReactNode; active?: boolean; lineFail?: boolean; children?: ReactNode;
} & Omit<HTMLAttributes<HTMLLIElement>, 'children' | 'className'>) {
  return (
    <li className="rx-cr2" data-active={active || undefined} {...rest}>
      <span className="rx-cr2-mark">{mark}</span>
      <div className="rx-cr2-text">
        <div className="rx-cr2-name">{name}</div>
        {line && <p className="rx-cr2-line" data-fail={lineFail || undefined}>{line}</p>}
      </div>
      <div className="rx-cr2-end">{state && <span className="rx-cr2-state">{state}</span>}{trailing}</div>
      {children && <div className="rx-cr2-body">{children}</div>}
    </li>
  );
}
