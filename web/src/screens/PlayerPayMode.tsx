import { useEffect, useState } from 'react';
import { coachError, fmtDate, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { loadPayMode, type PayMode } from '../lib/payMode';
import { tr } from '../i18n';

// Тип оплаты игрока в карточке (миграция 0200): «Абонемент» или «Платит за визит» (20 ₾ за каждое посещение, без долга по абонементу).
// Меняет администратор (player_set_pay_mode). Старые оплаты в абонемент остаются как есть. Итог за месяц: только факт, без сравнения «выгоды».
// С 0206 в число визитов входят доп. посещения чужих групп (guest_visits, условия: docs/PAY_PER_VISIT_VISITS_ACCEPTANCE.md); без миграции поля нет и строка прежняя.
// С 0229 возврат на абонемент принимает дату (pay_mode_until): месяцы до нее остаются «за визит», месяц возврата уже абонементный.
type Mode = PayMode;
/** Первое число следующего месяца (дата возврата по умолчанию). */
const nextMonthFirst = () => { const [y, m] = today().split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); };
interface Month { visits: number; guest_visits?: number; accrued: number; paid: number; subscription_price: number | null }
const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ₾`;
const MONTHS = [tr('январь'), tr('февраль'), tr('март'), tr('апрель'), tr('май'), tr('июнь'), tr('июль'), tr('август'), tr('сентябрь'), tr('октябрь'), tr('ноябрь'), tr('декабрь')];

// Запомненный тип оплаты (запись 18.12.2026): при возврате на карточку панель видна в первом кадре и не сдвигает страницу
const payModeMemo = new Map<string, { mode: Mode | null; month: Month | null }>();
/** Забыть запомненные типы оплаты (выход из аккаунта и тесты: через resetPlayerCardMemo). */
export function resetPayModeMemo(): void { payModeMemo.clear(); }

export default function PlayerPayMode({ playerId }: { playerId: string }) {
  const [mode, setMode] = useState<Mode | null>(() => payModeMemo.get(playerId)?.mode ?? null);
  const [month, setMonth] = useState<Month | null>(() => payModeMemo.get(playerId)?.month ?? null);
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(today());
  const [returnDate, setReturnDate] = useState(nextMonthFirst());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const m1 = today().slice(0, 8) + '01';

  useEffect(() => {
    let alive = true; // ответ устаревшей загрузки (другой игрок, «Повторить», смена типа) состояние не перезаписывает
    void (async () => {
      // без миграции 0200 колонок нет: панель просто не показывается
      let md: Mode | null;
      try { md = await loadPayMode(playerId); } catch { if (alive) { setLoadError(true); setMode(null); } return; }
      if (!alive) return;
      setLoadError(false);
      if (!md) { payModeMemo.set(playerId, { mode: null, month: null }); return setMode(null); }
      setMode(md);
      if (md.pay_mode === 'per_visit' || (md.pay_mode_until && md.pay_mode_until > today())) {
        const s = await supabase.rpc('player_visit_month', { p: playerId, m: m1 });
        if (alive && !s.error && s.data) setMonth(s.data as Month);
        payModeMemo.set(playerId, { mode: md, month: !s.error && s.data ? (s.data as Month) : payModeMemo.get(playerId)?.month ?? null });
      } else { setMonth(null); payModeMemo.set(playerId, { mode: md, month: null }); }
    })();
    return () => { alive = false; };
  }, [playerId, reload, m1]);

  const save = async (next: 'subscription' | 'per_visit') => {
    setBusy(true);
    setError(null);
    const r = await supabase.rpc('player_set_pay_mode', { p: playerId, mode: next, from_d: next === 'per_visit' ? date : returnDate });
    setBusy(false);
    if (r.error) return setError(r.error.message.includes('date in the future') ? tr('Дата не может быть в будущем.') : coachError(r.error.message));
    setEditing(false);
    setReload(n => n + 1);
  };

  if (loadError) return <p className="error" role="alert">{tr('Не удалось загрузить тип оплаты.')} <button type="button" className="ks-btn secondary" onClick={() => setReload(n => n + 1)}>{tr('Повторить')}</button></p>;
  if (!mode) return null;
  const per = mode.pay_mode === 'per_visit';
  const until = mode.pay_mode_until ?? null;
  const scheduled = !per && !!until && until > today(); // возврат назначен на будущую дату: пока еще «за визит»
  const perNow = per || scheduled;
  const mi = Number(today().slice(5, 7)) - 1;
  return (
    <section aria-label={tr('Тип оплаты')} style={{ margin: '8px 0 12px' }}>
      <p style={{ margin: '0 0 8px' }}>
        <b>{perNow ? tr('Платит за визит') : tr('Абонемент')}</b>
        {per && mode.pay_mode_from && <span className="muted"> {tr('· с {x}', { x: fmtDate(mode.pay_mode_from) })}</span>}
        {scheduled && until && <span className="muted"> {tr('· абонемент с {x}', { x: fmtDate(until) })}</span>}
        {!perNow && until && mode.pay_mode_from && <span className="muted">{tr(' · с {x} (до этого за визит с {y})', { x: fmtDate(until), y: fmtDate(mode.pay_mode_from) })}</span>}
      </p>
      {perNow && month && (
        <p className="muted" style={{ margin: '0 0 8px' }}>
          {tr('{month}: визитов {n}', { month: MONTHS[mi], n: month.visits })}{Number(month.guest_visits) > 0 ? tr(' (из них доп. посещений {guest_visits})', { guest_visits: month.guest_visits }) : ''}{tr(', начислено {a}, оплачено {p}.', { a: gel(Number(month.accrued)), p: gel(Number(month.paid)) })}
          {month.subscription_price != null && tr(' Абонемент в этом месяце: {x}.', { x: gel(Number(month.subscription_price)) })}
        </p>
      )}
      {!editing && (
        <button type="button" className="ks-btn secondary" onClick={() => { setEditing(true); setDate(mode.pay_mode_from ?? today()); setReturnDate(scheduled && until ? until : nextMonthFirst()); setError(null); }}>
          {perNow ? tr('Изменить тип оплаты') : tr('Сменить на «Платит за визит»')}
        </button>
      )}
      {editing && (
        <div className="ks-card" aria-label={tr('Смена типа оплаты')}>
          <p className="muted">{tr('Старые оплаты в абонемент остаются как есть. Игрок «за визит» не попадает в «Должники»: каждый визит с отметкой «Был» копится как долг до оплаты.')}</p>
          <label className="ks-label" htmlFor="pm-date">{tr('Платит за визит с')}</label>
          <input id="pm-date" className="ks-input" type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} />
          {perNow && (
            <>
              <label className="ks-label" htmlFor="pm-return">{tr('Вернуть абонемент с')}</label>
              <input id="pm-return" className="ks-input" type="date" value={returnDate} onChange={e => setReturnDate(e.target.value)} />
              <p className="muted">{tr('Месяц этой даты целиком абонементный, месяцы до него остаются «за визит». Неоплаченные визиты остаются долгом.')}</p>
            </>
          )}
          <div className="two" style={{ alignItems: 'stretch', marginTop: 8 }}>
            <button type="button" className="ks-btn" disabled={busy || !date} onClick={() => void save('per_visit')}>{tr('Платит за визит')}</button>
            {perNow && <button type="button" className="ks-btn secondary" disabled={busy || !returnDate} onClick={() => void save('subscription')}>{tr('Вернуть абонемент')}</button>}
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setEditing(false)}>{tr('Отмена')}</button>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
