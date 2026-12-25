/**
 * The two toggle styles of the app. Every toggle uses one of them.
 * Primary: the pressed segment has a brand fill, for a choice the owner must see (theme, run location, pane tab).
 * Secondary: the pressed segment is raised on a quiet track, for a filter.
 * @req FR:reactor/board-page/settings.toggle.shared
 */
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { ToggleButton } from './genesis';

type Item<T extends string> = readonly [value: T, text: string, icon?: ReactNode];

interface ToggleProps<T extends string> {
  /** The accessible name of the group. */
  label?: string;
  /** The id of the element that names the group, instead of `label`. */
  labelledBy?: string;
  items: readonly Item<T>[];
  value: T;
  onPick: (v: T) => void;
  /** `tablist` makes the segments tabs. */
  role?: 'group' | 'tablist';
  className?: string;
  /** Per segment: a badge in it, a tooltip, and a wrapper that anchors a popover to it. */
  extras?: Partial<Record<T, { badge?: ReactNode; title?: string; wrap?: (button: ReactElement) => ReactElement }>>;
}

/**
 * The Primary toggle: one segment is pressed and shows a brand fill and outline, with its icon.
 * @req FR:reactor/board-page/settings.toggle.primary
 * @req FR:reactor/board-page/settings.appearance
 * @req FR:reactor/board-page/settings.appearance.contrast
 */
export function PrimaryToggle<T extends string>({ label, labelledBy, items, value, onPick, role = 'group', className, extras }: ToggleProps<T>) {
  const tabs = role === 'tablist';
  return (
    <div className={`rx-segc${className ? ` ${className}` : ''}`} role={role} aria-label={label} aria-labelledby={labelledBy}>
      {items.map(([m, text, icon]) => {
        const x = extras?.[m];
        const button = (
          <button key={m} type="button" className="rx-segb" role={tabs ? 'tab' : undefined} aria-pressed={tabs ? undefined : value === m} aria-selected={tabs ? value === m : undefined} aria-label={text} title={x?.title ?? text} onClick={() => onPick(m)}>
            {icon && <span className="rx-segi" data-icon={m} aria-hidden>{icon}</span>}<span>{text}</span>{x?.badge}
          </button>
        );
        return x?.wrap ? <Fragment key={m}>{x.wrap(button)}</Fragment> : button;
      })}
    </div>
  );
}

/**
 * The Secondary toggle: the pressed segment is raised on a quiet track.
 * @req FR:reactor/board-page/settings.toggle.secondary
 */
export function SecondaryToggle<T extends string>({ label, labelledBy, items, value, onPick, role = 'group', className }: ToggleProps<T>) {
  const tabs = role === 'tablist';
  return (
    <span role={role} aria-label={label} aria-labelledby={labelledBy} className={`rx-seg${className ? ` ${className}` : ''}`}>
      {items.map(([m, text, icon]) => (
        <ToggleButton key={m} size="small" appearance="subtle" icon={icon as ReactElement | undefined} role={tabs ? 'tab' : undefined} checked={value === m} aria-pressed={tabs ? undefined : value === m} aria-selected={tabs ? value === m : undefined} onClick={() => onPick(m)}>{text}</ToggleButton>
      ))}
    </span>
  );
}
