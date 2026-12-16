/**
 * An icon of a collection or a repo. It is a Fluent icon (`fluent:Name`) or an emoji, so a value saved as an emoji still shows.
 * @req FR:reactor/board-page/settings.repos.icon.set
 */
import { FLUENT_ICONS } from './genesis-icons';
import { ICON_CATEGORIES } from './iconData';

export const FLUENT_PREFIX = 'fluent:';
/** The icon of a collection with none saved. */
export const DEFAULT_COLLECTION_ICON = `${FLUENT_PREFIX}Folder`;

/** The Fluent name of a value, or null for an emoji. */
export const fluentName = (value: string | undefined): string | null => (value?.startsWith(FLUENT_PREFIX) ? value.slice(FLUENT_PREFIX.length) : null);

/** A saved value as a name for screen readers and tips. */
export const iconLabel = (value: string): string => fluentName(value) ?? value;

/** Draws a value at 1em of the font, in the color of the text. An unknown name draws nothing. */
export function RepoIcon({ value, className }: { value: string; className?: string }) {
  const name = fluentName(value);
  if (name === null) return <span className={className} aria-hidden>{value}</span>;
  const Glyph = FLUENT_ICONS[name];
  return Glyph ? <span className={`rx-fi${className ? ` ${className}` : ''}`} aria-hidden><Glyph /></span> : null;
}

/** The icons whose name or words contain every word of the text, in the order of the categories. */
export const findFluent = (q: string): readonly string[] => {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return ICON_CATEGORIES.flatMap((c) => c.icons.filter(([, w]) => words.every((x) => w.includes(x))).map(([n]) => n));
};
