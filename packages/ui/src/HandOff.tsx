/**
 * The hand-off picker: the people of the repo, a search box, and a Hand off button. The pick says whose turn it is next.
 * @req FR:reactor/board-page/act.handoff
 */
import { useEffect, useMemo, useState } from 'react';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Search16Regular } from './genesis';
import { S, t } from './strings';

export interface Person { login: string; name?: string }

export function HandOffDialog({ title, load, onPick, onCancel }: { /** The PR by its friendly name, such as `FH 640`. */ title: string; load: () => Promise<Person[]>; onPick: (p: Person) => void; onCancel: () => void }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string>();
  useEffect(() => { let on = true; load().then((p) => { if (on) setPeople(p); }).catch(() => { if (on) setPeople([]); }); return () => { on = false; }; /* The list loads once, when the picker opens. */ }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (people ?? []).filter((p) => !needle || p.login.toLowerCase().includes(needle) || (p.name ?? '').toLowerCase().includes(needle));
  }, [people, q]);
  const who = people?.find((p) => p.login === picked);
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={t('handOffTitle', { ref: title })}>
        <DialogBody>
          <DialogTitle>{t('handOffTitle', { ref: title })}</DialogTitle>
          <DialogContent>
            <Input type="search" role="searchbox" contentBefore={<Search16Regular aria-hidden />} placeholder={S.handOffSearch} aria-label={S.handOffSearch} value={q} onChange={(_, d) => setQ(d.value)} />
            <ul className="rx-people" aria-label={S.handOffSearch}>
              {people === null && <li className="rx-m">{S.handOffLoading}</li>}
              {people !== null && shown.length === 0 && <li className="rx-m">{S.handOffNone}</li>}
              {shown.map((p) => (
                <li key={p.login}><Button appearance="subtle" className="rx-person" aria-pressed={picked === p.login} onClick={() => setPicked(p.login)}><span>{p.name ?? p.login}</span>{p.name && <span className="rx-m">{p.login}</span>}</Button></li>
              ))}
            </ul>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={!who} onClick={() => who && onPick(who)}>{S.handOffGo}</Button>
            <Button onClick={onCancel}>{S.approveCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
