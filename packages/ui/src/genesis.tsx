/**
 * The one file of this package that imports Genesis and Fluent UI. A Genesis API change lands here.
 * Genesis ships no list row yet, so the row is composed here from Fluent UI and `--gen-` values.
 * When Genesis ships one, this file re-exports it and nothing else changes.
 * It loads the Genesis values once, so every page of this package reads the `--gen-` names.
 * @req FR:reactor/app/host.genesis
 */
import '@xerilium/genesis-ui/values.css';
import type { ReactNode } from 'react';

export { AppError, Config, ErrorBoundary, getActiveI18n, initI18n, querystring, resolveString } from '@xerilium/genesis-core';
export { ThemeRegion, useTheme } from '@xerilium/genesis-ui';
export { Badge, Button, Link, MessageBar, MessageBarActions, MessageBarBody } from '@fluentui/react-components';
export { ArrowClockwise16Regular } from '@fluentui/react-icons';

/**
 * A list row: one button selects it; links in `why` sit above the button's stretched target.
 */
export function ListRow({ selected, onSelect, label, lead, title, why, trail }: {
  selected: boolean; onSelect: () => void; label: string; lead: ReactNode; title: ReactNode; why: ReactNode; trail: ReactNode;
}) {
  return (
    <li className="rx-row" data-selected={selected || undefined}>
      <span className="rx-row-lead">{lead}</span>
      <span className="rx-row-text">
        <button type="button" className="rx-row-open" aria-current={selected || undefined} aria-label={label} onClick={onSelect}>{title}</button>
        <span className="rx-why">{why}</span>
      </span>
      <span className="rx-row-trail">{trail}</span>
    </li>
  );
}
