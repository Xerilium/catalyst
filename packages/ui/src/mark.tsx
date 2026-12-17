import { useEffect, useRef } from 'react';
import { startRibbons } from './ribbons';

/**
 * The Reactor logo, `{⚛}`: geometric braces with a pointed mid-notch around an atom of a nucleus and three ellipses, with no orbit ring.
 * The brand gradient is fixed in literal stops and the mark never reads `currentColor`, so it is the same in light and dark.
 * @req FR:reactor/board-page/settings.about.logo
 */
export function ReactorMark({ className }: { className?: string }) {
  const brace = 'M42 10 H32 Q22 10 22 20 V38 L10 50 L22 62 V80 Q22 90 32 90 H42';
  return (
    <svg className={className} viewBox="0 0 120 100" fill="none" stroke="url(#rx-mg)" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Reactor" data-mark>
      <defs>
        <linearGradient id="rx-mg" x1="8" y1="0" x2="112" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#7C5CFF" /><stop offset="1" stopColor="#22D3EE" /></linearGradient>
      </defs>
      <path d={brace} strokeWidth="6.5" />
      <path d={brace} strokeWidth="6.5" transform="translate(120 0) scale(-1 1)" />
      <g strokeWidth="3">
        <ellipse cx="60" cy="50" rx="25" ry="9.5" />
        <ellipse cx="60" cy="50" rx="25" ry="9.5" transform="rotate(60 60 50)" />
        <ellipse cx="60" cy="50" rx="25" ry="9.5" transform="rotate(120 60 50)" />
      </g>
      <circle cx="60" cy="50" r="5.5" fill="url(#rx-mg)" stroke="none" />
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
