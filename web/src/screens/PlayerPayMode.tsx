import { currencySign } from '../lib/currency';
import { useEffect, useRef, useState } from 'react';
import { coachError, errMsg, fmtDate, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { loadPayMode, type PayMode } from '../lib/payMode';
import { tr } from '../i18n';
import { playerMemoSlot, usePlayerMemoViewActive, type PlayerCardMemoScope } from '../lib/playerCardMemo';

// Тип оплаты игрока в карточке (миграция 0200): «Абонемент» или «Платит за визит» (20 ₾ за каждое посещение, без долга по абонементу).
// Меняет администратор (player_set_pay_mode). Старые оплаты в абонемент остаются как есть. Итог за месяц: только факт, без сравнения «выгоды».
// С 0206 в число визитов входят доп. посещения чужих групп (guest_visits, условия: docs/PAY_PER_VISIT_VISITS_ACCEPTANCE.md); без миграции поля нет и строка прежняя.
// С 0229 возврат на абонемент принимает дату (pay_mode_until): месяцы до нее остаются «за визит», месяц возврата уже абонементный.
type Mode = PayMode;
/** Первое число следующего месяца (дата возврата по умолчанию). */
const nextMonthFirst = () => { const [y, m] = today().split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); };
interface Month { visits: number; guest_visits?: number; accrued: number; paid: number; subscription_price: number | null }
const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
const MONTHS = [tr('январь'), tr('февраль'), tr('март'), tr('апрель'), tr('май'), tr('июнь'), tr('июль'), tr('август'), tr('сентябрь'), tr('октябрь'), tr('ноябрь'), tr('декабрь')];

const payModeMemo = playerMemoSlot<{ mode: Mode | null; month: Month | null; period: string }>();
type Props = { playerId: string; memoScope?: PlayerCardMemoScope; playerClubId?: string | null };

export default function PlayerPayMode(props: Props) {
  return <PlayerPayModeInner key={`${props.memoScope?.epoch ?? 0}:${props.playerId}:${props.playerClubId ?? ''}`} {...props} />;
}

function PlayerPayModeInner({ playerId, memoScope, playerClubId }: Props) {
  const m1 = today().slice(0, 8) + '01';
  const activeView = usePlayerMemoViewActive(memoScope);
  const canMemo = memoScope?.allows(playerClubId) ?? false;
  const [initial] = useState(() => canMemo ? memoScope?.read(payModeMemo, playerId) : undefined);
  const [mode, setMode] = useState<Mode | null>(initial?.mode ?? null);
  const [summary, setSummary] = useState(initial?.period === m1 ? initial : undefined);
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(today());
  const [returnDate, setReturnDate] = useState(nextMonthFirst());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const month = summary?.period === m1 ? summary.month : null;

  useEffect(() => {
    let live = true;
    const request = generation.current;
    const active = () => live && activeView() && request === generation.current;
    if (active()) void (async () => {
      const md = await loadPayMode(playerId);
      if (!active()) return;
      const needsReport = md && (md.pay_mode === 'per_visit' || (md.pay_mode_until && md.pay_mode_until > today()));
      const cached = canMemo ? memoScope?.read(payModeMemo, playerId) : undefined;
      const warm = needsReport && cached?.period === m1 && cached.mode
        && cached.mode.pay_mode === md.pay_mode && cached.mode.pay_mode_from === md.pay_mode_from
        && (cached.mode.pay_mode_until ?? null) === (md.pay_mode_until ?? null) ? cached.month : null;
      const publish = (month: Month | null) => {
        const value = { mode: md, month, period: m1 };
        setSummary(value);
        if (canMemo) memoScope?.write(payModeMemo, playerId, value);
      };
      setLoadError(false); setMode(md); publish(warm);
      if (!needsReport) return;
      let month: Month | null = null;
      try {
        const report = await supabase.rpc('player_visit_month', { p: playerId, m: m1 });
        if (!report.error && report.data) month = report.data as Month;
      } catch { /* The optional report does not change the confirmed mode. */ }
      if (active()) publish(month);
    })().catch(() => {
      if (!active()) return;
      memoScope?.forget(playerId);
      setLoadError(true); setMode(null); setSummary(undefined);
    });
    return () => { live = false; };
  }, [playerId, reload, m1, activeView, memoScope, canMemo]);

  const save = async (next: 'subscription' | 'per_visit') => {
    if (!activeView() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await supabase.rpc('player_set_pay_mode', { p: playerId, mode: next, from_d: next === 'per_visit' ? date : returnDate });
      if (!activeView()) return;
      if (r.error) { setError(r.error.message.includes('date in the future') ? tr('Дата не может быть в будущем.') : coachError(r.error.message)); return; }
      generation.current++;
      memoScope?.forget(playerId);
      setSummary(undefined); setEditing(false);
      setReload(n => n + 1);
    } catch (e) {
      if (activeView()) setError(errMsg(e));
    } finally {
      if (activeView()) setBusy(false);
    }
  };

  if (memoScope && !memoScope.active()) return null;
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
