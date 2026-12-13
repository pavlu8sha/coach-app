import { useEffect, useState } from 'react';
import { today, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';

const fmt = (iso: string) => iso.split('-').reverse().join('.');

// Для администратора: с какой даты считаются баллы (миграция 0040). Баллы раньше этой даты никому не показываются.
export default function PointsStart() {
  const { ask, dialog: confirmDialog } = useConfirm();
  const [current, setCurrent] = useState<string | null | undefined>(undefined); // undefined — еще не знаем
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => {
    const r = await supabase.rpc('points_start');
    if (r.error) return setMsg({ ok: false, text: r.error.message.includes('Could not find the function') ? tr('Функция еще не установлена в базе (миграция 0040).') : errMsg(r.error) });
    setCurrent((r.data as string | null) ?? null);
  };
  useEffect(() => { void load(); }, []);

  const save = async (d: string | null) => {
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('set_points_start', { d });
    setBusy(false);
   
    if (r.error) return setMsg({ ok: false, text: r.error.message.includes('forbidden') ? tr('Нет прав: дату задает только администратор.') : errMsg(r.error) });
    setMsg({ ok: true, text: d ? tr('Баллы считаются с {x}.', { x: fmt(d) }) : tr('Ограничение снято: видна вся история баллов.') });
    await load();
  };

  const askSave = async () => {
    if (!(await ask({ title: tr('Задать дату старта?'), lines: [[tr('Дата'), fmt(date)]], note: tr('Журнал баллов пересчитается: начисления раньше этой даты закроются, серии начнутся заново, ручные баллы до даты закроются и при снятии даты не вернутся. Записи не удаляются.'), confirmLabel: tr('Задать дату'), danger: true }))) return;
    await save(date);
  };

  return (
    <main className="page">
      <h1>{tr('Старт подсчета баллов')}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>
        {tr('Баллы раньше выбранной даты никто не увидит в приложении: ни родители и дети, ни тренеры, ни вы. Задайте день запуска для родителей, и все начнут с нуля: начисления до этой даты закрываются, серии и рекорды серий начинаются заново, ручные баллы тренеров до даты тоже закрываются. Записи не удаляются. Если снять ограничение, начисления за тренировки, матчи и серии вернутся, а закрытые ручные баллы нет. Пока дата в будущем, тренеры не могут начислять ручные баллы: задавайте ее в день запуска.')}
      </p>
      <div className="ks-card">
        <b>{tr('Сейчас:')} {current === undefined ? tr('загрузка…') : current ? tr('с {x}', { x: fmt(current) }) : tr('ограничения нет, видна вся история')}</b>
      </div>
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
      <label className="field">{tr('Дата старта')}<input type="date" value={date} onChange={e => { setDate(e.target.value); }} /></label>
      <button type="button" className="ks-btn" disabled={!date} onClick={() => void askSave()}>{tr('Задать дату старта')}</button>
      {current && (
        <>
          <div style={{ height: 8 }} />
          <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void save(null)}>{tr('Снять ограничение')}</button>
        </>
      )}
      {confirmDialog}
    </main>
  );
}
