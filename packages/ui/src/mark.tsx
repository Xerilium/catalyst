import { useEffect, useRef } from 'react';
import { startRibbons } from './ribbons';

/**
 * The Reactor logo, `{⚛}`: rounded braces with a pointed mid-notch, each cusp marked by one Genesis accent dot, around an atom of a nucleus and three ellipses, with no orbit ring.
 * The gradient runs left to right across the whole mark, in user space, from the Genesis accent (cyan) to the Genesis brand (violet), both of the light-mode ramp: the svg sets its own Genesis theme and mode, so the brand ramp does not invert in dark mode. The mark never reads `currentColor`.
 * @req FR:reactor/board-page/settings.about.logo
 */
export function ReactorMark({ className, mono, testId }: { className?: string; /** One color from the text color, for a mark on a tile of its own. */ mono?: boolean; testId?: string }) {
  const brace = 'M42 10 H30 Q20 10 20 20 V37 L9 50 L20 63 V80 Q20 90 30 90 H42';
  return (
    <svg className={className} viewBox="5.5 6.75 109 86.5" preserveAspectRatio={mono ? 'xMidYMid meet' : 'xMinYMid meet'} fill="none" stroke={mono ? 'currentColor' : 'url(#rx-mg)'} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Reactor" data-mark {...(testId ? { 'data-testid': testId } : {})} {...(mono ? {} : { 'data-gen-theme': 'genesis', 'data-gen-mode': 'light' })}>
      {!mono && <defs>
        <linearGradient id="rx-mg" x1="5.5" y1="0" x2="114.5" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" style={{ stopColor: 'var(--gen-color-accent-80)' }} /><stop offset="1" style={{ stopColor: 'var(--gen-color-brand-80)' }} /></linearGradient>
      </defs>}
      <path d={brace} strokeWidth="6.5" />
      <path d={brace} strokeWidth="6.5" transform="translate(120 0) scale(-1 1)" />
      <g stroke="none" style={{ fill: mono ? 'currentColor' : 'var(--gen-color-accent)' }}>
        <circle cx="9" cy="50" r="3.2" />
        <circle cx="111" cy="50" r="3.2" />
      </g>
      <g strokeWidth="3">
        <ellipse cx="60" cy="50" rx="25" ry="9.5" />
        <ellipse cx="60" cy="50" rx="25" ry="9.5" transform="rotate(60 60 50)" />
        <ellipse cx="60" cy="50" rx="25" ry="9.5" transform="rotate(120 60 50)" />
      </g>
      <circle cx="60" cy="50" r="5.5" fill={mono ? 'currentColor' : 'url(#rx-mg)'} stroke="none" />
    </svg>
  );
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
