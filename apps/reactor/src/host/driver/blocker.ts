/**
 * Why a run ended blocked, as the run itself reports it in one fixed line. Free text never decides the type.
 * @req FR:reactor/sweep-driver/run.blocker
 */
import { redact } from './errors';
import { QUESTION_FORMAT, isRerunAsk } from '@xerilium/catalyst-queue/question';

export type BlockerType = 'needs-local' | 'needs-owner' | 'waiting' | 'unknown';
export interface Blocker { type: BlockerType; /** The steps of the owner, in plain words. */ steps: string[]; link?: string }

export const UNKNOWN_BLOCKER: Blocker = { type: 'unknown', steps: [] };
/** The marker of a run on this Mac; a cloud run names its run id in it. */
export const BLOCKER_MARKER = 'REACTOR-BLOCKER-JSON:';
export const blockerLine = (runId: string): string => `reactor-blocker:${runId}`;

const SHAPE = '{"type":"needs-local"|"needs-owner"|"waiting"|"unknown","steps":["one plain step"],"link":"https://..."}';
export const BLOCKER_TYPES_NOTE = 'needs-local: A tool, private network, local file, or sign-in that is on the computer of the owner would fix it. needs-owner: A person must act, such as register an app, sign in, approve, or decide; give each step. "waiting": CI, a reviewer, another PR, or an agent acts next and you have nothing left to do; name in each step what it waits for. That is not a problem of the owner. unknown: Neither. The link is optional.';
/** What a run is told, so it says why it ended blocked. */
export const BLOCKER_NOTE = `If you cannot finish because something is missing, end your final report with one line: ${BLOCKER_MARKER} ${SHAPE}. ${BLOCKER_TYPES_NOTE} Write no such line when you finish. For needs-owner, also ask: ${QUESTION_FORMAT}`;
export const cloudBlockerNote = (runId: string): string => `When you set that line to blocked, also put this line just above it: ${blockerLine(runId)} ${SHAPE}. ${BLOCKER_TYPES_NOTE} ${QUESTION_FORMAT} Put the question under Last report.`;

const STEPS = 6;
const WAIT = /^(wait|waiting|await|awaiting)\b/i;
/** A step that hands the next act to the owner is no plain wait. */
const OWNER_ACT = /\b(you|your|owner|then)\b/i;
/** True when every step only waits for another: the work of the run is done. @req FR:reactor/sweep-driver/run.wait */
export const onlyWaits = (steps: string[]): boolean => steps.length > 0 && steps.every((s) => (WAIT.test(s) && !OWNER_ACT.test(s)) || isRerunAsk(s));
/** What a step waits for, with no verb in front. */
export const waitsFor = (steps: string[]): string => steps.map((s) => isRerunAsk(s) ? 'CI' : s.replace(/^(wait|waiting|await|awaiting)\s+((for|on)\s+)?/i, '').replace(/\.$/, '')).filter(Boolean).join(', ') || 'another to act';
const clean = (s: string) => (redact(s) ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

/** The blocker of the last marker line; a line that is not exactly this shape gives `unknown`, and no line gives nothing. */
export function parseBlocker(text: string | undefined, marker: string): Blocker | undefined {
  const lines = (text ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith(`${marker} `));
  const last = lines.at(-1);
  if (last === undefined) return undefined;
  try {
    const v = JSON.parse(last.slice(marker.length)) as { type?: unknown; steps?: unknown; link?: unknown };
    const type = v.type === 'needs-local' || v.type === 'needs-owner' ? v.type : 'unknown';
    const all = Array.isArray(v.steps) ? v.steps.filter((s): s is string => typeof s === 'string').map(clean).filter(Boolean).slice(0, STEPS) : [];
    // Reactor removes its WIP label itself, so no PR waits for it. @req FR:reactor/sweep-driver/run.wait.wip
    const steps = all.filter((s) => !/\bWIP\b/.test(s));
    if (all.length && !steps.length) return undefined;
    // A wait is no blocker, whatever type the run gave it. @req FR:reactor/sweep-driver/run.wait
    if (v.type === 'waiting' || (type !== 'needs-local' && onlyWaits(steps))) return { type: 'waiting', steps };
    const link = typeof v.link === 'string' && /^https:\/\/[^\s"'<>()]{1,300}$/.test(v.link) ? v.link : undefined;
    // A step of the owner with no step to take says nothing.
    if (type === 'needs-owner' && !steps.length) return UNKNOWN_BLOCKER;
    return { type, steps: type === 'needs-owner' ? steps : [], ...(type === 'needs-owner' && link ? { link } : {}) };
  } catch { return UNKNOWN_BLOCKER; }
}
