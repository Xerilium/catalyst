import { useEffect, useId, useRef } from 'react';
import { startRibbons } from './ribbons';

/** The one box of every mark, so the glyph sits at the same center in the circle of each avatar and in the About logo. */
export const MARK_BOX = { x: 5.5, y: 6.75, w: 109, h: 86.5 };
const CX = MARK_BOX.x + MARK_BOX.w / 2;
const CY = MARK_BOX.y + MARK_BOX.h / 2;
const ASTERISK = 23;
/** The glyph in the center of the braces, with its stroke weight; the asterisk is a little heavier to weigh as much as the atom. */
export const GLYPHS = { atom: { weight: 3 }, asterisk: { weight: 4.2 } } as const;
export type MarkGlyph = keyof typeof GLYPHS;
/** The bounds of a glyph, in the box of the mark, from its geometry. */
export function glyphBounds(g: MarkGlyph): { x0: number; y0: number; x1: number; y1: number } {
  if (g === 'asterisk') return { x0: CX - ASTERISK * Math.cos(Math.PI / 6), x1: CX + ASTERISK * Math.cos(Math.PI / 6), y0: CY - ASTERISK, y1: CY + ASTERISK };
  const h = Math.sqrt((25 * Math.sin(Math.PI / 3)) ** 2 + (9.5 * Math.cos(Math.PI / 3)) ** 2);
  return { x0: CX - 25, x1: CX + 25, y0: CY - h, y1: CY + h };
}

/**
 * The mark of Reactor: rounded braces with a pointed mid-notch, each cusp marked by one Genesis accent dot, around a glyph in the center. The atom (a nucleus and three ellipses, no orbit ring) is the Reactor logo; the asterisk is Catalyst.
 * One component draws the logo of About and every avatar, so they cannot drift: the same box, braces and stroke, and only the glyph differs, centered in the box.
 * The gradient runs left to right across the whole mark, in user space, from the Genesis accent (cyan) to the Genesis brand (violet), both of the light-mode ramp: the svg sets its own Genesis theme and mode, so the brand ramp does not invert in dark mode. A mono mark reads `currentColor` and sits on the gradient tile of an avatar.
 * @req FR:reactor/board-page/settings.about.logo
 * @req FR:reactor/chat/tori.look
 */
export function MarkFrame({ glyph = 'atom', className, mono, testId }: { glyph?: MarkGlyph; className?: string; /** One color from the text color, for a mark on a tile of its own. */ mono?: boolean; testId?: string }) {
  const brace = 'M42 10 H30 Q20 10 20 20 V37 L9 50 L20 63 V80 Q20 90 30 90 H42';
  // One gradient for each mark, so a hidden copy never breaks the reference of another.
  const gid = `rx-mg-${useId().replace(/:/g, '')}`;
  const fill = mono ? 'currentColor' : `url(#${gid})`;
  return (
    <svg className={className} viewBox={`${MARK_BOX.x} ${MARK_BOX.y} ${MARK_BOX.w} ${MARK_BOX.h}`} preserveAspectRatio={mono ? 'xMidYMid meet' : 'xMinYMid meet'} fill="none" stroke={fill} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Reactor" data-mark {...(testId ? { 'data-testid': testId } : {})} {...(mono ? {} : { 'data-gen-theme': 'genesis', 'data-gen-mode': 'light' })}>
      {!mono && <defs>
        <linearGradient id={gid} x1="5.5" y1="0" x2="114.5" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" style={{ stopColor: 'var(--gen-color-accent-80)' }} /><stop offset="1" style={{ stopColor: 'var(--gen-color-brand-80)' }} /></linearGradient>
      </defs>}
      <path d={brace} strokeWidth="6.5" />
      <path d={brace} strokeWidth="6.5" transform="translate(120 0) scale(-1 1)" />
      <g stroke="none" style={{ fill: mono ? 'currentColor' : 'var(--gen-color-accent)' }}>
        <circle cx="9" cy="50" r="3.2" />
        <circle cx="111" cy="50" r="3.2" />
      </g>
      {glyph === 'atom' ? (
        <g strokeWidth={GLYPHS.atom.weight} data-glyph="atom">
          <ellipse cx="60" cy="50" rx="25" ry="9.5" />
          <ellipse cx="60" cy="50" rx="25" ry="9.5" transform="rotate(60 60 50)" />
          <ellipse cx="60" cy="50" rx="25" ry="9.5" transform="rotate(120 60 50)" />
          <circle cx="60" cy="50" r="5.5" fill={fill} stroke="none" />
        </g>
      ) : (
        <g strokeWidth={GLYPHS.asterisk.weight} data-glyph="asterisk">
          {[90, 30, 150].map((deg) => <line key={deg} x1={CX - ASTERISK * Math.cos((deg * Math.PI) / 180)} y1={CY - ASTERISK * Math.sin((deg * Math.PI) / 180)} x2={CX + ASTERISK * Math.cos((deg * Math.PI) / 180)} y2={CY + ASTERISK * Math.sin((deg * Math.PI) / 180)} />)}
        </g>
      )}
    </svg>
  );
}

/** The Reactor logo, `{⚛}`. @req FR:reactor/board-page/settings.about.logo */
export function ReactorMark(props: { className?: string; mono?: boolean; testId?: string }) {
  return <MarkFrame glyph="atom" {...props} />;
}

/**
 * The flowing ribbons behind the About text: one canvas, which the ribbon module draws and moves.
 * @req FR:reactor/board-page/settings.about.ribbons
 */
export function Ribbons() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => startRibbons(ref.current!), []);
  return <canvas ref={ref} className="rx-rib" aria-hidden data-ribbons />;
}
