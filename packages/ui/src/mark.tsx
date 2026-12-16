/**
 * The Reactor mark: braces around an atom with an orbit ring, filled with a cyan-to-violet gradient.
 * @req FR:reactor/board-page/settings.about.mark
 */
export function ReactorMark({ className }: { className?: string }) {
  const brace = 'M14 6 Q8 6 8 12 V19 Q8 24 3.5 24 Q8 24 8 29 V36 Q8 42 14 42';
  return (
    <svg className={className} viewBox="0 0 48 48" width="40" height="40" fill="none" stroke="url(#rx-mg)" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Reactor" data-mark>
      <defs>
        <linearGradient id="rx-mg" x1="3" y1="24" x2="45" y2="24" gradientUnits="userSpaceOnUse"><stop offset="0" className="rx-ga" /><stop offset="1" className="rx-gc" /></linearGradient>
      </defs>
      <path d={brace} strokeWidth="2.5" />
      <path d={brace} strokeWidth="2.5" transform="translate(48 0) scale(-1 1)" />
      <g strokeWidth="1.5">
        <ellipse cx="24" cy="24" rx="9" ry="3.6" />
        <ellipse cx="24" cy="24" rx="9" ry="3.6" transform="rotate(60 24 24)" />
        <ellipse cx="24" cy="24" rx="9" ry="3.6" transform="rotate(120 24 24)" />
      </g>
      <ellipse cx="24" cy="26" rx="19" ry="5.5" transform="rotate(-12 24 26)" strokeWidth="1.2" opacity=".85" />
      <circle cx="24" cy="24" r="3" fill="url(#rx-mg)" stroke="none" />
    </svg>
  );
}
