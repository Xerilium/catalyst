/**
 * The context of a chat of Tori: the line that names the PR she helps with, and the prompts that send in one click.
 * @req FR:reactor/chat/tori.context
 * @req FR:reactor/chat/tori.context.remove
 * @req FR:reactor/chat/tori.context.prompts
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { BranchFork16Regular, Button, Dismiss16Regular } from './genesis';
import { prName } from './board';
import type { DriverView } from './capacity';
import { StatusIcon } from './statusIcon';
import { S, t } from './strings';

/** What the chat knows about the PR of the context. */
export interface ToriPr { title?: string; tone?: 'critical' | 'warning'; prompts: string[] }

const RECENT_MS = 60 * 60_000;

/** The prompts that fit the state of the PR; the first state that matches wins. @req FR:reactor/chat/tori.context.prompts */
export function toriPr(row: QueueRow | undefined, view: DriverView | null | undefined, { repo, number }: { repo: string; number: number }, now: number): ToriPr {
  const pr = prName(repo, number);
  const key = `${repo}#${number}`.toLowerCase();
  const same = (k: string) => k.toLowerCase() === key;
  const d = row?.detail;
  const items = view?.queue?.items.filter((i) => same(i.key)) ?? [];
  const runs = (view?.queue?.finished ?? []).filter((f) => same(f.key)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const decides = row?.group === 'decision' || !!d?.decisionKind || !!d?.question;
  const running = items.some((i) => i.state === 'running') || !!view?.queue?.sweepActive.some((s) => same(s.key)) || d?.queued?.sub === 'running'
    || !!view?.sessions?.some((s) => s.status === 'active' && s.repo !== undefined && same(`${s.repo}#${s.number}`));
  const ci = d?.ci === 'failing' || !!d?.blockers?.checks?.some((c) => c.state === 'fail');
  const conflict = !!d?.blockers?.conflict;
  const stuck = !!view?.parked?.some((p) => same(p.key)) || !!d?.stalled || !!d?.held || items.some((i) => i.held) || runs[0]?.outcome === 'failed';
  const fix = t('chatCxFix', { pr });
  const [tone, prompts]: [ToriPr['tone'], string[]] = decides ? ['warning', [S.chatCxNeed, S.chatCxThreads]]
    : running ? [undefined, [S.chatCxDoing]]
    : ci || conflict ? ['critical', [ci ? S.chatCxCi : S.chatCxConflicts, fix]]
    : stuck ? ['warning', [t('chatCxWhy', { pr }), fix]]
    : row?.group === 'review' || row?.action === 'review' ? [undefined, [S.chatCxLook, S.chatCxRisks]]
    : d?.waitingReview || d?.assignee || d?.gate || d?.waitsOn?.length ? [undefined, [S.chatCxWaits]]
    : [undefined, [t('chatCxSum', { pr })]];
  const recent = runs.some((f) => now - Date.parse(f.at) < RECENT_MS);
  return { ...(row ? { title: row.title } : {}), ...(tone ? { tone } : {}), prompts: recent ? [...prompts, t('chatCxDid', { pr })] : prompts };
}

/** The context sits above the prompts and does not look like one. @req FR:reactor/chat/tori.context */
export function ToriContextBar({ context, about, onRemove, onPrompt }: { context: { repo: string; number: number }; about?: ToriPr; onRemove: () => void; onPrompt: (text: string) => void }) {
  const pr = prName(context.repo, context.number);
  const value = about?.title ? `${pr} · ${about.title}` : pr;
  return (
    <div className="rx-toricx">
      <div className="rx-cx" data-testid="tori-context">
        {about?.tone ? <StatusIcon tone={about.tone} /> : <span className="rx-si" aria-hidden><BranchFork16Regular /></span>}
        <span className="rx-cxlabel">{S.chatCxLabel}</span>
        <span className="rx-cxvalue" title={value}>{value}</span>
        <Button size="small" appearance="subtle" className="rx-tbb" icon={<Dismiss16Regular />} aria-label={S.chatToriStop} title={S.chatToriStop} onClick={onRemove} />
      </div>
      <ul className="rx-chips" data-testid="tori-prompts" aria-label={S.chatToriPrompts}>
        {(about?.prompts ?? [t('chatCxSum', { pr })]).map((p) => <li key={p}><button type="button" className="rx-chip" onClick={() => onPrompt(p)}>{p}</button></li>)}
      </ul>
    </div>
  );
}
