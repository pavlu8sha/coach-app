import { useEffect, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';
import { BackNav } from '../ui/nav';
import { EmptyState, ListRow } from '../ui/components';
import { Failure, Loading } from './Message';
import ParentContacts from './ParentContacts';
import PlayerNotes from './PlayerNotes';

type Mark = { day: string; status: 'present' | 'absent' };
type Player = { id: string; full_name: string; number: number | null; present: number; absent: number; history: Mark[] | null };
type Loaded = { key: string; rows: Player[]; error?: string };
const label = (p: Player) => (p.number == null ? '' : '№' + p.number + ' · ') + p.full_name;
const summary = (p: Player) => tr('Был {x} · Не был {y} · {z}', {
  x: p.present, y: p.absent, z: p.present + p.absent ? Math.round(100 * p.present / (p.present + p.absent)) + '%' : '—',
});
function validRows(value: unknown, selected: string | null): value is Player[] {
  return Array.isArray(value) && (!selected || value.length === 1 && value[0]?.id === selected)
    && new Set(value.map(x => x?.id)).size === value.length
    && value.every(x => x && typeof x.id === 'string' && typeof x.full_name === 'string'
      && (x.number === null || Number.isInteger(x.number))
      && Number.isSafeInteger(x.present) && x.present >= 0 && Number.isSafeInteger(x.absent) && x.absent >= 0
      && (!selected ? x.history === null : Array.isArray(x.history)
        && x.history.every((h: Mark) => h && typeof h.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.day) && (h.status === 'present' || h.status === 'absent'))));
}

/** Isolated read-only enhancement; existing Group and journal rights are not changed. */
export default function CoachSquadRead({ gid, groupName, back }: { gid: string; groupName: string; back: () => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const key = JSON.stringify([gid, selected, attempt]);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('coach_squad', { g: gid, p: selected });
        if (!active) return;
        if (error?.code === 'PGRST202') return setLoaded({ key, rows: [], error: tr('Состав пока недоступен') });
        if (error?.code === '42501') return setLoaded({ key, rows: [], error: tr('Проверьте назначение группы у администратора и повторите загрузку.') });
        if (error || !validRows(data, selected)) throw new Error();
        setLoaded({ key, rows: data });
      } catch { if (active) setLoaded({ key, rows: [], error: tr('Не удалось загрузить состав') }); }
    })();
    return () => { active = false; };
  }, [gid, selected, key]);

  const result = loaded?.key === key ? loaded : null;
  return <main className="page">
    <BackNav managed={!selected} onBack={selected ? () => setSelected(null) : back} />
    <h1>{tr('Состав и посещаемость')} · {groupName}</h1>
    {!result ? <Loading /> : result.error ? <Failure embedded title={result.error} text={tr('Попробуйте еще раз позже.')} onRetry={() => retry(n => n + 1)} />
      : result.rows.length === 0 ? <EmptyState icon="users" title={tr('В группе нет игроков')} />
      : selected ? <><section className="ks-card">
        <h2>{label(result.rows[0])}</h2>
        <p>{tr('Посещаемость за 30 дней')} · {summary(result.rows[0])}</p>
      </section>
      <ParentContacts gid={gid} playerId={selected} />
      <PlayerNotes key={selected} gid={gid} playerId={selected} />
      <h2 className="ks-sub">{tr('История отметок')}</h2>
      <section className="ks-card">
        {result.rows[0].history?.length ? result.rows[0].history.map((mark, i) =>
          <ListRow key={i} title={fmtDate(mark.day)} sub={[mark.status === 'present' ? tr('Был') : tr('Не был')]} />)
          : <p className="muted">{tr('За этот период нет отметок')}</p>}
      </section></> : <>
        <p className="muted">{tr('Посещаемость за 30 дней')}</p>
        {result.rows.map(row => <ListRow key={row.id} title={label(row)} sub={[summary(row)]} onClick={() => setSelected(row.id)} />)}
      </>}
  </main>;
}
