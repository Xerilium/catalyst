/**
 * The icon of the AI tool that runs sweeps: the tool's own mark when Reactor knows the tool, else a generic bot.
 */
import type { ComponentType } from 'react';
import { Bot24Regular } from './genesis';

/** The AI tools that Reactor knows by name. */
export type AiTool = 'claude' | 'other';

/** The tool of a `via` name, such as `Claude CLI`. @req FR:reactor/sweep-driver/settings.card.platform.icon */
export const aiToolOf = (via: string | undefined): AiTool => (/claude/i.test(via ?? '') ? 'claude' : 'other');

/** The rays of the Claude mark: twelve tapered rays of two lengths around one center, in a 24-unit box. */
const RAYS = Array.from({ length: 12 }, (_, i) => {
  const a = (i * Math.PI) / 6 - Math.PI / 2;
  const r = i % 2 === 0 ? 11 : 8.5;
  const w = 0.22;
  const pt = (ang: number, d: number) => `${(12 + Math.cos(ang) * d).toFixed(2)} ${(12 + Math.sin(ang) * d).toFixed(2)}`;
  return `M${pt(a - w, 1.6)}L${pt(a, r)}L${pt(a + w, 1.6)}Z`;
}).join('');

/** The Claude mark in `currentColor`, so the avatar sets its color: the brand color when connected, grey when not. */
function ClaudeMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="24" height="24" aria-hidden focusable="false">
      <path d={RAYS} fill="currentColor" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="2.4" fill="currentColor" />
    </svg>
  );
}

const ICONS: Record<AiTool, ComponentType<{ className?: string }>> = { claude: ClaudeMark, other: Bot24Regular };

/**
 * The icon of one AI tool.
 * @req FR:reactor/sweep-driver/settings.card.platform.icon
 */
export function AiToolIcon({ tool, className }: { tool: AiTool; className?: string }) {
  const Icon = ICONS[tool];
  return <Icon className={className} />;
}
