import { useEffect, useState } from 'react';
import { addDays, coachError, DAYS, fmtShort, isoDow, today } from '../lib/coach';
import { settingNumber, useClubSettings } from '../lib/clubSettings';
import { signupDay, signupText, type SignupMode, type SignupSession } from '../lib/indSignupText';
import { supabase } from '../lib/supabase';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { Segmented } from '../ui/components';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

// Вкладка «Списки» в «Индивидуальных» (условия: docs/IND_SIGNUP_TEXT_ACCEPTANCE.md):
// готовый текст списка записавшихся для чата и напоминание на сегодня. Только чтение и копирование.

/** Сколько дней вперед загружать и сколько отмечать по умолчанию. */
export const SIGNUP_LOAD_DAYS = 14;
export const SIGNUP_DEFAULT_DAYS = 7;

interface Row { id: string; starts_at: string; ends_at: string | null; topic: string | null; goalkeepers: boolean; capacity?: number | null; individual_bookings: { player_id: string; players: { full_name: string } | null }[] }

// Пусто или нет записи — значение по умолчанию (6/7, как ind_cap на сервере); недопустимое сохраненное значение — NaN:
// на сервере ind_cap на нем падает, лимит неизвестен, поэтому строка о свободных местах не выводится (С3).
const capOf = (values: Record<string, string>, key: string) => settingNumber(values, key);

export default function IndSignupList() {
  const settings = useClubSettings();
  const [mode, setMode] = useState<SignupMode>('list');
  const [sessions, setSessions] = useState<SignupSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyErr, setCopyErr] = useState(false);
  const day0 = today();

  useEffect(() => {
    let alive = true;
    void (async () => {
      const r = await supabase.from('individual_sessions')
        .select('id, starts_at, ends_at, topic, goalkeepers, capacity, individual_bookings(player_id, players(full_name))')
        .gte('starts_at', `${day0}T00:00:00`).lt('starts_at', `${addDays(day0, SIGNUP_LOAD_DAYS)}T00:00:00`).order('starts_at');
      if (!alive) return;
      if (r.error) return setError(coachError(r.error.message));
      const rows = (r.data ?? []) as unknown as Row[];
      // Очередь ожидания по каждому занятию; ошибка очереди — ошибка экрана, а не пустая очередь
      const queues = await Promise.all(rows.map(s => supabase.rpc('waitlist_session', { s: s.id })));
      if (!alive) return;
      const bad = queues.find(q => q.error);
      if (bad?.error) return setError(coachError(bad.error.message));
      const list = rows.map((s, i) => ({
        id: s.id, starts_at: s.starts_at, ends_at: s.ends_at, topic: s.topic, goalkeepers: s.goalkeepers, capacity: s.capacity ?? null,
        names: (s.individual_bookings ?? []).map(b => b.players?.full_name ?? tr('Игрок')),
        queue: ((queues[i].data ?? []) as { pos: number; name: string }[]).sort((a, b) => a.pos - b.pos).map(q => q.name),
      }));
      setSessions(list);
      setPicked(prev => prev ?? new Set(list.map(signupDay).filter(d => d < addDays(day0, SIGNUP_DEFAULT_DAYS))));
    })();
    return () => { alive = false; };
  }, [reload, day0]);

  if (error) return <Failure title={tr('Не удалось загрузить списки')} text={error} onRetry={() => { setError(null); setSessions(null); setReload(n => n + 1); }} />;
  if (!sessions || !picked || !settings.loaded) return <Loading />;

  const caps = { individual: capOf(settings.values, 'ind.capIndividual'), goalkeepers: capOf(settings.values, 'ind.capGoalkeepers') };
  const days = [...new Set(sessions.map(signupDay))];
  const chosen = mode === 'list' ? sessions.filter(s => picked.has(signupDay(s))) : sessions;
  const text = signupText(chosen, caps, mode, day0);
  const empty = mode === 'reminder' ? tr('Сегодня занятий нет.') : days.length === 0 ? tr('Предстоящих занятий нет.') : tr('Отметьте хотя бы один день.');
  const toggle = (d: string) => { setCopied(false); setPicked(p => { const n = new Set(p); if (n.has(d)) n.delete(d); else n.add(d); return n; }); };
  const copy = () => {
    setCopyErr(false);
    const w = navigator.clipboard?.writeText(text);
    if (!w) return setCopyErr(true);
    void w.then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }, () => setCopyErr(true));
  };

  return (
    <>
      <Segmented mode="filter" label={tr('Вид текста')} value={mode} onChange={v => { setCopied(false); setCopyErr(false); setMode(v); }} items={[{ value: 'list', label: tr('Список записавшихся') }, { value: 'reminder', label: tr('Напоминание на сегодня') }]} />
      <p className="muted" style={{ margin: '10px 0' }}>{mode === 'list' ? tr('Текст собирается из записей. Отметьте дни, скопируйте и отправьте в чат.') : tr('Приветствие и занятия сегодняшнего дня. Скопируйте и отправьте в чат.')}</p>
      {mode === 'list' && days.length > 0 && (
        <fieldset style={{ border: 0, padding: 0, margin: '0 0 10px' }}>
          <legend className="muted">{tr('Дни')}</legend>
          {days.map(d => (
            <label key={d} className="ks-check">
              <input type="checkbox" checked={picked.has(d)} onChange={() => toggle(d)} />
              <span>{tr(DAYS[isoDow(d)])} {fmtShort(d)}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div style={{ marginBottom: 10 }}>
        <ExpandableTextarea label={tr('Текст для чата')} readOnly hideLabel rows={Math.min(20, (text || empty).split('\n').length + 1)} value={text || empty} />
      </div>
      {copyErr && <p className="error" role="alert">{tr('Не удалось скопировать. Выделите текст и скопируйте вручную.')}</p>}
      <button type="button" className="ks-btn" disabled={!text} onClick={copy}>{copied ? tr('Скопировано') : tr('Скопировать')}</button>
    </>
  );
}
