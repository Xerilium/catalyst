/**
 * The details of a notice in a flyout: what failed, for which PR, when, whether it is resolved, the error, and the output of the command.
 */
import { useEffect, useState } from 'react';
import { Button, Copy16Regular, Link } from './genesis';
import { ErrorFlyout } from './errorReport';
import type { NoticeDetail } from './driver';
import type { QueueHost } from './host';
import { repoName } from './board';
import { linkOpen } from './links';
import { useInterview } from './interview';
import { S, sinceText, t } from './strings';
import './notify.css';

/** The repo of a notice key such as `owner/repo#7`, as its friendly name. */
const repoOf = (key?: string) => { const r = key?.split('#')[0]; return r ? repoName(r) : ''; };
/** The local date and time of an ISO time, with its time zone. */
const absolute = (iso: string) => new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

/** The words of a notice without its first sentence: the error. */
const errorOf = (d: NoticeDetail) => d.fix ?? d.text.split(/(?<=[.!?])\s/).slice(1).join(' ');

/**
 * One flyout for the details of a notice, or of each notice of a group.
 * A group lists each PR with its error, and shows the output of the newest.
 * @req FR:reactor/board-page/notify.details
 * @req FR:reactor/board-page/notify.details.group
 */
export function NoticeDetails({ host, ids, title, onClose, onAction, now = Date.now, post }: {
  /** Posts to a host route, for a choice button. */
  post?: (path: string) => Promise<unknown>;
  host: QueueHost;
  /** The host ids of the notices, newest first. */
  ids: string[];
  /** The title of a group; a single notice takes its own words. */
  title?: string;
  onClose: () => void;
  /** Runs the action of a notice, other than Details. */
  onAction?: (id: string) => void;
  now?: () => number;
}) {
  const iv = useInterview();
  const [list, setList] = useState<NoticeDetail[] | undefined>();
  const [copied, setCopied] = useState(false);
  const [stepCopied, setStepCopied] = useState(false);
  useEffect(() => {
    let gone = false;
    void Promise.all(ids.slice(0, 50).map((id) => host.noticeDetail?.(id).catch(() => undefined))).then((xs) => { if (!gone) setList(xs.filter((x): x is NoticeDetail => !!x)); });
    return () => { gone = true; };
  }, [host, ids]);
  const top = list?.[0];
  const group = ids.length > 1;
  /** A link to the PR that opens it in the pane. */
  const prLink = (url: string, text: string) => <Link href={url} {...linkOpen(url, (u, o) => (o ? host.open(u, o) : host.open(u)))}>{text}</Link>;
  const copy = async () => { if (!top?.output) return; try { await navigator.clipboard.writeText(top.output); setCopied(true); } catch { setCopied(false); } };
  const p = top?.details;
  const copyStep = async () => { if (!p?.step) return; try { await navigator.clipboard.writeText(p.step); setStepCopied(true); } catch { setStepCopied(false); } };
  // An output whose every line the message already says adds nothing. @req FR:reactor/board-page/notify.details.one
  const said = top ? [top.text, top.fix, p?.cause, p?.explain, p?.tried].filter(Boolean).join(' ') : '';
  const repeats = !!top?.output && top.output.split('\n').map((l) => l.trim()).filter(Boolean).every((l) => said.includes(l.replace(/\.$/, '')));
  const status = top?.resolved ? t('notifyResolved', { outcome: top.resolved.outcome }) : S.ndActive;
  return (
    <ErrorFlyout open onClose={onClose} title={group ? title ?? S.ndTitle : top?.text.split(/(?<=[.!?])\s/)[0] ?? S.ndTitle} width="lg" className="rx-ndfly" error={top ? (top.output ? `${top.text}\n${top.output}` : top.text) : undefined} what={top?.text.split(/(?<=[.!?])\s/)[0] ?? S.ndTitle}>
      {!list ? <p className="rx-nd-wait">{S.ndLoading}</p> : !top ? <p className="rx-nd-wait">{S.ndGone}</p> : (
        <div className="rx-nd">
          <dl className="rx-nd-grid">
            {!group && repoOf(top.key) && <><dt>{S.ndRepo}</dt><dd>{repoOf(top.key)}</dd></>}
            {!group && top.label && <><dt>{S.ndPr}</dt><dd>{top.url ? prLink(top.url, top.label) : top.label}</dd></>}
            <dt>{S.ndTime}</dt><dd><time dateTime={top.at}>{absolute(top.at)}</time> <span className="rx-nd-msg">{sinceText(Math.max(0, now() - Date.parse(top.at)))}</span></dd>
            <dt>{S.ndStatus}</dt><dd data-resolved={top.resolved ? true : undefined}>{status}</dd>
            {!group && errorOf(top) && <><dt>{S.ndError}</dt><dd>{errorOf(top)}</dd></>}
          </dl>
          {group && (
            <ul className="rx-nd-prs" aria-label={S.ndPrs}>
              {list.map((d) => (
                <li key={d.id}>{d.url ? prLink(d.url, d.label ?? d.key ?? d.id) : <span>{d.label ?? d.key ?? d.id}</span>}<span className="rx-nd-msg">{errorOf(d)}</span></li>
              ))}
            </ul>
          )}
          {p && !group && (
            <section className="rx-nd-more" aria-label={S.ndExplain}>
              <p>{p.explain}</p>
              {p.step && <div className="rx-nd-outh"><code className="rx-nd-step">{p.step}</code><Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => void copyStep()}>{stepCopied ? S.ndCopied : S.ndCopy}</Button></div>}
              {p.cause && <p><b>{S.ndCause}</b> {p.cause}</p>}
              {p.tried && <p><b>{S.ndTried}</b> {p.tried}</p>}
              <div className="rx-nd-act">
                {/* A PR with an open question opens the interview from here. @req FR:reactor/decisions/interview.notice */}
                {!group && top.key && iv?.has(top.key) && <Button appearance="primary" onClick={() => { onClose(); iv.start([top.key!]); }}>{S.ivTitle}</Button>}
                {p.choices?.map((c, i) => <Button key={c.label} appearance={i === 0 ? 'primary' : 'secondary'} onClick={() => { void post?.(c.path); onClose(); }}>{c.label}</Button>)}
                {p.runLog && host.revealLog && <Button appearance="secondary" onClick={() => void host.revealLog?.()}>{S.ndOpenLog}</Button>}
                <Button appearance="subtle" onClick={onClose}>{S.ndDismiss}</Button>
              </div>
            </section>
          )}
          {top.output && !repeats && (
            <details className="rx-nd-out" aria-label={S.ndOutput}>
              <summary className="rx-nd-outh"><span>{group ? t('ndOutputOf', { pr: top.label ?? top.id }) : S.ndOutput}</span>
                <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={(e) => { e.preventDefault(); void copy(); }}>{copied ? S.ndCopied : S.ndCopy}</Button></summary>
              <pre className="rx-nd-pre" tabIndex={0}>{top.output}</pre>
            </details>
          )}
          {!group && top.action && top.action.open !== 'details' && onAction && !top.resolved && (
            <div className="rx-nd-act"><Button appearance="primary" onClick={() => { onClose(); onAction(top.id); }}>{top.action.label}</Button></div>
          )}
        </div>
      )}
      {/* The whole log stays one step away, in the file manager. */}
      {host.revealLog && !(p?.runLog && !group) && <p className="rx-nd-foot"><Link as="button" onClick={() => void host.revealLog?.()}>{S.ndFullLog}</Link></p>}
    </ErrorFlyout>
  );
}
