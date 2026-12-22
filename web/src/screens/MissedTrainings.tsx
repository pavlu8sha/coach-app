import { useEffect, useState } from 'react';
import { locale, tr } from '../i18n';
import { errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { tgApp } from '../lib/telegram';
import { EmptyState, Pill } from '../ui/components';
import { Failure, Loading } from './Message';

// «Давно не были» (0391): три и более пропуска групповых тренировок подряд. Условия: docs/MISSED_TRAININGS_ACCEPTANCE.md.
// Список и право считает сервер. Приложение само никому не пишет: кнопка открывает чат с родителем.

interface MissedParent { name: string | null; username: string | null }
export interface MissedPlayer { player_id: string; full_name: string; group_name: string | null; missed: number; last_present: string | null; away_until: string | null; parents: MissedParent[] }

/** Список с сервера; отсутствие функции и неверный ответ это ошибка, а не пустой список. */
export async function loadMissed(): Promise<{ rows: MissedPlayer[] | null; error: string | null }> {
  try {
    const { data, error } = await supabase.rpc('missed_trainings_list');
    if (error) return { rows: null, error: error.code === 'PGRST202' ? tr('список пропусков еще не установлен в базе (миграция 0391)') : errMsg(error) };
    return Array.isArray(data) ? { rows: data as MissedPlayer[], error: null } : { rows: null, error: tr('Нет данных') };
  } catch {
    return { rows: null, error: tr('Не удалось загрузить') };
  }
}

const day = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

function ParentLinks({ parents }: { parents: MissedParent[] }) {
  if (parents.length === 0) return <p className="ks-muted">{tr('Родитель в приложении не привязан.')}</p>;
  const named = parents.filter(p => p.username);
  if (named.length === 0) return <p className="ks-muted">{tr('Ника в Telegram у родителя нет.')}</p>;
  return named.map(p => {
    const url = `https://t.me/${encodeURIComponent(p.username!)}`;
    return (
      <a key={p.username} className="ks-btn secondary" style={{ textAlign: 'center' }} href={url} target="_blank" rel="noreferrer noopener"
        onClick={e => { const app = tgApp(); if (app?.openTelegramLink) { e.preventDefault(); app.openTelegramLink(url); } }}>
        {named.length > 1 && p.name ? tr('Написать: {x}', { x: p.name }) : tr('Написать в Telegram')}
      </a>
    );
  });
}

function PlayerItem({ p }: { p: MissedPlayer }) {
  return (
    <article className="ks-card">
      <div className="ks-line pin-end">
        <b style={{ overflowWrap: 'anywhere' }}>{p.full_name}</b>
        <Pill tone={p.away_until ? 'neutral' : 'warning'}>{tr('{n} подряд', { n: p.missed })}</Pill>
      </div>
      <div className="ks-muted">{p.group_name ?? tr('Без группы')} · {p.last_present ? tr('последний раз {x}', { x: day(p.last_present) }) : tr('посещений не было')}</div>
      {p.away_until ? <div className="ks-muted">{tr('Родитель предупредил: не будет до {x}', { x: day(p.away_until) })}</div> : <ParentLinks parents={p.parents} />}
    </article>
  );
}

export default function MissedTrainings() {
  const [rows, setRows] = useState<MissedPlayer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    void loadMissed().then(r => { if (live) { setRows(r.rows); setError(r.error); } });
    return () => { live = false; };
  }, [reload]);

  if (error) return <Failure title={tr('Не удалось загрузить список')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!rows) return <Loading title={tr('Давно не были')} card />;
  const silent = rows.filter(p => !p.away_until);
  const warned = rows.filter(p => p.away_until);
  return (
    <main className="page">
      <h1>{tr('Давно не были')}</h1>
      <p className="ks-muted" style={{ marginBottom: 12 }}>{tr('Активные игроки, которые пропустили три групповые тренировки подряд или больше.')}</p>
      {rows.length === 0 && <EmptyState icon="users" title={tr('Все ходят')} text={tr('Трех пропусков подряд нет ни у кого.')} />}
      {silent.map(p => <PlayerItem key={p.player_id} p={p} />)}
      {warned.length > 0 && <h2 className="ks-sub">{tr('Предупредили')}</h2>}
      {warned.map(p => <PlayerItem key={p.player_id} p={p} />)}
    </main>
  );
}
