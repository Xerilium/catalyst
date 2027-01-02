/**
 * An icon of a collection or a repo. It is a Fluent icon (`fluent:Name`) or an emoji, so a value saved as an emoji still shows.
 * @req FR:reactor/board-page/settings.repos.icon.set
 */
import type { RowType } from '@xerilium/catalyst-queue/schema';
import { FLUENT_ICONS } from './genesis-icons';
import { ICON_CATEGORIES } from './iconData';

export const FLUENT_PREFIX = 'fluent:';
/** The icon of a collection with none saved. */
export const DEFAULT_COLLECTION_ICON = `${FLUENT_PREFIX}Folder`;

/** The Fluent name of a value, or null for an emoji. */
export const fluentName = (value: string | undefined): string | null => (value?.startsWith(FLUENT_PREFIX) ? value.slice(FLUENT_PREFIX.length) : null);

/** A saved value as a name for screen readers and tips. */
export const iconLabel = (value: string): string => fluentName(value) ?? value;

/** A leading emoji, with its variation selector, joiners, and skin tone. */
const LEAD = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|\u20E3|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*)\s*/u;

/** The leading emoji of a text and the rest, or no emoji and the whole text. */
export const splitEmoji = (text: string): [string, string] => { const m = LEAD.exec(text); return m ? [m[1]!, text.slice(m[0].length)] : ['', text]; };

/**
 * A text that may start with an emoji. The emoji gets its own box and gap, because a glyph sits tight against a plain space.
 * The space stays in the text, so the accessible name does not change.
 */
export function Emo({ text }: { text: string }) {
  const [e, rest] = splitEmoji(text);
  return e ? <><span className="rx-emo">{e}</span> {rest}</> : <>{text}</>;
}

/** The icon of a value that is no known Fluent name. */
const FALLBACK = 'Circle';

/**
 * The one component that draws an icon of a collection or a repo, in the rail, the flyout, the rows, and Settings: the emoji as the owner chose it, else the Fluent icon of that name, else a plain circle.
 * It draws at 1em of the font, and a Fluent icon takes the color of the text.
 * @req FR:reactor/board-page/look.icon
 */
export function RepoIcon({ value, className }: { value: string; className?: string }) {
  const name = fluentName(value);
  if (name === null) return <span className={`rx-em${className ? ` ${className}` : ''}`} aria-hidden>{value}</span>;
  const Glyph = FLUENT_ICONS[name] ?? FLUENT_ICONS[FALLBACK]!;
  return <span className={`rx-fi${className ? ` ${className}` : ''}`} aria-hidden><Glyph /></span>;
}

/** The Fluent icon of each PR type: flat, one color. @req FR:reactor/board-page/open.rows.type */
export const TYPE_ICON: Record<RowType, string> = {
  feat: 'Sparkle', fix: 'Bug', song: 'MusicNote1', album: 'Library', AI: 'Clipboard', FR: 'Lightbulb', docs: 'Document', chore: 'Toolbox', CI: 'Flow', refactor: 'Layer', spec: 'Notebook', perf: 'Flash', test: 'Beaker', build: 'Box', style: 'PaintBrush', revert: 'Link', other: 'Circle',
};

/** The type of a PR as a flat monochrome icon. @req FR:reactor/board-page/open.rows.type */
export const TypeIcon = ({ type, className }: { type: RowType; className?: string }) => <RepoIcon value={`${FLUENT_PREFIX}${TYPE_ICON[type]}`} className={className} />;

/** The icons whose name or words contain every word of the text, in the order of the categories. */
export const findFluent = (q: string): readonly string[] => {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return ICON_CATEGORIES.flatMap((c) => c.icons.filter(([, w]) => words.every((x) => w.includes(x))).map(([n]) => n));
};
