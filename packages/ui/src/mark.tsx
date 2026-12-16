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

/** One ribbon: its two edges as cubic Bezier curves across the card, from `a` (top edge) and `b` (bottom edge) control heights. */
const band = (a: [number, number, number, number], b: [number, number, number, number]) =>
  `M-60 ${a[0]} C 420 ${a[1]}, 980 ${a[2]}, 1836 ${a[3]} L1836 ${b[3]} C 980 ${b[2]}, 420 ${b[1]}, -60 ${b[0]} Z`;

/** The ribbons: a flowing band is a gradient from clear, to a token color, to clear. The colors are Genesis values. */
const RIBBONS = [
  { id: 'a', color: 'var(--gen-color-accent-60)', d: band([640, 420, 700, 330], [700, 500, 780, 420]) },
  { id: 'b', color: 'var(--gen-color-brand-80)', d: band([560, 640, 360, 120], [650, 700, 470, 230]) },
  { id: 'c', color: 'var(--gen-color-data-viz-10)', d: band([700, 600, 520, 560], [740, 680, 620, 640]) },
  { id: 'd', color: 'var(--gen-color-data-viz-12)', d: band([120, 260, 150, 20], [180, 320, 250, 110]) },
] as const;

/**
 * The flowing ribbons behind the About card: generated SVG, no raster. Light multiplies them, dark screens them.
 * @req FR:reactor/board-page/settings.about.glow
 */
export function Ribbons() {
  return (
    <svg className="rx-rib" viewBox="0 0 1776 732" preserveAspectRatio="none" aria-hidden focusable="false" data-ribbons>
      <defs>
        {RIBBONS.map((r) => (
          <linearGradient key={r.id} id={`rx-rb-${r.id}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" style={{ stopColor: r.color }} stopOpacity="0" />
            <stop offset=".5" style={{ stopColor: r.color }} stopOpacity=".5" />
            <stop offset="1" style={{ stopColor: r.color }} stopOpacity="0" />
          </linearGradient>
        ))}
        <filter id="rx-rb-blur" x="-5%" y="-20%" width="110%" height="140%"><feGaussianBlur stdDeviation="9" /></filter>
      </defs>
      <g filter="url(#rx-rb-blur)">
        {RIBBONS.map((r) => <path key={r.id} d={r.d} fill={`url(#rx-rb-${r.id})`} />)}
      </g>
    </svg>
  );
}
