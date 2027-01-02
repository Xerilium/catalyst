/**
 * The context of a chat of Tori: the line that names the PR she helps with, and the prompts that send in one click.
 * @req FR:reactor/chat/tori.context
 * @req FR:reactor/chat/tori.context.remove
 * @req FR:reactor/chat/tori.context.prompts
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { BranchFork16Regular, Button, Dismiss16Regular, Tooltip } from './genesis';
import { prName } from './board';
import type { DriverView } from './capacity';
import { StatusIcon } from './statusIcon';
import { S, t } from './strings';

/** What the chat knows about the PR of the context. */
export interface ToriPr { title?: string; state?: string; tone?: 'critical' | 'warning'; prompts: string[] }

const RECENT_MS = 60 * 60_000;

/** The prompts that fit the state of the PR; the first state that matches wins. @req FR:reactor/chat/tori.context.prompts */
export function toriPr(row: QueueRow | undefined, view: DriverView | null | undefined, { repo, number }: { repo: string; number: number }, now: number): ToriPr {
  const key = `${repo}#${number}`.toLowerCase();
  const same = (k: string) => k.toLowerCase() === key;
  const d = row?.detail;
  const items = view?.queue?.items.filter((i) => same(i.key)) ?? [];
  const runs = (view?.queue?.finished ?? []).filter((f) => same(f.key)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const decides = row?.group === 'decision' || !!d?.decisionKind || !!d?.question;
  const live = items.find((i) => i.state === 'running');
  const running = !!live || !!view?.queue?.sweepActive.some((s) => same(s.key)) || d?.queued?.sub === 'running'
    || !!view?.sessions?.some((s) => s.status === 'active' && s.repo !== undefined && same(`${s.repo}#${s.number}`));
  const kind = live?.kind ?? d?.queued?.kind;
  const doing = kind === 'review' ? S.chatCxFound : kind === 'loop' ? S.chatCxRound : S.chatCxChanging;
  const ci = d?.ci === 'failing' || !!d?.blockers?.checks?.some((c) => c.state === 'fail');
  const conflict = !!d?.blockers?.conflict;
  const stuck = !!view?.parked?.some((p) => same(p.key)) || !!d?.stalled || !!d?.held || items.some((i) => i.held) || runs[0]?.outcome === 'failed';
  const [state, tone, prompts]: [string | undefined, ToriPr['tone'], string[]] = decides ? [S.chatCxStateDecision, 'warning', [S.chatCxNeed, S.chatCxAnswered]]
    : running ? [S.chatCxStateRunning, undefined, [doing, S.chatCxOnTrack]]
    : ci || conflict ? [ci ? S.chatCxStateCi : S.chatCxStateConflict, 'critical', [ci ? S.chatCxCi : S.chatCxConflicts, S.chatCxFix]]
    // CI that runs moves the PR, so it is not stuck.
    : d?.ci === 'pending' ? [S.chatCxStateChecking, undefined, [S.chatCxChecking, S.chatCxOnTrack]]
    : stuck ? [S.chatCxStateStuck, 'warning', [S.chatCxWhy, S.chatCxFix]]
    : row?.group === 'review' || row?.action === 'review' ? [S.chatCxStateReview, undefined, [S.chatCxLook, S.chatCxRisks]]
    : d?.waitingReview || d?.handedOff || d?.gate || d?.waitsOn?.length ? [S.chatCxStateWaits, undefined, [S.chatCxWaits]]
    : [row?.reason, undefined, [S.chatCxNext, S.chatCxSum]];
  const recent = runs.some((f) => now - Date.parse(f.at) < RECENT_MS);
  return { ...(row ? { title: row.title } : {}), ...(state ? { state } : {}), ...(tone ? { tone } : {}), prompts: recent ? [...prompts, S.chatCxDid] : prompts };
}

/** The context sits above the prompts and does not look like one. @req FR:reactor/chat/tori.context */
export function ToriContextBar({ context, about, onRemove, onPrompt }: { context: { repo: string; number: number }; about?: ToriPr; onRemove: () => void; onPrompt: (text: string) => void }) {
  const name = (
    <span className="rx-cxname" tabIndex={about?.title ? 0 : undefined}>
      <span className="rx-cxlabel">{S.chatCxLabel}</span>
      <span className="rx-cxvalue">{prName(context.repo, context.number)}</span>
    </span>
  );
  return (
    <div className="rx-toricx">
      <div className="rx-cx" data-testid="tori-context">
        {about?.tone ? <StatusIcon tone={about.tone} /> : <span className="rx-si" aria-hidden><BranchFork16Regular /></span>}
        {about?.title
          ? <Tooltip relationship="description" positioning="above-start" withArrow content={<span className="rx-cxcard"><strong>{about.title}</strong>{about.state && <span>{about.state}</span>}</span>}>{name}</Tooltip>
          : name}
        <Button size="small" appearance="subtle" className="rx-tbb" icon={<Dismiss16Regular />} aria-label={S.chatToriStop} title={S.chatToriStop} onClick={onRemove} />
      </div>
      <ul className="rx-chips" data-testid="tori-prompts" aria-label={S.chatToriPrompts}>
        {(about?.prompts ?? [S.chatCxNext, S.chatCxSum]).map((p) => <li key={p}><button type="button" className="rx-chip" onClick={() => onPrompt(p)}>{p}</button></li>)}
      </ul>
    </div>
  );
}
