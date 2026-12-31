/**
 * A row that opens and closes a region: a chevron that turns, aria-expanded, and aria-controls. Every expander of the app uses it, so none shows the native browser triangle.
 * It keeps its own state, or the caller holds it with `open` and `onToggle`.
 * @req FR:reactor/setup/wizard.defaults.later
 * @req FR:reactor/focus/path.details
 */
import { useId, useState, type ReactNode } from 'react';
import { Button, ChevronRight16Regular } from './genesis';

export function Disclosure({ label, children, defaultOpen = false, className = '', open: held, onToggle, testId, aside }: {
  label: string; children: ReactNode; defaultOpen?: boolean; className?: string; /** The caller holds the state. */ open?: boolean; onToggle?: () => void; testId?: string; /** Something beside the label, such as a Copy button. */ aside?: ReactNode;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const open = held ?? own;
  const id = useId();
  const toggle = () => { if (held === undefined) setOwn(!own); onToggle?.(); };
  return (
    <div className={`rx-disc ${className}`.trim()}>
      <div className="rx-disc-h">
        <Button appearance="subtle" size="small" className="rx-disc-b" aria-expanded={open} aria-controls={id} icon={<ChevronRight16Regular className="rx-chev" data-open={open || undefined} />} onClick={toggle} {...(testId ? { 'data-testid': testId } : {})}>{label}</Button>
        {aside}
      </div>
      <div id={id} className="rx-disc-r" hidden={!open}>{children}</div>
    </div>
  );
}
