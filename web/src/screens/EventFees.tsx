import { currencySign } from '../lib/currency';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { useEffect, useRef, useState } from 'react';
import { feeText, parseFee, rsvpError } from '../lib/matchRsvp';
import { coachError, fmtDate, today, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useServerTimeReached } from '../lib/serverClock';
import { useTodayMutations } from '../lib/todayMutationScope';
import { RequestKey, duplicateFeePayNote, feePayError, feePaySig, payFee, type FeePayInput } from '../lib/feePay';
import { ListRow, Pill } from '../ui/components';
import { useClosure } from '../ui/ClosureSheet';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';

interface FeeRow { player_id: string; full_name: string; group_name: string | null; due: number; paid: number }
interface DiscRow { player_id: string; old_amount: number; new_amount: number; reason: string; by_name: string | null; at: string }
interface PayRow { id: string; player_id: string; full_name: string; amount: number; paid_on: string; method: string | null; comment: string | null; cancelled: boolean }

// неразрывный пробел: знак ₾ не переносится на новую строку отдельно от суммы
const money = (n: number) => `${Number(n)}\u00A0${currencySign()}`;

const API = {
  event: { key: 't', fees: 'event_fees', pays: 'event_payments', discount: 'event_discount', cancel: 'event_cancel_payment', setFee: 'event_set_fee', add: null },
  match: { key: 'm', fees: 'match_fees_list', pays: 'match_payments_list', discount: 'match_discount', cancel: 'match_cancel_payment', setFee: 'match_set_fee', add: 'match_fee_add' },
} as const;

// Взносы события или матча (только администратор): сумма, оплата одному или нескольким со способом и датой, скидка, отмена оплаты.
// Для матча участников взноса добавляют из состава (addable): сумма берется из поля «Взнос с игрока».
export default function EventFees({ eventId, reloadKey, onChanged, mode = 'event', addable = [], coach = false, rsvp = false, guest = false, playedIds, cancelled = false }: { cancelled?: boolean; eventId: string; reloadKey: number; onChanged: () => void; mode?: 'event' | 'match'; coach?: boolean; rsvp?: boolean; guest?: boolean; playedIds?: string[]; addable?: { id: string; name: string }[] }) {
  const { isCurrent, mutate } = useTodayMutations();
  const api = API[mode];
  const [fees, setFees] = useState<FeeRow[] | null>(null);
  const [pays, setPays] = useState<PayRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [amt, setAmt] = useState('');
  const [method, setMethod] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [feeInput, setFeeInput] = useState('');
  const [discountFor, setDiscountFor] = useState<string | null>(null);
  const [discount, setDiscount] = useState('');
  const [busy, setBusy] = useState(false);
  const payKey = useRef(new RequestKey());
  const saving = useRef(false); // одна операция «Сохранить взнос» за раз: повторное нажатие во время запроса ничего не отправляет
  // результат сохранения неизвестен и сверка не удалась (#1294): снимок на экране не подтвержден сервером,
  // повторная запись с ним запрещена до успешной загрузки взносов
  const [unverified, setUnverified] = useState(false);
  const unverifiedRef = useRef(false);
  const { ask, dialog: confirmDialog } = useConfirm();
  const { askClosure, closureDialog } = useClosure();
  const [discs, setDiscs] = useState<Record<string, DiscRow>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string; top?: boolean } | null>(null);
  const [n, setN] = useState(0);
  // сумма матча с подтверждением (matches.fee): undefined — не прочитана (тогда блок работает как раньше), null — не задана
  const [matchFee, setMatchFee] = useState<number | null | undefined>(undefined);
  // матч с подтверждением уже начался: сумму после начала задает только администратор через match_fee_set_started (0234)
  // «матч начался» по часам сервера, как в match_fee_set_started (#887, 0358): экран не ждет часы сервера,
  // пересчитывает, когда разница часов придет, в момент начала и при возврате в приложение
  const [pubStartsAt, setPubStartsAt] = useState<string | null>(null);
  const started = useServerTimeReached(pubStartsAt);
  const [lateFee, setLateFee] = useState('');
  // чтение matches не удалось (или строки нет): статус «начался» неизвестен, это не «матч еще не начался»
  const [readFailed, setReadFailed] = useState(false);
  const [guestStatus, setGuestStatus] = useState<{ id: string; amount: number | null; canAssign: boolean } | null>(null);
  const [guestFailed, setGuestFailed] = useState(false);
  useEffect(() => {
    if (!guest) return;
    let alive = true;
    setGuestStatus(null);
    setGuestFailed(false);
    void Promise.resolve(supabase.rpc('match_guest_fee_status', { m: eventId })).then(r => {
      if (!alive) return;
      const row = r.data as { amount: number | null; can_assign: boolean } | null;
      if (r.error || !row) setGuestFailed(true);
      else setGuestStatus({ id: eventId, amount: row.amount, canAssign: row.can_assign });
    }).catch(() => { if (alive) setGuestFailed(true); });
    return () => { alive = false; };
  }, [guest, eventId, reloadKey, n]);


  useEffect(() => {
    void (async () => {
      const [f, p] = await Promise.all([supabase.rpc(api.fees, { [api.key]: eventId }), supabase.rpc(api.pays, { [api.key]: eventId })]);
      if (f.error) return setError(errMsg(f.error));
      // сумма матча читается до публикации взносов: иначе короткое время виден ручной ввод суммы (второй путь задания)
      if (rsvp && mode === 'match') {
        const mf = await supabase.from('matches').select('fee, starts_at, lifecycle_status').eq('id', eventId).maybeSingle();
        const row = mf.data as { fee?: number | string | null; starts_at?: string | null; lifecycle_status?: string | null } | null;
        setMatchFee(mf.error || !row ? undefined : row.fee == null ? null : Number(row.fee));
        setReadFailed(Boolean(mf.error || !row));
        setPubStartsAt(row && !mf.error && row.lifecycle_status === 'published' && row.starts_at ? row.starts_at : null);
      }
      setFees(((f.data ?? []) as FeeRow[]).map(x => ({ ...x, due: Number(x.due), paid: Number(x.paid) })));
      if (unverifiedRef.current) { unverifiedRef.current = false; setUnverified(false); setMsg(null); }
      setPays(p.error ? [] : ((p.data ?? []) as PayRow[]).map(x => ({ ...x, amount: Number(x.amount) })));
      // причина и автор последней скидки (#422): только администратору; сбой не мешает экрану взносов
      if (!coach) {
        const d = await supabase.rpc('fee_discounts', { k: mode, ref: eventId });
        setDiscs(d.error ? {} : Object.fromEntries(((d.data ?? []) as DiscRow[]).map(x => [x.player_id, { ...x, old_amount: Number(x.old_amount), new_amount: Number(x.new_amount) }])));
      }
    })().catch(e => {
      // повтор загрузки после неподтвержденного сохранения (#1294): обрыв оставляет экран и блокировку «Сохранить» как есть
      if (!unverifiedRef.current) throw e;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, reloadKey, n, mode]);

  const run = async <R extends { error: { message: string } | null }>(p: PromiseLike<R>, ok: string | ((r: R) => string), after?: () => void, err: (m: string) => string = coachError) => {
    if (!isCurrent()) return;
    setBusy(true);
    setMsg(null);
    const r = await p;
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: err(r.error.message) });
    setMsg({ ok: true, text: typeof ok === 'function' ? ok(r) : ok });
    after?.();
    setN(x => x + 1);
    onChanged();
  };

  if (error) return <p className="error">{tr('Взносы: {x}', { x: coachError(error) })}</p>;
  if (!fees) return null;
  // отмененное событие: долгов нет (взносы не начисляются), принять оплату и менять суммы нельзя; видны только принятые платежи (возврат делается вручную)
  if (cancelled) {
    const paidRows = fees.filter(f => f.paid > 0);
    return (
      <section>
        <h2 className="ks-sub">{tr('Взносы')}</h2>
        <p className="muted" style={{ marginBottom: 8 }}>{tr('Турнир отменен: долги по взносам не начисляются.')}{paidRows.length > 0 ? tr(' Принятые платежи сохранены, возврат делается вручную.') : ''}</p>
        {paidRows.map(f => <ListRow key={f.player_id} avatar={f.full_name} title={f.full_name} sub={[tr('Оплачено {x}', { x: money(f.paid) })]} end={<Pill tone="neutral">{tr('Нужен возврат')}</Pill>} />)}
      </section>
    );
  }
  const debt = fees.reduce((s, f) => s + Math.max(0, f.due - f.paid), 0);
  // взнос только с игравших (0233): пока игравшие отмечены, «оплатили из N» считается от них; оплатившие неигравшие показаны отдельно
  const played = mode === 'match' && playedIds && playedIds.length > 0 ? new Set(playedIds) : null;
  // N считается по составу игравших, а не по существующим строкам взноса: игравший без строки взноса остается неоплатившим (P2 ревью #884)
  const playedTotal = played ? played.size : 0;
  const paidPlayed = played ? fees.filter(f => played.has(f.player_id) && f.due > 0 && f.due - f.paid <= 0).length : 0;
  const notPlayedPaid = played ? fees.filter(f => !played.has(f.player_id) && f.paid > 0) : [];
  const toggle = (id: string) => setSel(s => { const c = new Set(s); if (c.has(id)) c.delete(id); else c.add(id); return c; });
  const locked = rsvp && mode === 'match' && matchFee !== undefined; // сумму задает раздел «Состав и ответы»
  const FEE_HINT = tr('Укажите взнос в разделе «Состав и ответы» → «Изменить данные матча».');
  // когда игравшие отмечены, во взнос добавляются только они: неигравших кнопка не возвращает (0233)
  const missing = addable.filter(a => !fees.some(f => f.player_id === a.id) && (!played || played.has(a.id)));
  const addAll = async () => {
    if (!isCurrent()) return;
    // у матча с подтверждением сумму берем заново: ее могли сменить в «Состав и ответы», пока этот блок открыт
    let cur = matchFee;
    if (locked) {
      const mf = await supabase.from('matches').select('fee').eq('id', eventId).maybeSingle();
      if (!isCurrent()) return;
      const row = mf.data as { fee?: number | string | null } | null;
      if (!mf.error && row) { cur = row.fee == null ? null : Number(row.fee); setMatchFee(cur); }
    }
    // поле могло остаться пустым после перезагрузки экрана: берем сумму, уже назначенную другим игрокам
    if (locked && !(cur && cur > 0)) return setMsg({ ok: false, top: true, text: FEE_HINT });
    const amount = locked ? Number(cur) : feeInput !== '' ? Number(feeInput) : fees.length ? fees[0].due : NaN;
    if (!(amount >= 0)) return setMsg({ ok: false, top: true, text: tr('Укажите взнос с игрока в поле выше.') });
    void run(mutate('match_fee_add', { m: eventId, ids: missing.map(a => a.id), amt: amount }),
      r => Number(r.data ?? 0) === 0 ? tr('Новых взносов не назначено.') : tr('Игроки добавлены во взнос.'));
  };
  const saveFee = () => {
    if (!isCurrent()) return;
    const amount = Number(feeInput);
    if (feeInput === '' || !(amount >= 0)) return setMsg({ ok: false, top: true, text: tr('Укажите взнос с игрока.') });
    if (!api.add) return void run(mutate(api.setFee, { [api.key]: eventId, amt: amount }), tr('Взнос обновлен (у тех, кому не делали скидку и кто не платил).'));
    // у матча взнос хранится у каждого игрока: добавление новых и новая сумма остальным идут одной транзакцией (#700, 0337)
    if (fees.length === 0 && missing.length === 0) return setMsg({ ok: false, text: tr('В составе матча нет игроков: взнос назначается игрокам состава.') });
    if (saving.current || unverifiedRef.current) return;
    saving.current = true;
    const ids = missing.map(a => a.id);
    // снимок экрана: сервер сверяет его под блокировкой и не перезаписывает чужие свежие изменения (скидку, удаление)
    const expected = Object.fromEntries(fees.map(f => [f.player_id, f.due]));
    void (async () => {
      setBusy(true);
      setMsg(null);
      let outcome: 'ok' | 'conflict' | 'unknown' | { error: string } = 'unknown';
      try {
        const r = await mutate('match_fee_save', { m: eventId, ids, amt: amount, p_expected: expected });
        outcome = !r.error ? 'ok' : r.error.code === '40001' ? 'conflict' : { error: coachError(r.error.message) };
      } catch { /* ответ потерян: сервер мог сохранить. Сначала читаем, вслепую не повторяем */ }
      try {
        if (!isCurrent()) return;
        // после любого исхода сначала фактическое состояние с сервера
        const f = await supabase.rpc(api.fees, { [api.key]: eventId });
        if (!isCurrent()) return;
        if (f.error || !Array.isArray(f.data)) throw new Error('fees unavailable');
        const rows = (f.data as FeeRow[]).map(x => ({ ...x, due: Number(x.due), paid: Number(x.paid) }));
        const applied = ids.every(id => rows.some(x => x.player_id === id)) && rows.every(x => x.paid > 0 || x.due === amount);
        setMsg(outcome === 'ok' ? { ok: true, text: tr('Взнос сохранен.') }
          : outcome === 'conflict' ? { ok: false, text: tr('Взносы изменились. Загружены актуальные данные. Проверьте и сохраните снова.') }
          : outcome !== 'unknown' ? { ok: false, text: outcome.error }
          : applied ? { ok: true, text: tr('Взнос совпадает с сохраненным на сервере.') }
          : { ok: false, text: tr('Сохранение не подтверждено. Взносы загружены с сервера, можно сохранить снова.') });
        setFees(rows);
        setN(x => x + 1);
      } catch {
        if (outcome === 'ok') setMsg({ ok: false, text: tr('Взнос сохранен, но список не обновился. Обновите экран.') });
        else {
          // состояние сервера не подтверждено: «Сохранить» недоступна, пока взносы не загрузятся заново (запись сама не повторяется)
          unverifiedRef.current = true;
          setUnverified(true);
          setMsg({ ok: false, top: true, text: tr('Не удалось проверить сохранение. Обновите экран, прежде чем сохранять снова.') });
        }
      } finally {
        saving.current = false;
        setBusy(false);
      }
    })();
  };
  const setLate = async () => {
    const parsed = parseFee(lateFee);
    if ('error' in parsed) return setMsg({ ok: false, top: true, text: parsed.error });
    const amount = parsed.value;
    if (amount == null || amount <= 0) return setMsg({ ok: false, top: true, text: tr('Укажите взнос с игрока больше нуля.') });
    if (!(await ask({ title: tr('Назначить взнос игравшим?'), lines: [[tr('Взнос с игрока'), money(amount)]], note: tr('Взнос получат игроки, отмеченные «Играл». Остальные взнос не получат. Уже оплаченные и со скидкой не меняются.'), confirmLabel: tr('Назначить') }))) return;
    setBusy(true);
    setMsg(null);
    const r = await mutate('match_fee_set_started', { m: eventId, p_fee: amount });
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) {
      const m = r.error.message;
      return setMsg({ ok: false, top: true, text: /match_fee_set_started/.test(m) && /(does not exist|schema cache|not find)/i.test(m) ? tr('Миграция 0234 еще не применена.') : /match not started/.test(m) ? tr('Матч еще не начался: сумма меняется в «Состав и ответы».') : /bad fee/.test(m) ? rsvpError(m) : coachError(m) });
    }
    const got = Number((r as { data?: unknown }).data ?? 0);
    setMsg({ ok: true, top: true, text: got > 0 ? tr('Взнос назначен игравшим: {got}.', { got }) : tr('Взнос сохранен. Новых игроков для взноса нет: отметьте «Играл» и повторите.') });
    setLateFee('');
    setMatchFee(amount);
    setN(x => x + 1);
  };
  const pay = () => {
    if (!isCurrent()) return;
    if (sel.size === 0) return setMsg({ ok: false, text: tr('Отметьте игроков, которые платят.') });
    if (!method) return setMsg({ ok: false, text: tr('Выберите способ оплаты.') });
    if (amt !== '' && !(Number(amt) > 0)) return setMsg({ ok: false, text: tr('Сумма должна быть больше нуля.') });
    // Ключ запроса (#877, 0282): повтор того же действия после ошибки или обрыва связи уходит с тем же ключом, второй платеж не создается
    const input: FeePayInput = { kind: mode, target: eventId, ids: [...sel], amt: amt === '' ? null : Number(amt), d: date, mth: method, cmt: note };
    const req = payKey.current.for(feePaySig(input));
    void run(payFee(input, req, mutate), r => r.duplicate ? duplicateFeePayNote() : tr('Оплата записана.'), () => { payKey.current.clear(); setSel(new Set()); setAmt(''); setNote(''); }, m => feePayError(m, coachError));
  };

  // Скидка: причина обязательна, прежняя сумма, автор и дата сохраняются в базе (#422)
  const applyDiscount = async (f: FeeRow) => {
    const paidUp = f.due - f.paid <= 0;
    const a = await askClosure({
      title: paidUp ? tr('Изменить сумму взноса') : tr('Скидка на взнос'),
      lines: [[tr('Игрок'), f.full_name], [tr('Было'), money(f.due)], [tr('Станет'), money(Number(discount))]],
      reasonOnly: true,
      confirmLabel: paidUp ? tr('Изменить сумму') : tr('Применить скидку'),
      note: tr('Прежняя сумма, причина и автор сохранятся. Оплаты и касса не меняются.'),
    });
    if (!a) return;
    void run(mutate(api.discount, { [api.key]: eventId, pid: f.player_id, due: Number(discount), why: a.reason }), tr('Сумма к оплате изменена.'), () => setDiscountFor(null));
  };

  // Освободить от взноса турнира или чемпионата: игрок остается в заявке, к оплате 0 ₾; причина, прежняя сумма и автор в журнале скидок.
  // Только пока по игроку нет оплат (после оплаты возврат оформляется отдельно).
  const waive = async (f: FeeRow) => {
    const a = await askClosure({
      title: tr('Освободить от взноса?'),
      lines: [[tr('Игрок'), f.full_name], [tr('Было'), money(f.due)], [tr('Станет'), money(0)]],
      reasonOnly: true,
      confirmLabel: tr('Освободить'),
      note: tr('Игрок остается в заявке без долга. Прежняя сумма, причина и автор сохранятся.'),
    });
    if (!a) return;
    void run(mutate(api.discount, { [api.key]: eventId, pid: f.player_id, due: 0, why: a.reason }), tr('Игрок освобожден от взноса.'), () => setDiscountFor(null));
  };

  // Убрать из взноса матча неоплаченного игрока (например, не сыграл): только администратор, пока по игроку нет ни одной оплаты (match_fee_remove)
  const removeFee = async (f: FeeRow) => {
    if (!(await ask({ title: tr('Убрать из взноса?'), lines: [[tr('Игрок'), f.full_name], [tr('К оплате'), money(f.due)]], note: tr('Игрок больше не будет должен взнос за этот матч. Оплат по нему нет.'), confirmLabel: tr('Убрать'), danger: true }))) return;
    void run(mutate('match_fee_remove', { m: eventId, pid: f.player_id }), tr('Игрок убран из взноса.'));
  };

  const cancelPay = async (p: PayRow) => {
    if (!(await ask({ title: tr('Отменить оплату?'), lines: [[tr('Игрок'), p.full_name], [tr('Сумма'), money(p.amount)], [tr('Дата'), fmtDate(p.paid_on)]], note: tr('Оплата будет отменена. Запись останется в истории.'), confirmLabel: tr('Отменить оплату'), danger: true }))) return;
    void run(mutate(api.cancel, { payid: p.id }), tr('Оплата отменена.'));
  };

  return (
    <section>
      <h2 className="ks-sub">{tr('Взносы')}</h2>
      <p className="muted" style={{ marginBottom: 8 }}>{tr('Не оплачено всего: {x}', { x: money(debt) })}</p>
      {played && fees.length > 0 && (
        <p className="muted" style={{ marginBottom: 8 }}>
          {tr('Оплатили {a} из {b} игравших', { a: paidPlayed, b: playedTotal })}{notPlayedPaid.length > 0 ? tr('. Оплатили, но не играли: {notPlayedPaidN}', { notPlayedPaidN: notPlayedPaid.length }) : ''}
        </p>
      )}
      {guest ? (
        <>
          {guestStatus?.id === eventId && (
            <p className="muted">{guestStatus.amount == null ? tr('Гостевой взнос не задан.') : tr('Гостевой взнос: {x}', { x: money(guestStatus.amount) })}</p>
          )}
          {guestFailed && <p role="alert">{tr('Не удалось загрузить гостевой взнос.')} <button type="button" className="ks-btn secondary" onClick={() => setN(x => x + 1)}>{tr('Повторить')}</button></p>}
          {guestStatus?.id === eventId && guestStatus.canAssign && (
            <>
              <label className="ks-label" htmlFor="ef-fee">{tr('Гостевой взнос за матч, ₾')}</label>
              <div className="ks-line">
                <input id="ef-fee" className="ks-input" inputMode="decimal" value={feeInput} onChange={e => setFeeInput(e.target.value)} />
                <button type="button" className="ks-btn secondary" disabled={busy || !/^\d+(?:[.,]\d{1,2})?$/.test(feeInput.trim()) || Number(feeInput.replace(',', '.')) <= 0}
                  onClick={() => void run(mutate('match_guest_fee_assign', { m: eventId, p_guest_fee: Number(feeInput.replace(',', '.')) }),
                    r => tr('Новых гостевых взносов: {n}.', { n: Number(r.data ?? 0) }), () => setFeeInput(''))}>{tr('Назначить')}</button>
              </div>
              <p className="muted">{tr('Действующие взносы не изменятся.')}</p>
            </>
          )}
        </>
      ) : locked ? (
        <p style={{ marginBottom: 8 }}>
          {matchFee && matchFee > 0 ? tr('Взнос с игрока: {x}', { x: feeText(matchFee) }) : tr('Взнос не задан.')}
          <span className="muted" style={{ display: 'block', fontSize: 13 }}>{!coach && started ? tr('Матч уже начался: сумму задает администратор ниже.') : matchFee && matchFee > 0 ? tr('Сумма меняется в разделе «Состав и ответы» → «Изменить данные матча».') : FEE_HINT}</span>
          {!coach && started && (
            <>
              <label className="ks-label" htmlFor="ef-late-fee" style={{ marginTop: 8 }}>{matchFee && matchFee > 0 ? tr('Изменить взнос с игрока, ₾') : tr('Взнос с игрока, ₾')}</label>
              <span className="ks-line" style={{ display: 'flex' }}>
                <input id="ef-late-fee" className="ks-input" inputMode="decimal" value={lateFee} onChange={e => setLateFee(e.target.value)} placeholder={tr('Сумма')} />
                <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={busy || lateFee === ''} onClick={() => void setLate()}>{tr('Назначить игравшим')}</button>
              </span>
              <span className="muted" style={{ display: 'block', fontSize: 13 }}>{tr('Матч уже начался: взнос получают только игроки, отмеченные «Играл».')}</span>
            </>
          )}
          {fees.some(f => f.due !== Number(matchFee ?? 0)) && <span className="muted" style={{ display: 'block', fontSize: 13 }}>{tr('У части игроков сумма отличается от суммы матча (скидка, ручная сумма или взнос, созданный до этой правки). Менять ее можно только кнопкой «Скидка» у игрока.')}</span>}
        </p>
      ) : (
        <>
          <label className="ks-label" htmlFor="ef-fee">{tr('Взнос с игрока, ₾')}</label>
          <div className="ks-line">
            <input id="ef-fee" className="ks-input" inputMode="decimal" value={feeInput} onChange={e => setFeeInput(e.target.value.replace(/[^\d.]/g, '').slice(0, 7))} placeholder={tr('Сумма')} />
            <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={busy || unverified || feeInput === ''} onClick={saveFee}>{tr('Сохранить')}</button>
          </div>
        </>
      )}
      {readFailed && (
        <p className="error" role="alert">
          {tr('Не удалось проверить состояние матча, поэтому кнопка «Назначить игравшим» недоступна. Если матч уже начался, повторите загрузку.')}{' '}
          <button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 36 }} disabled={busy} onClick={() => setN(x => x + 1)}>{tr('Повторить загрузку')}</button>
        </p>
      )}
      {msg?.top && (
        <p className={msg.ok ? 'ks-ok' : 'error'} role={unverified ? 'alert' : undefined}>
          {msg.text}
          {unverified && <>{' '}<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 36 }} disabled={busy} onClick={() => setN(x => x + 1)}>{tr('Повторить загрузку')}</button></>}
        </p>
      )}
      {!guest && api.add && missing.length > 0 && (
        <button type="button" className="ks-btn secondary" style={{ marginBottom: 8 }} disabled={busy} onClick={() => void addAll()}>{tr('Добавить игроков состава во взнос, в том числе до игры ({n})', { n: missing.length })}</button>
      )}
      {!guest && fees.length === 0 && api.add && <p className="muted">{locked ? tr('Взнос за этот матч пока никому не назначен. Игроки получат его при публикации или кнопкой выше, когда сумма задана в «Состав и ответы».') : tr('Взнос за этот матч пока никому не назначен. Укажите сумму и добавьте игроков состава.')}</p>}
      {fees.map(f => {
        const left = f.due - f.paid;
        return (
          <div key={f.player_id}>
            <ListRow
              avatar={f.full_name}
              title={f.full_name}
              sub={[tr('К оплате {x} · оплачено {x2}', { x: money(f.due), x2: money(f.paid) }), ...(discs[f.player_id] ? [tr('{x}: было {x2}, стало {x3} · {reason} · {x4}', { x: left <= 0 ? tr('Сумма изменена') : tr('Скидка'), x2: money(discs[f.player_id].old_amount), x3: money(discs[f.player_id].new_amount), reason: discs[f.player_id].reason, x4: [discs[f.player_id].by_name, fmtDate(discs[f.player_id].at.slice(0, 10))].filter(Boolean).join(', ') })] : [])]}
              end={played && !played.has(f.player_id) && f.paid > 0 ? <Pill tone="neutral">{tr('Не играл, оплатил {x}', { x: money(f.paid) })}</Pill> : f.due === 0 ? <Pill tone="neutral">{tr('Без взноса')}</Pill> : left <= 0 ? <Pill tone="success">{tr('Оплачен')}</Pill> : <Pill tone="danger">{tr('Долг {x}', { x: money(left) })}</Pill>}
            />
            {/* «Изменить сумму» нужна и у полностью оплаченного взноса (оплата из импорта, играл часть турнира): сумма к оплате меняется, оплаты нет */}
            {(left > 0 || (!coach && f.due > 0)) && <div className="ks-line" style={{ marginBottom: 8 }}>
              {left > 0 && (
                <label className="ks-check">
                  <input type="checkbox" checked={sel.has(f.player_id)} onChange={() => toggle(f.player_id)} aria-label={tr('Платит: {full_name}', { full_name: f.full_name })} />
                  <span>{tr('Платит')}</span>
                </label>
              )}
              {left > 0 && !coach && api.add && f.paid === 0 && !pays.some(x => x.player_id === f.player_id) && <button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 36 }} aria-label={tr('Убрать из взноса: {full_name}', { full_name: f.full_name })} onClick={() => void removeFee(f)}>{tr('Убрать')}</button>}
              {mode === 'event' && !coach && !cancelled && f.due > 0 && f.paid === 0 && !pays.some(x => x.player_id === f.player_id) && <button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 36 }} aria-label={tr('Освободить от взноса: {full_name}', { full_name: f.full_name })} onClick={() => void waive(f)}>{tr('Освободить')}</button>}
              {!coach && f.due > 0 && <button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 36 }} aria-label={tr('{x}: {full_name}', { x: left <= 0 ? tr('Изменить сумму') : tr('Скидка'), full_name: f.full_name })} onClick={() => { setDiscountFor(discountFor === f.player_id ? null : f.player_id); setDiscount(String(f.due)); }}>{left <= 0 ? tr('Изменить сумму') : tr('Скидка')}</button>}
            </div>}
            {!coach && discountFor === f.player_id && (
              <div className="ks-line" style={{ marginBottom: 8 }}>
                <input className="ks-input" inputMode="decimal" aria-label={tr('Сумма к оплате')} value={discount} onChange={e => setDiscount(e.target.value.replace(/[^\d.]/g, '').slice(0, 7))} />
                <button type="button" className="ks-btn" style={{ width: 'auto' }} disabled={busy || discount === ''} onClick={() => void applyDiscount(f)}>{tr('Применить')}</button>
              </div>
            )}
          </div>
        );
      })}
      <h2 className="ks-sub">{tr('Принять оплату')}</h2>
      <div className="ks-actions" style={{ marginBottom: 8 }}>
        <button type="button" className="ks-btn secondary sm" disabled={fees.every(f => f.due - f.paid <= 0)} onClick={() => setSel(new Set(fees.filter(f => f.due - f.paid > 0).map(f => f.player_id)))}>{tr('Выбрать всех должников')}</button>
        <button type="button" className="ks-btn secondary sm" disabled={sel.size === 0} onClick={() => setSel(new Set())}>{tr('Снять выбор')}</button>
      </div>
      <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>{tr('Отметьте «Платит» у нужных игроков. Если сумму не указать, запишется остаток каждого.')}</p>
      <label className="ks-label" htmlFor="ef-amt">{tr('Сумма с каждого, ₾ (необязательно)')}</label>
      <input id="ef-amt" className="ks-input" inputMode="decimal" value={amt} onChange={e => setAmt(e.target.value.replace(/[^\d.]/g, '').slice(0, 7))} placeholder={tr('Остаток')} />
      <label className="ks-label" htmlFor="ef-method">{tr('Способ')}</label>
      <select id="ef-method" className="ks-select" value={method} onChange={e => setMethod(e.target.value)}>
        <option value="">{tr('Выберите способ')}</option>
        <PaymentMethodOptions />
      </select>
      <label className="ks-label" htmlFor="ef-date">{tr('Дата')}</label>
      <input id="ef-date" className="ks-input" type="date" value={date} onChange={e => setDate(e.target.value)} />
      <label className="ks-label" htmlFor="ef-note">{tr('Комментарий')}</label>
      <input id="ef-note" className="ks-input" value={note} onChange={e => setNote(e.target.value)} maxLength={120} />
      <button type="button" className="ks-btn" disabled={busy || sel.size === 0} onClick={pay}>{tr('Записать оплату')}{sel.size ? ` (${sel.size})` : ''}</button>
      {msg && !msg.top && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
      {pays.length > 0 && (
        <>
          <h2 className="ks-sub">{tr('Платежи')}</h2>
          {pays.map(p => (
            <ListRow
              key={p.id}
              title={`${p.full_name} · ${money(p.amount)}`}
              sub={[`${fmtDate(p.paid_on)}${p.method ? ' · ' + tr(p.method) : ''}${p.comment ? ' · ' + p.comment : ''}`]}
              end={!coach && p.amount > 0 && !p.cancelled ? <button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 36 }} aria-label={tr('Отменить оплату: {full_name}', { full_name: p.full_name })} disabled={busy} onClick={() => void cancelPay(p)}>{tr('Отменить')}</button> : p.cancelled ? <Pill tone="neutral">{tr('Отменен')}</Pill> : undefined}
            />
          ))}
        </>
      )}
      {confirmDialog}
      {closureDialog}
    </section>
  );
}
