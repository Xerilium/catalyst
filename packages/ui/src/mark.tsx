/**
 * The Reactor logo: bold braces around an atom, filled with a cyan-to-violet gradient. It has no orbit ring.
 * @req FR:reactor/board-page/settings.about.logo
 */
export function ReactorMark({ className }: { className?: string }) {
  const brace = 'M38 6 Q22 6 22 22 V38 Q22 50 9 50 Q22 50 22 62 V78 Q22 94 38 94';
  return (
    <svg className={className} viewBox="0 0 120 100" fill="none" stroke="url(#rx-mg)" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Reactor" data-mark>
      <defs>
        <linearGradient id="rx-mg" x1="9" y1="0" x2="111" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" className="rx-ga" /><stop offset="1" className="rx-gc" /></linearGradient>
      </defs>
      <path d={brace} strokeWidth="8" />
      <path d={brace} strokeWidth="8" transform="translate(120 0) scale(-1 1)" />
      <g strokeWidth="2.8">
        <ellipse cx="60" cy="50" rx="23" ry="9" />
        <ellipse cx="60" cy="50" rx="23" ry="9" transform="rotate(60 60 50)" />
        <ellipse cx="60" cy="50" rx="23" ry="9" transform="rotate(120 60 50)" />
      </g>
      <circle cx="60" cy="50" r="5.5" fill="url(#rx-mg)" stroke="none" />
    </svg>
  );
}
