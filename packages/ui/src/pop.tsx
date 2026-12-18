/**
 * A popover with an Escape and outside-click close.
 */
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

export function Pop({ label, className, onClose, anchor, role = 'group', style, children }: { label: string; className: string; onClose: () => void; anchor: HTMLElement | null; role?: 'group' | 'dialog'; style?: CSSProperties; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: Event) => { const el = e.target as Node; if (!ref.current?.contains(el) && !anchor?.contains(el) && !(el as Element).closest?.('.fui-MenuPopover')) onClose(); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [onClose, anchor]);
  return <div ref={ref} role={role} aria-label={label} className={className} style={style} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor?.focus(); } }}>{children}</div>;
}
