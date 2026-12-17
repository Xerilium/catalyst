/**
 * Turning Auto-run on: the check first, then the switch. A failed check keeps the switch off and opens a sheet that lists each check with its fix.
 * Settings turns it on with one button and says the first failed check in one line, with the same check.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, CheckmarkCircle16Regular, Circle16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DismissCircle16Regular, Folder16Regular, Play16Regular } from './genesis';
import type { Preflight, PreflightCheck } from './capacity';
import type { ManagerView, QueueHost } from './host';
import { S, t, type StringKey } from './strings';

const WORDS: Record<PreflightCheck['id'], { ok: StringKey; fail: StringKey; hint?: StringKey }> = {
  claude: { ok: 'pfClaudeOk', fail: 'pfClaudeFail', hint: 'pfClaudeHint' },
  auth: { ok: 'pfAuthOk', fail: 'pfAuthFail', hint: 'pfAuthHint' },
  limits: { ok: 'pfLimitsOk', fail: 'pfLimitsFail', hint: 'pfLimitsHint' },
  manager: { ok: 'pfMgrOk', fail: 'pfMgrOff', hint: 'pfMgrHint' },
};

export interface AutoRun {
  /** Why the switch cannot turn on now, or an empty text. @req FR:reactor/sweep-driver/preflight.page */
  blocked: string;
  /** Turns it off at once; turns it on only after the check passes. */
  request(on: boolean): Promise<void>;
  /** Opens the sheet again. */
  view(): void;
  /** Runs the check and opens the sheet with its result, so the owner sees each check and turns Auto-run on from it. @req FR:reactor/sweep-driver/ai.menu.off */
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
    sheet: open && result ? <PreflightSheet host={host} result={result} busy={busy} onRecheck={() => void recheck()} onEnable={() => void enable()} onClose={() => setOpen(false)} /> : null,
  };
}

/**
 * The first required check that failed, with its fix, in one line: what Settings says when Turn on cannot turn Auto-run on.
 * @req FR:reactor/sweep-driver/settings.card.on
 * @req FR:reactor/sweep-driver/preflight.page.where
 */
export function firstFix(p: Preflight): string {
  const c = p.checks.find((x) => !x.ok && !x.optional);
  if (!c) return S.pfBlockedShort;
  const w = WORDS[c.id];
  const what = c.id === 'limits' && c.reason ? `${S[w.fail]} ${c.reason}` : S[w.fail];
  const fix = ({ claude: S.sFixClaude, auth: S.sFixAuth, limits: S.sFixLimits, manager: '' } as const)[c.id];
  return fix ? `${what} ${fix}` : what;
}

/** One check: a state icon and its words, then a fix hint when it did not pass. */
function Row({ c, children }: { c: PreflightCheck; children?: ReactNode }) {
  const w = WORDS[c.id];
  const text = c.ok ? S[w.ok] : c.id === 'limits' && c.reason ? `${S[w.fail]} ${c.reason}` : S[w.fail];
  return (
    <li className="rx-pfr" data-ok={c.ok || undefined} data-optional={(!c.ok && c.optional) || undefined}>
      <span className="rx-pfi" aria-hidden>{c.ok ? <CheckmarkCircle16Regular /> : c.optional ? <Circle16Regular /> : <DismissCircle16Regular />}</span>
      <div className="rx-pfb">
        <div>{text}{!c.ok && c.optional && <span className="rx-pft">{S.pfOptional}</span>}</div>
        {!c.ok && w.hint && <div className="rx-m">{S[w.hint]}</div>}
        {children}
      </div>
    </li>
  );
}

/**
 * Each check with its fix, in the order given. The optional Sweep Manager step confirms the folder and starts it.
 * @req FR:reactor/sweep-driver/preflight.page.manager
 */
function Checks({ host, result, onRecheck }: { host: QueueHost; result: Preflight; onRecheck: () => void }) {
  const [mgr, setMgr] = useState<ManagerView | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  useEffect(() => { host.manager?.().then(setMgr).catch(() => undefined); }, [host, result]);
  const folder = async () => {
    try { const p = host.pickFolder ? await host.pickFolder() : null; if (p) { await host.policy?.({ 'queue.agent.manager.repo': p }); setMgr(await host.manager!()); } } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const start = async () => {
    if (!mgr || !host.startManager) return;
    setStarting(true);
    try {
      if (!mgr.pinned) {
        const ask = { message: S.sManagerDialog, detail: t('sManagerDetail', { folder: mgr.folder }), confirm: S.sManagerGo, cancel: S.sManagerCancel };
        if (!(host.confirm ? await host.confirm(ask) : (globalThis.confirm?.(`${ask.message}\n${ask.detail}`) ?? false))) return;
      }
      await host.startManager();
      setError('');
      onRecheck();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setStarting(false); }
  };
  return (
    <>
      <ul className="rx-pfl" aria-label={S.pfTitle}>
        {result.checks.map((c) => (
          <Row key={c.id} c={c}>
            {c.id === 'manager' && !c.ok && mgr && host.startManager && (
              <div className="rx-pfm">
                <span className="rx-m"><Folder16Regular aria-hidden /> <bdi>{t('pfMgrFolder', { folder: mgr.folder })}</bdi></span>
                <span className="rx-pfa">
                  {host.pickFolder && <Button size="small" appearance="subtle" onClick={() => void folder()}>{S.sManagerEdit}</Button>}
                  <Button size="small" icon={<Play16Regular />} disabled={starting} onClick={() => void start()}>{S.pfMgrStart}</Button>
                </span>
              </div>
            )}
          </Row>
        ))}
      </ul>
      {error && <p className="rx-err" role="alert">{error}</p>}
    </>
  );
}

/**
 * The sheet: each check, Recheck, and Turn on once every required check passes.
 * @req FR:reactor/sweep-driver/preflight.page.sheet
 * @req FR:reactor/sweep-driver/preflight.page.manager
 */
function PreflightSheet({ host, result, busy, onRecheck, onEnable, onClose }: { host: QueueHost; result: Preflight; busy: boolean; onRecheck: () => void; onEnable: () => void; onClose: () => void }) {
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
            <Checks host={host} result={result} onRecheck={onRecheck} />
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
 * The inline setup of the gauge popover: the Sweep Manager step first, then the other checks, then Start auto-run once every required check passes.
 * A host with no check starts at once on Start auto-run. Settings turns Auto-run on with one button instead.
 * @req FR:reactor/sweep-driver/gauge.popover.setup
 * @req FR:reactor/sweep-driver/preflight.page.manager
 * @req FR:reactor/sweep-driver/preflight.page.where
 */
export function AutoSetup({ host, onStart, onCancel }: { host: QueueHost; onStart: () => Promise<void>; onCancel: () => void }) {
  const [result, setResult] = useState<Preflight | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const check = useCallback(async () => {
    if (!host.preflight) { setResult({ ok: true, checks: [] }); return; }
    setBusy(true);
    try { setResult(await host.preflight()); setError(''); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }, [host]);
  useEffect(() => { void check(); }, [check]);
  const ordered = result ? { ...result, checks: [...result.checks].sort((a, b) => Number(b.id === 'manager') - Number(a.id === 'manager')) } : null;
  return (
    <div className="rx-kids rx-setup" role="group" aria-label={S.sAutoSetUp} onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
      {ordered && ordered.checks.length > 0 && <div className="rx-setb"><Checks host={host} result={ordered} onRecheck={() => void check()} /></div>}
      <div className="rx-srow rx-seta">
        <span className="rx-grow rx-m" role="status">{busy ? S.pfChecking : error}</span>
        <Button size="small" appearance="primary" disabled={!result?.ok || busy} onClick={() => void onStart()}>{S.sAutoStart}</Button>
        {host.preflight && <Button size="small" disabled={busy} onClick={() => void check()}>{S.pfRecheck}</Button>}
        <Button size="small" appearance="subtle" onClick={onCancel}>{S.sAutoSetupCancel}</Button>
      </div>
    </div>
  );
}
