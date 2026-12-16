/**
 * The Reactor mark: braces around an atom, drawn in the color of the text.
 * @req FR:reactor/board-page/settings.about.mark
 */
export function ReactorMark({ className }: { className?: string }) {
  const brace = 'M14 6 Q8 6 8 12 V19 Q8 24 3.5 24 Q8 24 8 29 V36 Q8 42 14 42';
  return (
    <svg className={className} viewBox="0 0 48 48" width="40" height="40" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Reactor" data-mark>
      <path d={brace} strokeWidth="2.5" />
      <path d={brace} strokeWidth="2.5" transform="translate(48 0) scale(-1 1)" />
      <g strokeWidth="1.75">
        <ellipse cx="24" cy="24" rx="9" ry="3.6" />
        <ellipse cx="24" cy="24" rx="9" ry="3.6" transform="rotate(60 24 24)" />
        <ellipse cx="24" cy="24" rx="9" ry="3.6" transform="rotate(120 24 24)" />
      </g>
      <circle cx="24" cy="24" r="3" fill="currentColor" stroke="none" />
    </svg>
  );
}
