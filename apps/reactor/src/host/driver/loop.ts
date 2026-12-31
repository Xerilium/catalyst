/**
 * A Loop run: the line that asks the agent to say how it ended, and the check that decides whether a loop chained to Autopilot ended clean.
 * Reactor trusts the board and the report together: the agent says it is done, and GitHub shows nothing open.
 * @req FR:reactor/actions/loop.run
 * @req FR:reactor/actions/loop.autopilot
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { questionText } from '@xerilium/catalyst-queue/question';

export const LOOP_PREFIX = 'REACTOR-LOOP:';
export const LOOP_RESULTS = ['clean', 'dirty', 'escalated'] as const;
export type LoopResult = (typeof LOOP_RESULTS)[number];

/**
 * The words that keep a Loop from stalling. No one answers a question during a run, so every question goes to the owner as a REACTOR-QUESTION, and the run ends with its result on one line.
 * @req FR:reactor/actions/loop.noask
 */
export const loopInstruction = (): string =>
  `Nobody answers during this run. Do not use AskUserQuestion, and do not wait for an answer. Where the playbook says to stop and ask, or to ask once at the end about flagged items, end the run with a \`REACTOR-QUESTION:\` line and the question block instead. End your report with one final line \`${LOOP_PREFIX} <${LOOP_RESULTS.join(' | ')}>\`: clean when no finding, thread, or failing check is left, escalated when you ended with a question, dirty otherwise. Write no other text on that line.`;

/** The last result line of a report, or undefined when it has none. */
export function parseLoop(report: string | undefined): LoopResult | undefined {
  const last = (report ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.toUpperCase().startsWith(LOOP_PREFIX)).at(-1);
  const word = last?.slice(LOOP_PREFIX.length).replace(/[`*]/g, '').trim().toLowerCase();
  return (LOOP_RESULTS as readonly string[]).includes(word ?? '') ? (word as LoopResult) : undefined;
}

/** What GitHub still shows open on the PR: unresolved threads, failing checks, a conflict, requested changes. */
export function openItems(row: QueueRow | undefined): string[] {
  const d = row?.detail;
  if (!d) return [];
  const b = d.blockers;
  const out: string[] = [];
  if (b?.threads?.count) out.push(`${b.threads.count} unresolved ${b.threads.count === 1 ? 'thread' : 'threads'}`);
  const failing = (b?.checks ?? []).filter((c) => c.state === 'fail').map((c) => c.name);
  if (failing.length) out.push(`Failing ${failing.length === 1 ? 'check' : 'checks'}: ${failing.join(', ')}`);
  else if (d.ci === 'failing') out.push('A check fails');
  if (b?.conflict) out.push('A merge conflict');
  if (b?.changes?.length) out.push(`Changes requested by ${b.changes.join(', ')}`);
  return out;
}

export type LoopEnd = { clean: true } | { clean: false; why: string; items: string[]; question?: string };

/**
 * Whether a finished run of a Loop ended clean. Anything but a clean report on a PR with nothing open is dirty, and the reason names the first cause.
 * @req FR:reactor/actions/loop.autopilot.clean
 */
export function loopEnd(o: { minutes?: number; status: string; cancelledBy?: string; report?: string; error?: string; row?: QueueRow }): LoopEnd {
  const ask = questionText(o.report);
  if (ask) return { clean: false, why: 'The loop asked you a question.', items: [], question: ask.summary };
  if (o.status === 'cancelled') return { clean: false, why: o.cancelledBy === 'owner' ? 'You stopped the loop.' : 'The loop was stopped before it finished.', items: [] };
  if (o.status === 'timeout') return { clean: false, why: o.minutes ? `Timed out after ${o.minutes} min.` : 'The loop went past its time limit.', items: [] };
  if (o.status !== 'done') return { clean: false, why: `The loop failed${o.error ? `: ${o.error.replace(/\.$/, '')}` : ''}.`, items: [] };
  const said = parseLoop(o.report);
  if (said === 'escalated') return { clean: false, why: 'The loop stopped because it needs your decision.', items: [] };
  const items = openItems(o.row);
  if (said !== 'clean') return { clean: false, why: said === 'dirty' ? 'The loop ended with findings still open.' : 'The loop did not say it was clean.', items };
  if (items.length) return { clean: false, why: 'The loop said it was clean, but the PR still shows open items.', items };
  return { clean: true };
}
