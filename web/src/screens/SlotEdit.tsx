import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useConfirm } from '../ui/ConfirmSheet';
import { errMsg } from '../lib/coach';
import { tr } from '../i18n';
import { canonicalLocation } from '../lib/branches';
import { splitCoaches, trainerLabel, useTrainerOptions, type TrainerOption } from '../lib/trainerOptions';
import TrainerNamesError from '../ui/TrainerNamesError';

export interface SlotForm { id?: string; weekday: number; starts_at: string; ends_at: string | null; location: string | null; kind: string; coaches: string | null }

const DAYS = ['', tr('Понедельник'), tr('Вторник'), tr('Среда'), tr('Четверг'), tr('Пятница'), tr('Суббота'), tr('Воскресенье')];
const hm = (t: string | null) => (t ? t.slice(0, 5) : '');

// Форма тренировки в расписании группы (для администратора). Права проверяет база (политика weekly_schedule_admin).
// trainers: список уже загружен экраном «Расписание», форма открывается сразу целиком; без него форма загружает список сама.
export default function SlotEdit({ groupId, initial, trainers, onDone, onCancel }: { groupId: string; initial: SlotForm; trainers?: ReturnType<typeof useTrainerOptions>; onDone: () => void; onCancel: () => void }) {
  const { ask, dialog: confirmDialog } = useConfirm();
  const [f, setF] = useState<SlotForm>({ ...initial, starts_at: hm(initial.starts_at), ends_at: hm(initial.ends_at) || null, location: initial.location ? canonicalLocation(initial.location) : null });
  const own = useTrainerOptions(!trainers);
  const names = trainers ?? own;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (q: PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true);
    setError(null);
    const r = await q;
    setBusy(false);
    if (r.error) return setError(errMsg(r.error));
    onDone();
  };

  const save = () => {
    if (!f.starts_at) return setError(tr('Укажите время начала.'));
    if (f.ends_at && f.ends_at <= f.starts_at) return setError(tr('Окончание должно быть позже начала.'));
    const row = { weekday: f.weekday, starts_at: f.starts_at, ends_at: f.ends_at || null, location: canonicalLocation(f.location ?? '') || null, kind: f.kind.trim() || 'Групповая', coaches: f.coaches?.trim() || null };
    void run(initial.id ? supabase.from('weekly_schedule').update(row).eq('id', initial.id) : supabase.from('weekly_schedule').insert({ ...row, group_id: groupId }));
  };

  const remove = async () => {
    if (!initial.id) return;
    if (!(await ask({ title: tr('Удалить тренировку из расписания?'), note: tr('Слот пропадет из расписания группы. Отменить нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    void run(supabase.from('weekly_schedule').delete().eq('id', initial.id));
  };

  return (
    <div className="ks-card" style={{ marginTop: 8 }}>
      <label className="field">
        {tr('День недели')}
        <select value={f.weekday} onChange={e => setF({ ...f, weekday: Number(e.target.value) })}>
          {DAYS.slice(1).map((d, i) => (
            <option key={d} value={i + 1}>
              {d}
            </option>
          ))}
        </select>
      </label>
      <div className="two">
        <label className="field">
          {tr('Начало')}
          <input type="time" value={f.starts_at} onChange={e => setF({ ...f, starts_at: e.target.value })} />
        </label>
        <label className="field">
          {tr('Конец')}
          <input type="time" value={f.ends_at ?? ''} onChange={e => setF({ ...f, ends_at: e.target.value || null })} />
        </label>
      </div>
      <label className="field">
        {tr('Место')}
        <input value={f.location ?? ''} onChange={e => setF({ ...f, location: e.target.value })} />
      </label>
      <label className="field">
        {tr('Тип')}
        <input value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })} placeholder={tr('Групповая')} />
      </label>
      {names.error && <TrainerNamesError text={names.error} onRetry={names.retry} />}
      {names.options === null ? (
        <label className="field">
          {tr('Тренеры')}
          <input value={f.coaches ?? ''} onChange={e => setF({ ...f, coaches: e.target.value })} />
        </label>
      ) : (
        <CoachPick value={f.coaches} groupId={groupId} options={names.options} onChange={coaches => setF({ ...f, coaches })} />
      )}
      {error && <p className="error">{error}</p>}
      <div className="ks-btns">
        <button className="ks-btn" disabled={busy} onClick={save}>
          {tr('Сохранить')}
        </button>
        <button className="ks-btn secondary" disabled={busy} onClick={onCancel}>
          {tr('Отмена')}
        </button>
        {initial.id && (
          <button className="ks-btn danger" disabled={busy} onClick={remove}>
            {tr('Удалить')}
          </button>
        )}
      </div>
      {confirmDialog}
    </div>
  );
}

// Тренеры группы стоят первыми, остальные доступны ниже. Имя, которого нет в списке (архив, старая запись), остается, пока его не снимут.
function CoachPick({ value, groupId, options, onChange }: { value: string | null; groupId: string; options: TrainerOption[] | undefined; onChange: (v: string | null) => void }) {
  const [kept] = useState(() => splitCoaches(value));
  const picked = splitCoaches(value);
  const own = (options ?? []).filter(o => o.groups.includes(groupId)).map(o => o.name);
  const all = [...new Set([...own, ...kept, ...(options ?? []).map(o => o.name)])];
  return (
    <div role="group" aria-label={tr('Тренеры')} style={{ marginBottom: 12 }}>
      <p className="ks-label">{tr('Тренеры')}</p>
      <div className="ks-actions" style={{ flexWrap: 'wrap' }}>
        {all.map(n => {
          const on = picked.includes(n);
          return (
            <button type="button" key={n} className={on ? 'ks-btn sm' : 'ks-btn secondary sm'} aria-pressed={on}
              onClick={() => onChange((on ? picked.filter(x => x !== n) : [...picked, n]).join(', ') || null)}>{trainerLabel(n, options)}</button>
          );
        })}
      </div>
      {options && all.length === 0 && <p className="muted">{tr('Тренеров пока нет. Добавьте карточку: Еще → Тренеры → Реестр.')}</p>}
    </div>
  );
}
