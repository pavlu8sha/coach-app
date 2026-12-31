import { useCallback, useEffect, useState } from 'react';
import { locale, tr } from '../i18n';
import { errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { Segmented } from '../ui/components';
import { ConfirmSheet } from '../ui/ConfirmSheet';

// «Не придем» (0390): родитель предупреждает о пропуске групповой тренировки. Условия: docs/TRAINING_ABSENCE_ACCEPTANCE.md.
// Можно ли менять и до какого дня предупреждение, решает сервер; причину не спрашиваем.

/** День групповой тренировки ребенка (training_absence_days). until: последний день непрерывного предупреждения. */
export interface AbsenceDay { day: string; starts_at: string; absent: boolean; until: string | null; can_change: boolean }

export const MAX_ABSENCE_DAYS = 92; // тот же предел в training_absence_set
const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const absenceDate = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
/** Функции 0390 в базе еще нет: экран работает как раньше. */
export const isAbsenceMissing = (e: { code?: string } | null | undefined) => e?.code === 'PGRST202';

/** Предупреждения выбранного ребенка за период. Ответ для прежнего ребенка или месяца не показывается. */
export function useAbsenceDays(playerId: string, from: string, to: string) {
  const [retry, setRetry] = useState(0);
  const scope = `${playerId}:${from}:${to}`;
  const [result, setResult] = useState<{ scope: string; days: Map<string, AbsenceDay>; failed: boolean } | null>(null);
  useEffect(() => {
    if (!playerId) return;
    let live = true;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('training_absence_days', { p_player: playerId, p_from: from, p_to: to });
        if (!live) return;
        const rows = error ? [] : (data ?? []) as AbsenceDay[];
        setResult({ scope, days: new Map(rows.map(r => [r.day, r])), failed: Boolean(error) && !isAbsenceMissing(error) });
      } catch {
        if (live) setResult({ scope, days: new Map(), failed: true });
      }
    })();
    return () => { live = false; };
  }, [playerId, from, to, scope, retry]);
  const reload = useCallback(() => setRetry(n => n + 1), []);
  const own = result?.scope === scope ? result : null;
  return { days: own?.days ?? new Map<string, AbsenceDay>(), failed: own?.failed ?? false, reload };
}

/** Кнопка под тренировкой и окно выбора: один день или период. */
export function AbsenceControl({ playerId, childName, day, onChanged }: { playerId: string; childName: string; day: AbsenceDay; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'day' | 'range'>('day');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!day.can_change) return null;
  const longer = day.absent && day.until !== null && day.until > day.day;
  const max = addDays(day.day, MAX_ABSENCE_DAYS);
  const rangeOk = to > day.day && to <= max;

  const save = async (absent: boolean, last: string) => {
    setBusy(true);
    setError(null);
    let message: string | null = null;
    try {
      const r = await supabase.rpc('training_absence_set', { p_player: playerId, p_from: day.day, p_to: last, p_absent: absent });
      if (r.error) {
        message = isAbsenceMissing(r.error) ? tr('Функция еще не установлена в базе (миграция 0390)')
          : r.error.message.includes('training already started') ? tr('Тренировка уже началась, изменить ответ нельзя.') : errMsg(r.error);
      }
    } catch {
      message = tr('Не удалось сохранить. Проверьте связь и повторите.');
    }
    setBusy(false);
    if (message) return setError(message);
    setOpen(false);
    onChanged();
  };
  const start = () => {
    setMode('day');
    setTo('');
    setError(null);
    if (day.absent && !longer) return void save(false, day.day);
    setOpen(true);
  };
  const pick = mode === 'day' ? day.day : day.absent ? day.until! : to;

  return (
    <>
      <button type="button" className="ks-btn secondary ks-absence-btn" disabled={busy} onClick={start}>
        {day.absent ? tr('Все-таки придем') : tr('Не придем')}
      </button>
      {error && !open && <p className="error" role="alert">{error}</p>}
      {open && (
        <ConfirmSheet
          title={day.absent ? tr('Когда {name} придет?', { name: childName }) : tr('{name}: пропуск тренировки', { name: childName })}
          note={day.absent ? undefined : tr('Тренер увидит это в списке группы. Причину указывать не нужно.')}
          confirmLabel={busy ? tr('Сохраняю…') : day.absent ? tr('Все-таки придем') : tr('Не придем')}
          cancelLabel={tr('Назад')}
          busy={busy}
          confirmDisabled={mode === 'range' && !day.absent && !rangeOk}
          onConfirm={() => void save(!day.absent, pick)}
          onCancel={() => setOpen(false)}
        >
          <div style={{ marginTop: 14 }}>
          <Segmented mode="filter" label={tr('Какие дни')} value={mode} onChange={setMode} items={[
            { value: 'day', label: absenceDate(day.day) },
            { value: 'range', label: day.absent ? tr('Все дни') : tr('До даты') },
          ]} />
          {mode === 'range' && (day.absent
            ? <p className="muted">{tr('Снимем предупреждение с {from} до {to}.', { from: absenceDate(day.day), to: absenceDate(day.until!) })}</p>
            : <input className="ks-input" type="date" aria-label={tr('Последний день пропуска')} min={addDays(day.day, 1)} max={max} value={to} onChange={e => setTo(e.target.value)} />)}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </ConfirmSheet>
      )}
    </>
  );
}
