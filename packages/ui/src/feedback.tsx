/**
 * The feedback form: a bug or a feature request for Catalyst or Reactor, sent as a GitHub issue through the host.
 */
import { useState } from 'react';
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Link, MessageBar, MessageBarBody, Textarea, ToggleButton } from './genesis';
import type { QueueHost } from './host';
import { linkOpen } from './links';
import { S, t } from './strings';

export interface Feedback { product: 'catalyst' | 'reactor'; type: 'bug' | 'feature'; title: string; steps: string; expected: string; actual: string; problem: string; proposal: string; info: boolean }

const OS: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };

/**
 * The issue for a form: a commit-style title, as the issues of the repo read, and the owner's own words as the body.
 * @req FR:reactor/board-page/feedback.issue
 */
export function issueOf(f: Feedback, info: { version?: string; os?: string }): { title: string; body: string } {
  const kind = f.type === 'bug' ? 'fix' : 'feat';
  const title = `${kind}${f.product === 'reactor' ? '(reactor)' : ''}: ${f.title.trim()}`;
  const parts = f.type === 'bug'
    ? [['Steps', f.steps], ['Expected', f.expected], ['Actual', f.actual]]
    : [['Problem', f.problem], ['Proposal', f.proposal]];
  const body = parts.map(([h, v]) => `### ${h}\n${v!.trim()}`).join('\n\n');
  const line = f.info && (info.version || info.os) ? `\n\n---\n${t('fbInfoLine', { version: info.version ?? '', os: info.os ?? '' }).replace(/\s+/g, ' ').replace(/ on $/, '')}` : '';
  return { title, body: body + line };
}

/**
 * The form in a dialog. Send asks first, then creates the issue and shows its link; a failure keeps the form.
 * @req FR:reactor/board-page/feedback
 * @req FR:reactor/board-page/feedback.form
 * @req FR:reactor/board-page/feedback.send
 */
export function FeedbackDialog({ host, onClose, prefill }: { host: QueueHost; onClose: () => void; /** A Catalyst bug report started from an error; every field stays editable. @req FR:reactor/board-page/error.report */ prefill?: { title: string; actual: string } }) {
  const [f, setF] = useState<Feedback>({ product: prefill ? 'catalyst' : 'reactor', type: 'bug', title: prefill?.title ?? '', steps: '', expected: '', actual: prefill?.actual ?? '', problem: '', proposal: '', info: true });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState<{ number: number; url: string } | null>(null);
  const set = <K extends keyof Feedback>(k: K, v: Feedback[K]) => setF((x) => ({ ...x, [k]: v }));
  const fields = f.type === 'bug' ? ([['steps', S.fbSteps], ['expected', S.fbExpected], ['actual', S.fbActual]] as const) : ([['problem', S.fbProblem], ['proposal', S.fbProposal]] as const);
  const ready = f.title.trim() !== '' && fields.every(([k]) => f[k].trim() !== '');
  const create = async () => {
    setAsking(false);
    setBusy(true);
    setError('');
    try { setMade(await host.createIssue!(issueOf(f, { version: host.version, os: host.platform ? OS[host.platform] : undefined }))); }
    catch (e) { setError(t('fbFailed', { reason: e instanceof Error ? e.message : String(e) })); }
    finally { setBusy(false); }
  };
  const seg = <K extends 'product' | 'type'>(k: K, label: string, opts: readonly (readonly [Feedback[K], string])[]) => (
    <div className="rx-fbrow"><span className="rx-fbl" id={`rx-fb-${k}`}>{label}</span>
      <div className="rx-seg" role="group" aria-labelledby={`rx-fb-${k}`}>{opts.map(([v, text]) => <ToggleButton key={v} size="small" appearance="subtle" checked={f[k] === v} onClick={() => set(k, v)}>{text}</ToggleButton>)}</div>
    </div>
  );
  return (
    <>
      <Dialog open={!asking} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
        <DialogSurface aria-label={S.fbTitle} className="rx-fbd">
          <DialogBody>
            <DialogTitle>{S.fbTitle}</DialogTitle>
            {made ? (
              <>
                <DialogContent><p role="status">{S.fbDone} <Link href={made.url} {...linkOpen(made.url, (u, o) => (o ? host.open(u, o) : host.open(u)))}>{t('fbIssue', { n: made.number })}</Link></p></DialogContent>
                <DialogActions><Button appearance="primary" onClick={onClose}>{S.fbClose}</Button></DialogActions>
              </>
            ) : (
              <>
                <DialogContent className="rx-fbc">
                  {seg('product', S.fbProduct, [['catalyst', S.fbCatalyst], ['reactor', S.fbReactor]] as const)}
                  {seg('type', S.fbType, [['bug', S.fbBug], ['feature', S.fbFeature]] as const)}
                  <Input aria-label={S.fbTitleField} placeholder={S.fbTitleField} value={f.title} onChange={(_, d) => set('title', d.value)} />
                  {fields.map(([k, label]) => <Textarea key={k} aria-label={label} placeholder={label} rows={3} value={f[k]} onChange={(_, d) => set(k, d.value)} />)}
                  <Checkbox label={S.fbInfo} checked={f.info} onChange={(_, d) => set('info', !!d.checked)} />
                  {error && <MessageBar intent="error" role="alert"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
                </DialogContent>
                <DialogActions>
                  <Button appearance="primary" disabledFocusable={!ready || busy} onClick={() => { if (ready && !busy) setAsking(true); }}>{S.fbSend}</Button>
                  <Button onClick={onClose}>{S.fbCancel}</Button>
                </DialogActions>
              </>
            )}
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={asking} modalType="alert" onOpenChange={(_, d) => { if (!d.open) setAsking(false); }}>
        <DialogSurface aria-label={S.fbAskTitle}>
          <DialogBody>
            <DialogTitle>{S.fbAskTitle}</DialogTitle>
            <DialogContent>{S.fbAskBody}</DialogContent>
            <DialogActions><Button appearance="primary" onClick={() => void create()}>{S.fbCreate}</Button><Button onClick={() => setAsking(false)}>{S.fbBack}</Button></DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
