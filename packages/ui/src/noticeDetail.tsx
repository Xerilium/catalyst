/**
 * The details of a notice in a flyout: what failed, for which PR, when, whether it is resolved, the error, and the output of the command.
 */
import { useEffect, useState } from 'react';
import { Button, Copy16Regular, Link } from './genesis';
import { Flyout } from './flyout';
import type { NoticeDetail } from './driver';
import type { QueueHost } from './host';
import { S, sinceText, t } from './strings';
import './notify.css';

/** The words of a notice without its first sentence: the error. */
const errorOf = (d: NoticeDetail) => d.fix ?? d.text.split(/(?<=[.!?])\s/).slice(1).join(' ');

/**
 * One flyout for the details of a notice, or of each notice of a group.
 * A group lists each PR with its error, and shows the output of the newest.
 * @req FR:reactor/board-page/notify.details
 * @req FR:reactor/board-page/notify.details.group
 */
export function NoticeDetails({ host, ids, title, onClose, onAction, now = Date.now }: {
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
  const [list, setList] = useState<NoticeDetail[] | undefined>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let gone = false;
    void Promise.all(ids.slice(0, 50).map((id) => host.noticeDetail?.(id).catch(() => undefined))).then((xs) => { if (!gone) setList(xs.filter((x): x is NoticeDetail => !!x)); });
    return () => { gone = true; };
  }, [host, ids]);
  const top = list?.[0];
  const group = ids.length > 1;
  /** A link to the PR that opens it in the pane. */
  const prLink = (url: string, text: string) => <Link href={url} onClick={(e) => { e.preventDefault(); host.open(url); }}>{text}</Link>;
  const copy = async () => { if (!top?.output) return; try { await navigator.clipboard.writeText(top.output); setCopied(true); } catch { setCopied(false); } };
  const status = top?.resolved ? t('notifyResolved', { outcome: top.resolved.outcome }) : S.ndActive;
  return (
    <Flyout open onClose={onClose} title={group ? title ?? S.ndTitle : top?.text.split(/(?<=[.!?])\s/)[0] ?? S.ndTitle} width="lg" className="rx-ndfly">
      {!list ? <p className="rx-nd-wait">{S.ndLoading}</p> : !top ? <p className="rx-nd-wait">{S.ndGone}</p> : (
        <div className="rx-nd">
          <dl className="rx-nd-grid">
            {!group && top.label && <><dt>{S.ndPr}</dt><dd>{top.url ? prLink(top.url, top.label) : top.label}</dd></>}
            <dt>{S.ndTime}</dt><dd><time dateTime={top.at} title={new Date(top.at).toLocaleString()}>{sinceText(Math.max(0, now() - Date.parse(top.at)))}</time></dd>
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
          {top.output && (
            <section className="rx-nd-out" aria-label={S.ndOutput}>
              <div className="rx-nd-outh"><span>{group ? t('ndOutputOf', { pr: top.label ?? top.id }) : S.ndOutput}</span>
                <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => void copy()}>{copied ? S.ndCopied : S.ndCopy}</Button></div>
              <pre className="rx-nd-pre" tabIndex={0}>{top.output}</pre>
            </section>
          )}
          {!group && top.action && top.action.open !== 'details' && onAction && !top.resolved && (
            <div className="rx-nd-act"><Button appearance="primary" onClick={() => { onClose(); onAction(top.id); }}>{top.action.label}</Button></div>
          )}
        </div>
      )}
      {/* The whole log stays one step away, in the file manager. */}
      {host.revealLog && <p className="rx-nd-foot"><Link as="button" onClick={() => void host.revealLog?.()}>{S.ndFullLog}</Link></p>}
    </Flyout>
  );
}
