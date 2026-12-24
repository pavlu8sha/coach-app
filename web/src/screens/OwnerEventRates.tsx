import { maxAmount } from '../lib/currency';
import { useEffect, useRef, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { tr } from '../i18n';

/** Ставка на отдельное событие (0290, Р5–Р7): сумма одному человеку на один матч или тренировку месяца, с причиной. */
export interface EventRate { id: string; amount: number; reason: string }
export interface CalcEvent { source: 'training' | 'match'; source_key: string; staff: string; work_date: string; title: string; status: string; amount: number | null; event_rate: EventRate | null }

const ERR: [string, string][] = [
  ['bad amount', tr('Сумма: больше нуля и не больше 100 000.')],
  ['bad reason', tr('Укажите причину (до 500 символов).')],
  ['period closed', tr('Месяц закрыт: ставку на событие в нем не изменить.')],
  ['not found', tr('Событие не найдено: обновите экран.')],
  ['already voided', tr('Ставка уже отменена: обновите экран.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
export const eventErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));

type Edit = { ev: CalcEvent; mode: 'set' | 'void'; amount: string; reason: string };

export default function OwnerEventRates(props: { month: string; onChanged: (msg: string) => void }) {
  const { month, onChanged } = props;
  const [list, setList] = useState<CalcEvent[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const token = useRef(0);

  const load = async () => {
    const my = ++token.current;
    setErr(null);
    try {
      const r = await supabase.rpc('owner_salary_calc_events', { p_month: month });
      if (my !== token.current) return;
      if (r.error) { setList(null); setErr(eventErr(r.error.message)); } else setList((r.data ?? []) as CalcEvent[]);
    } catch { if (my === token.current) { setList(null); setErr(eventErr('network')); } }
  };
  useEffect(() => { setEdit(null); setList(null); void load(); }, [month]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!edit || busy) return;
    setBusy(true); setFormErr(null);
    try {
      const r = edit.mode === 'set'
        ? await supabase.rpc('owner_pay_rate_event_set', { p_source: edit.ev.source, p_source_key: edit.ev.source_key, p_amount: num(edit.amount), p_reason: edit.reason })
        : await supabase.rpc('owner_pay_rate_event_void', { p_id: edit.ev.event_rate?.id, p_reason: edit.reason });
      if (r.error) { setFormErr(eventErr(r.error.message)); return; }
      const re = edit.mode === 'set' && (r.data as { reaccrued?: boolean } | null)?.reaccrued;
      const msg = edit.mode === 'void' ? tr('Ставка на событие отменена.')
        : re ? tr('Ставка на событие сохранена, начисление пересчитано.') : tr('Ставка на событие сохранена.');
      setEdit(null); void load(); onChanged(msg);
    } catch { setFormErr(eventErr('network')); } finally { setBusy(false); }
  };

  const shown = (list ?? []).filter(e => all || e.source === 'match' || e.event_rate);
  const okAmount = (s: string) => { const n = num(s); return Number.isFinite(n) && n > 0 && n <= maxAmount(); };

  return (
    <>
      <h2 className="ks-list-head"><span>{tr('Ставка на отдельное событие')}</span>{list && <span>{shown.length}</span>}</h2>
      <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Меняет сумму одному человеку только на этом событии, остальные считаются по ставке роли. Если событие уже начислено, начисление пересчитается.')}</p>
      <label className="ks-check" style={{ margin: '4px 0' }}>
        <input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> {tr('Показать и тренировки')}
      </label>
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {!list && !err && <Loading />}
      {list && shown.length === 0 && <p className="ks-muted" role="note">{tr('Событий в этом месяце нет.')}</p>}
      {shown.map(e => (
        <div key={`${e.source}|${e.source_key}`}>
          <ListRow title={e.staff}
            sub={[`${fmtDate(e.work_date)} · ${e.source === 'match' ? e.title : tr('Тренировка: {title}', { title: e.title })}`,
              e.event_rate ? tr('Ставка на событие: {x}, {reason}', { x: gel(e.event_rate.amount), reason: e.event_rate.reason }) : null].filter(Boolean) as string[]}
            end={<span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {e.amount != null && <Pill tone={e.event_rate ? 'primary' : 'neutral'}>{gel(e.amount)}</Pill>}
              <button type="button" className="ks-btn secondary sm" aria-label={tr('Изменить ставку: {staff}, {x}', { staff: e.staff, x: fmtDate(e.work_date) })}
                onClick={() => { setFormErr(null); setEdit({ ev: e, mode: 'set', amount: '', reason: '' }); }}>{tr('Ставка')}</button>
              {e.event_rate && <button type="button" className="ks-btn secondary sm" aria-label={tr('Отменить ставку на событие: {staff}, {x}', { staff: e.staff, x: fmtDate(e.work_date) })}
                onClick={() => { setFormErr(null); setEdit({ ev: e, mode: 'void', amount: '', reason: '' }); }}>{tr('Отменить')}</button>}
            </span>} />
          {edit && edit.ev.source_key === e.source_key && edit.ev.source === e.source && (
            <div style={{ padding: '4px 0 8px' }}>
              {edit.mode === 'set' && (
                <label className="field">{tr('Сумма на это событие, ₾')}
                  <input inputMode="decimal" value={edit.amount} onChange={x => setEdit({ ...edit, amount: x.target.value })} />
                </label>
              )}
              <label className="field">{edit.mode === 'set' ? tr('Причина') : tr('Причина отмены')}
                <input value={edit.reason} maxLength={500} onChange={x => setEdit({ ...edit, reason: x.target.value })} />
              </label>
              {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
              <div className="ks-btns">
                <button type="button" className={edit.mode === 'set' ? 'ks-btn' : 'ks-btn danger'}
                  disabled={busy || !edit.reason.trim() || (edit.mode === 'set' && !okAmount(edit.amount))} onClick={() => void save()}>
                  {busy ? tr('Сохраняю…') : edit.mode === 'set' ? tr('Сохранить ставку') : tr('Подтвердить отмену')}
                </button>
                <button type="button" className="ks-btn secondary" onClick={() => { setEdit(null); setFormErr(null); }}>{tr('Закрыть')}</button>
              </div>
            </div>
          )}
        </div>
      ))}
    </>
  );
}
