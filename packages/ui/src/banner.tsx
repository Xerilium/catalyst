/**
 * The banner above the list: a problem that touches many PRs.
 */
import { useId, useState } from 'react';
import type { Banner } from '@xerilium/catalyst-queue/schema';
import { Link, MessageBar } from './genesis';
import { linkOpen, type Open } from './rows';
import { S, t } from './strings';

const ICON = { critical: '🛑', warning: '⚠️', info: 'ℹ️' } as const;
const INTENT = { critical: 'error', warning: 'warning', info: 'info' } as const;

/** `owner/repo#n` as the PR address. */
const prUrl = (key: string) => { const m = /^(.+)#(\d+)$/.exec(key); return m ? `https://github.com/${m[1]}/pull/${m[2]}` : ''; };
/** `repo #n` for the link text. */
const prText = (key: string) => key.replace(/^[^/]+\//, '').replace('#', ' #');

/**
 * One line with the first title and `+n more · details`; a click, Enter, or Space opens the body.
 * @req FR:reactor/board-page/banner.show
 * @req FR:reactor/board-page/banner.show.place
 * @req FR:reactor/board-page/banner.show.role
 * @req FR:reactor/board-page/banner.line
 * @req FR:reactor/board-page/banner.toggle
 * @req FR:reactor/board-page/banner.toggle.aria
 * @req FR:reactor/board-page/banner.body
 * @req FR:reactor/board-page/banner.body.link
 * @req FR:reactor/board-page/banner.severity
 * @req FR:reactor/board-page/banner.severity.color
 */
export function Banners({ banners, open }: { banners: Banner[]; open: Open }) {
  const [on, setOn] = useState(false);
  const body = useId();
  if (!banners.length) return null;
  const first = banners[0]!;
  return (
    <div className="rx-bn" role="status" data-sev={first.sev} aria-label={S.bannerLabel}>
      <MessageBar intent={INTENT[first.sev] ?? 'info'} layout="multiline" className="rx-bnbar">
        <button type="button" className="rx-bl" aria-expanded={on} aria-controls={body} onClick={() => setOn(!on)}>
          <span aria-hidden>{ICON[first.sev]}</span>
          <span className="rx-bt">{first.title}</span>
          <span className="rx-bm">{banners.length > 1 ? t('bannerMore', { n: banners.length - 1 }) : `${S.bannerDetails} ▾`}</span>
        </button>
        {on && (
          <div className="rx-bf" id={body}>
            {banners.map((b, i) => (
              <section key={i} data-sev={b.sev}>
                <h3>{ICON[b.sev]} {b.title}</h3>
                {(b.detail ?? []).map((d, j) => <p key={j}>{d}</p>)}
                {!!b.prs?.length && <p>{S.bannerAffected} {b.prs.map((k, j) => <span key={k}>{j > 0 && ', '}<Link href={prUrl(k)} {...linkOpen(prUrl(k), open)}>{prText(k)}</Link></span>)}</p>}
              </section>
            ))}
          </div>
        )}
      </MessageBar>
    </div>
  );
}
