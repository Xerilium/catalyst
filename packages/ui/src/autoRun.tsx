/**
 * Turning Auto-sweep on: the check first, then the switch. A failed check keeps the switch off and opens a sheet that lists each check with its fix.
 * Settings turns it on with one button and says the first failed check in one line, with the same check.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowSync16Regular, Button, CheckmarkCircle16Regular, Circle16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dismiss16Regular, DismissCircle16Regular, Play16Regular } from './genesis';
import type { Preflight, PreflightCheck } from './capacity';
import type { QueueHost } from './host';
import { S, type StringKey } from './strings';
import { errorText } from './errorText';

/** The words of each check. An older host may still send the check of the retired sweep manager, which the page leaves out. */
const WORDS: Partial<Record<PreflightCheck['id'], { ok: StringKey; fail: StringKey; hint?: StringKey }>> = {
  claude: { ok: 'pfClaudeOk', fail: 'pfClaudeFail', hint: 'pfClaudeHint' },
  auth: { ok: 'pfAuthOk', fail: 'pfAuthFail', hint: 'pfAuthHint' },
  limits: { ok: 'pfLimitsOk', fail: 'pfLimitsFail', hint: 'pfLimitsHint' },
};

export interface AutoRun {
  /** Why the switch cannot turn on now, or an empty text. @req FR:reactor/sweep-driver/preflight.page */
  blocked: string;
  /** Turns it off at once; turns it on only after the check passes. */
  request(on: boolean): Promise<void>;
  /** Opens the sheet again. */
  view(): void;
  /** Runs the check and opens the sheet with its result, so the owner sees each check and turns Auto-sweep on from it. @req FR:reactor/sweep-driver/ai.menu.off */
  setup(): Promise<void>;
  /** The sheet. Render it once. */
  sheet: ReactNode;
}

/**
 * One check and one sheet for each place that holds the switch, so the card and the popover act the same.
 * @req FR:reactor/sweep-driver/preflight.page
 * @req FR:reactor/sweep-driver/preflight.page.where
 */
export function useAutoRun(host: QueueHost, turn: (on: boolean) => Promise<void>): AutoRun {
  const [result, setResult] = useState<Preflight | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const check = useCallback(async (): Promise<Preflight | null> => {
    if (!host.preflight) return null;
    setBusy(true);
    try { const p = await host.preflight(); setResult(p); return p; } finally { setBusy(false); }
  }, [host]);
  const request = async (on: boolean) => {
    if (!on) { await turn(false); return; }
    let p: Preflight | null = null;
    try { p = await check(); } catch { p = null; }
    if (!p || p.ok) { setResult(null); await turn(true); return; }
    setOpen(true);
  };
  const recheck = async () => { try { await check(); } catch { /* the sheet keeps the last result */ } };
  const enable = async () => { setOpen(false); setResult(null); await turn(true); };
  return {
    blocked: result && !result.ok ? S.pfBlockedShort : '',
    request,
    view: () => setOpen(true),
    setup: async () => { try { if (await check()) setOpen(true); } catch { /* the sheet keeps the last result */ } },
    sheet: open && result ? <PreflightSheet result={result} busy={busy} onRecheck={() => void recheck()} onEnable={() => void enable()} onClose={() => setOpen(false)} /> : null,
  };
}

/**
 * The first required check that failed, with its fix, in one line: what Settings says when Turn on cannot turn Auto-sweep on.
 * @req FR:reactor/sweep-driver/settings.card.on
 * @req FR:reactor/sweep-driver/preflight.page.where
 */
export function firstFix(p: Preflight): string {
  const c = p.checks.find((x) => !x.ok && !x.optional && WORDS[x.id]);
  const w = c && WORDS[c.id];
  // The cloud check names its own fix. @req FR:reactor/sweep-driver/cloud.ready
  const cloud = p.checks.find((x) => x.id === 'cloud' && !x.ok && x.reason);
  if ((!c || !w) && cloud) return cloud.reason;
  if (!c || !w) return S.pfBlockedShort;
  const what = c.id === 'limits' && c.reason ? `${S[w.fail]} ${c.reason}` : S[w.fail];
  const fix = ({ claude: S.sFixClaude, auth: S.sFixAuth, limits: S.sFixLimits } as Partial<Record<PreflightCheck['id'], string>>)[c.id];
  return fix ? `${what} ${fix}` : what;
}

/** One check: a state icon and its words, then a fix hint when it did not pass. */
function Row({ c, w }: { c: PreflightCheck; w: NonNullable<(typeof WORDS)[PreflightCheck['id']]> }) {
  const text = c.ok ? S[w.ok] : c.id === 'limits' && c.reason ? `${S[w.fail]} ${c.reason}` : S[w.fail];
  return (
    <li className="rx-pfr" data-ok={c.ok || undefined} data-optional={(!c.ok && c.optional) || undefined}>
      <span className="rx-pfi" aria-hidden>{c.ok ? <CheckmarkCircle16Regular /> : c.optional ? <Circle16Regular /> : <DismissCircle16Regular />}</span>
      <div className="rx-pfb">
        <div>{text}{!c.ok && c.optional && <span className="rx-pft">{S.pfOptional}</span>}</div>
        {!c.ok && w.hint && <div className="rx-m">{S[w.hint]}</div>}
      </div>
    </li>
  );
}

/**
 * Each check with its fix, in the order given. The page leaves out a check it has no words for, such as the retired sweep manager.
 * @req FR:reactor/sweep-driver/preflight.page.sheet
 * @req FR:reactor/sweep-driver/settings.card.merge
 */
function Checks({ result }: { result: Preflight }) {
  return (
    <ul className="rx-pfl" aria-label={S.pfTitle}>
      {result.checks.map((c) => { const w = WORDS[c.id]; return w ? <Row key={c.id} c={c} w={w} /> : null; })}
    </ul>
  );
}

/**
 * The sheet: each check, Recheck, and Turn on once every required check passes.
 * @req FR:reactor/sweep-driver/preflight.page.sheet
 */
function PreflightSheet({ result, busy, onRecheck, onEnable, onClose }: { result: Preflight; busy: boolean; onRecheck: () => void; onEnable: () => void; onClose: () => void }) {
  // The focus goes to the main action once the dialog is in place. A focus inside the dialog also makes the focus trap show it to assistive technology.
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => { const id = requestAnimationFrame(() => primary.current?.focus()); return () => cancelAnimationFrame(id); }, []);
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="rx-pfsheet" aria-label={result.ok ? S.pfPassed : S.pfTitle}>
        <DialogBody>
          {/* The title and the intro follow the result, so a sheet that passed never says it cannot turn on. */}
          <DialogTitle>{result.ok ? S.pfReady : S.pfTitle}</DialogTitle>
          <DialogContent>
            {!result.ok && <p className="rx-m">{S.pfIntro}</p>}
            <Checks result={result} />
            <div role="status" className="rx-m">{busy ? S.pfChecking : result.ok ? S.pfPassed : ''}</div>
          </DialogContent>
          <DialogActions>
            {result.ok
              ? <Button ref={primary} appearance="primary" onClick={onEnable}>{S.pfTurnOn}</Button>
              : <Button ref={primary} appearance="primary" disabled={busy} onClick={onRecheck}>{S.pfRecheck}</Button>}
            {result.ok && <Button disabled={busy} onClick={onRecheck}>{S.pfRecheck}</Button>}
            <Button onClick={onClose}>{S.pfClose}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/**
 * The inline setup of the gauge popover: each check, then Start Auto-sweep once every required check passes.
 * A host with no check starts at once on Start Auto-sweep. Settings turns Auto-sweep on with one button instead.
 * @req FR:reactor/sweep-driver/gauge.popover.setup
 * @req FR:reactor/sweep-driver/preflight.page.where
 */
export function AutoSetup({ host, onStart, onCancel }: { host: QueueHost; onStart: () => Promise<void>; onCancel: () => void }) {
  const [result, setResult] = useState<Preflight | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const check = useCallback(async () => {
    if (!host.preflight) { setResult({ ok: true, checks: [] }); return; }
    setBusy(true);
    try { setResult(await host.preflight()); setError(''); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }, [host]);
  useEffect(() => { void check(); }, [check]);
  return (
    <div className="rx-kids rx-setup" role="group" aria-label={S.sAutoSetUp} onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
      {result && result.checks.some((c) => WORDS[c.id]) && <div className="rx-setb"><Checks result={result} /></div>}
      <div className="rx-srow rx-seta">
        <span className="rx-grow rx-m" role="status">{busy ? S.pfChecking : error}</span>
        <Button size="small" appearance="primary" icon={<Play16Regular />} disabled={!result?.ok || busy} onClick={() => void onStart()}>{S.sAutoStart}</Button>
        {host.preflight && <Button size="small" icon={<ArrowSync16Regular />} disabled={busy} onClick={() => void check()}>{S.pfRecheck}</Button>}
        <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} onClick={onCancel}>{S.sAutoSetupCancel}</Button>
      </div>
    </div>
  );
}
