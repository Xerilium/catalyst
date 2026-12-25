import { useSyncExternalStore, type CSSProperties } from 'react';
import { subscribeTheme, themeSnapshot } from './theme';
import { S, t } from './strings';
import { withEmoji } from './labelEmoji';
import './label.css';

/** A GitHub label: its name and its own color, without the `#`. */
export interface LabelData { name: string; color?: string }

/** True when the page draws in the dark theme: the owner's pick, or else the system's. */
function useDark(): boolean {
  const mode = useSyncExternalStore(subscribeTheme, themeSnapshot);
  return mode === 'dark' || (mode === 'system' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
}

/**
 * One label, shown as a GitHub pill: the label's own color, emoji kept.
 * @req FR:reactor/board-page/row.labels
 */
export function Label({ label }: { label: LabelData }) {
  const dark = useDark();
  const hex = /^#?([0-9a-f]{6})$/i.exec(label.color ?? '')?.[1];
  const style = hex ? ({ '--rx-lbl': `#${hex}` } as CSSProperties) : undefined;
  return <span className="rx-lbl" data-testid="label" title={label.name} data-colored={hex ? true : undefined} data-dark={hex && dark ? true : undefined} style={style}>{withEmoji(label.name)}</span>;
}

/** A row of labels; more than `max` shows the first ones and a `+n` pill. */
export function Labels({ labels, max }: { labels: readonly LabelData[] | undefined; max?: number }) {
  if (!labels?.length) return null;
  const shown = max ? labels.slice(0, max) : labels;
  const rest = labels.length - shown.length;
  return (
    <span className="rx-lbls" role="list" aria-label={S.labels}>
      {shown.map((l) => <span key={l.name} role="listitem"><Label label={l} /></span>)}
      {rest > 0 && <span className="rx-lbl rx-lblm" title={labels.slice(shown.length).map((l) => l.name).join(', ')}>{t('labelsMore', { n: rest })}</span>}
    </span>
  );
}
