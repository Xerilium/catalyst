/**
 * A row that opens and closes a region: a chevron that turns, aria-expanded, and aria-controls.
 * @req FR:reactor/setup/wizard.repos
 */
import { useId, useState, type ReactNode } from 'react';
import { Button, ChevronRight16Regular } from './genesis';

export function Disclosure({ label, children, defaultOpen = false, className = '' }: { label: string; children: ReactNode; defaultOpen?: boolean; className?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={`rx-disc ${className}`.trim()}>
      <Button appearance="subtle" size="small" className="rx-disc-b" aria-expanded={open} aria-controls={id} icon={<ChevronRight16Regular className="rx-chev" data-open={open || undefined} />} onClick={() => setOpen(!open)}>{label}</Button>
      <div id={id} className="rx-disc-r" hidden={!open}>{children}</div>
    </div>
  );
}
