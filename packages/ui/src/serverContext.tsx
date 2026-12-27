/**
 * What a server shows beside its command: its PR, its kind, its address, the folder of an outside server, and Stop for a server Reactor started.
 * @req FR:reactor/sweep-driver/servers.context
 * @req FR:reactor/sweep-driver/servers.stop
 */
import { Fail } from './notify';
import { useState } from 'react';
import { Button, Link } from './genesis';
import type { Server } from './driver';
import type { Driver } from './driver';
import { linkOpen } from './links';
import { repoName } from './board';
import { S, t } from './strings';

const KIND = { live: 'srvKindLive', session: 'srvKindSession', other: 'srvKindOther' } as const;

/** The PR of a server as a link that opens the PR in the pane. */
export function ServerPr({ s, driver }: { s: Server; driver: Driver }) {
  if (!s.repo || !s.number) return null;
  const url = `https://github.com/${s.repo}/pull/${s.number}`;
  return <Link href={url} {...linkOpen(url, (u) => driver.host.open(u))}>{repoName(s.repo)} {s.number}</Link>;
}

/** The address of a server as a link that opens it in the Server tab of its PR, else in the pane. */
export function ServerAddress({ s, driver }: { s: Server; driver: Driver }) {
  const url = s.url ?? (s.port !== undefined ? `http://localhost:${s.port}` : undefined);
  if (!url) return <span className="rx-m">–</span>;
  const pr = s.repo && s.number ? `https://github.com/${s.repo}/pull/${s.number}` : undefined;
  return <Link href={url} {...linkOpen(url, (u) => (pr ? driver.host.open(u, { server: pr }) : driver.host.open(u)))}>{url.replace(/^https?:\/\//, '')}</Link>;
}

/** The kind of a server in words, with the folder of one that began outside Reactor. */
export const serverKind = (s: Server): string => (s.kind ? S[KIND[s.kind]] : '');

/** Stop with a confirm; a refusal of the host shows its reason. Nothing shows for a server Reactor did not start. */
export function StopServer({ s, driver, onDone }: { s: Server; driver: Driver; onDone?: () => void }) {
  const [why, setWhy] = useState('');
  const host = driver.host;
  if (!s.stoppable || !host.stopServer) return null;
  const stop = async () => {
    const ask = { message: S.srvStopAsk, detail: t('srvStopDetail', { port: s.port ?? '–' }), confirm: S.srvStop, cancel: S.cancel };
    const ok = host.confirm ? await host.confirm(ask) : (globalThis.confirm?.(`${ask.message}\n${ask.detail}`) ?? true);
    if (!ok) return;
    const r = await host.stopServer!(s.pid).catch((e: unknown) => ({ ok: false, reason: e instanceof Error ? e.message : String(e) }));
    if (!r.ok) { setWhy(r.reason ?? ''); return; }
    setWhy('');
    driver.refresh();
    onDone?.();
  };
  return (
    <>
      <Button size="small" appearance="subtle" aria-label={t('srvStopAria', { command: s.command })} onClick={(e) => { e.stopPropagation(); void stop(); }}>{S.srvStop}</Button>
      <Fail id="server" text={why} />
    </>
  );
}
