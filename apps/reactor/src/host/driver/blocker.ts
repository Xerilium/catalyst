/**
 * Why a run ended blocked, as the run itself reports it in one fixed line. Free text never decides the type.
 * @req FR:reactor/sweep-driver/run.blocker
 */
import { redact } from './errors';

export type BlockerType = 'needs-local' | 'needs-owner' | 'unknown';
export interface Blocker { type: BlockerType; /** The steps of the owner, in plain words. */ steps: string[]; link?: string }

export const UNKNOWN_BLOCKER: Blocker = { type: 'unknown', steps: [] };
/** The marker of a run on this Mac; a cloud run names its run id in it. */
export const BLOCKER_MARKER = 'REACTOR-BLOCKER-JSON:';
export const blockerLine = (runId: string): string => `reactor-blocker:${runId}`;

const SHAPE = '{"type":"needs-local"|"needs-owner"|"unknown","steps":["one plain step"],"link":"https://..."}';
export const BLOCKER_TYPES_NOTE = 'needs-local: A tool, private network, local file, or sign-in that is on the computer of the owner would fix it. needs-owner: A person must act, such as register an app, sign in, approve, or decide; give each step. unknown: Neither. The link is optional.';
/** What a run is told, so it says why it ended blocked. */
export const BLOCKER_NOTE = `If you cannot finish because something is missing, end your final report with one line: ${BLOCKER_MARKER} ${SHAPE}. ${BLOCKER_TYPES_NOTE} Write no such line when you finish.`;
export const cloudBlockerNote = (runId: string): string => `When you set that line to blocked, also put this line just above it: ${blockerLine(runId)} ${SHAPE}. ${BLOCKER_TYPES_NOTE}`;

const STEPS = 6;
const clean = (s: string) => (redact(s) ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

/** The blocker of the last marker line; a line that is not exactly this shape gives `unknown`, and no line gives nothing. */
export function parseBlocker(text: string | undefined, marker: string): Blocker | undefined {
  const lines = (text ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith(`${marker} `));
  const last = lines.at(-1);
  if (last === undefined) return undefined;
  try {
    const v = JSON.parse(last.slice(marker.length)) as { type?: unknown; steps?: unknown; link?: unknown };
    const type = v.type === 'needs-local' || v.type === 'needs-owner' ? v.type : 'unknown';
    const steps = Array.isArray(v.steps) ? v.steps.filter((s): s is string => typeof s === 'string').map(clean).filter(Boolean).slice(0, STEPS) : [];
    const link = typeof v.link === 'string' && /^https:\/\/[^\s"'<>()]{1,300}$/.test(v.link) ? v.link : undefined;
    // A step of the owner with no step to take says nothing.
    if (type === 'needs-owner' && !steps.length) return UNKNOWN_BLOCKER;
    return { type, steps: type === 'needs-owner' ? steps : [], ...(type === 'needs-owner' && link ? { link } : {}) };
  } catch { return UNKNOWN_BLOCKER; }
}
