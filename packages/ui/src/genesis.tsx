/**
 * The one file that stands in for Genesis. Genesis has no list row yet, so these are
 * plain stand-ins with the same job. When Genesis ships them, this file re-exports them and nothing else changes.
 */
import type { ReactNode } from 'react';

/**
 * A list row: one button selects it; links in `why` sit above the button's stretched target.
 * @req FR:reactor/app/arch.adapter
 * @req FR:reactor/app/arch.adapter.standin
 */
export function ListRow({ selected, onSelect, label, lead, title, why, trail }: {
  selected: boolean; onSelect: () => void; label: string; lead: ReactNode; title: ReactNode; why: ReactNode; trail: ReactNode;
}) {
  return (
    <li className="gen-row" data-selected={selected || undefined}>
      <span className="gen-row-lead">{lead}</span>
      <span className="gen-row-text">
        <button type="button" className="gen-row-open" aria-current={selected || undefined} aria-label={label} onClick={onSelect}>{title}</button>
        <span className="gen-why">{why}</span>
      </span>
      <span className="gen-row-trail">{trail}</span>
    </li>
  );
}
