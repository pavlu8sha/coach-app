import { PAYMENT_METHODS } from '../lib/paymentMethods';
import { useEffect, useRef, useState } from 'react';
import { coachError, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useTodayMutations } from '../lib/todayMutationScope';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';
import { useWaive, waivedLine, waiveError } from '../ui/WaiveSheet';
import { completePaymentSnapshot, paymentKnown, paymentOf, readServiceWaives, waiverManageable, waiverOf, type WaivePayment, type WaiveState } from '../lib/serviceWaiveState';

// Оплата за визит (миграция 0200): игрок без абонемента платит за каждое посещение своей группы (20 ₾).
// Визит создается автоматически при отметке «Был»; оплату можно принять сразу или позже (долг остается).
// Не абонемент и не доп. посещение чужой группы (то в блоке GuestVisits).
interface Visit extends WaivePayment { player_id: string; amount: number; players: { full_name: string } | null }
// Приватные причины #723 читаются только через scoped RPC и только для администратора.
const COLS = 'player_id, amount, paid, paid_amount, method, players(full_name)';

const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ₾`;
const errText = (m: string): string => waiveError(m, errBase);
const errBase = (m: string) =>
  m.includes('bad method') ? tr('Выберите способ оплаты: наличные или перевод.') :
  m.includes('forbidden') ? tr('Нет прав на это действие. Оплату снимает администратор.') :
  coachError(m);
/** Событие, которое отправляет экран отметок после сохранения: визиты появляются на сервере по триггеру. */
export const ATTENDANCE_SAVED = 'ks-attendance-saved';

// sourceKey: ключ занятия (#1020: перенесенное или внеплановое); по умолчанию обычное занятие дня
export default function OwnVisits({ gid, date, admin = false, sourceKey, expectedSessionId, verify }: { gid: string; date: string; admin?: boolean; sourceKey?: string; expectedSessionId?: string; verify?: () => PromiseLike<{ data: string | null; error: { message: string } | null }> }) {
  const { isCurrent, mutate } = useTodayMutations();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && isCurrent();
  const saving = useRef(false);
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [waivers, setWaivers] = useState<WaiveState | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const { ask, dialog } = useConfirm();
  const { askWaive, waiveDialog } = useWaive();

  useEffect(() => {
    const h = () => setReload(n => n + 1);
    window.addEventListener(ATTENDANCE_SAVED, h);
    return () => window.removeEventListener(ATTENDANCE_SAVED, h);
  }, []);

  useEffect(() => {
    let active = true;
    setError(null);
    setVisits(null);
    setWaivers(null);
    setSessionId(null);
    void (async () => {
      if (!isCurrent()) return;
      const s = await supabase.from('sessions').select('id').eq('group_id', gid).eq('source_key', sourceKey ?? 'ATT|' + date).maybeSingle();
      if (!active || !isCurrent()) return;
      if (s.error) return setError(errMsg(s.error));
      const id = (s.data as { id: string } | null)?.id ?? null;
      if (expectedSessionId && id !== expectedSessionId) return setError(tr('Занятие изменилось или больше недоступно'));
      if (!id) return setVisits([]);
      const v = await supabase.from('own_visits').select(COLS).eq('session_id', id);
      if (!active || !isCurrent()) return;
      if (v.error) return setError(errMsg(v.error));
      const rows = ((v.data ?? []) as unknown as Visit[]).sort((a, b) => (a.players?.full_name ?? '').localeCompare(b.players?.full_name ?? '', 'ru'));
      const state = rows.length && completePaymentSnapshot(await readServiceWaives('own_visit', [id], admin), id, rows.map(row => row.player_id));
      if (!active || !isCurrent()) return;
      if (state && state.mode === 'error') return setError(errMsg(state.error));
      setSessionId(id);
      setWaivers(state || null);
      setVisits(rows);
    })().catch(() => { if (active && isCurrent()) setError(coachError('')); });
    return () => { active = false; };
  }, [gid, date, sourceKey, expectedSessionId, admin, reload, isCurrent]);

  const run = async (key: string, call: () => PromiseLike<{ error: { message: string } | null }>) => {
    if (!current() || saving.current) return;
    saving.current = true;
    setBusy(key);
    setMsg(null);
    try {
      if (sourceKey) {
        const r = verify ? await verify() : await supabase.from('sessions').select('id').eq('group_id', gid).eq('source_key', sourceKey).maybeSingle().then(x => ({ data: x.data?.id ?? null, error: x.error }));
        if (!current()) return;
        if (r.error || !sessionId || r.data !== sessionId || (expectedSessionId && r.data !== expectedSessionId)) return setMsg({ ok: false, text: tr('Занятие изменилось или больше недоступно') });
      }
      const r = await call();
      if (!current()) return;
      if (r.error) return setMsg({ ok: false, text: errText(r.error.message) });
      setReload(n => n + 1);
    } catch (e) { if (current()) setMsg({ ok: false, text: errMsg(e) }); }
    finally { saving.current = false; if (current()) setBusy(null); }
  };
  const pay = async (v: Visit, mth: string) => {
    if (!(await ask({ title: tr('Принять оплату за визит?'), lines: [[tr('Игрок'), v.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(v.amount))], [tr('Способ'), tr(mth)]], confirmLabel: tr('Принять оплату') }))) return;
    await run(v.player_id + mth, () => mutate('own_visit_set_paid', { s: sessionId, p: v.player_id, is_paid: true, mth }));
  };
  const unpay = async (v: Visit, payment: WaivePayment) => {
    if (!(await ask({ title: tr('Отменить оплату?'), lines: [[tr('Игрок'), v.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(payment.paid_amount ?? v.amount))]], note: tr('Визит снова станет неоплаченным, в кассе появится строка с минусом.'), confirmLabel: tr('Отменить оплату'), danger: true }))) return;
    await run(v.player_id + 'unpay', () => mutate('own_visit_set_paid', { s: sessionId, p: v.player_id, is_paid: false }));
  };

  const waive = async (v: Visit) => {
    const a = await askWaive({ title: tr('Закрыть визит без оплаты?'), lines: [[tr('Игрок'), v.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(v.amount))]] });
    if (!a) return;
    await run(v.player_id + 'waive', () => mutate('own_visit_waive', { s: sessionId, p: v.player_id, reason: a.reason, cmt: a.comment || null }));
  };
  const unwaive = async (v: Visit) => {
    if (!(await ask({ title: tr('Снять закрытие без оплаты?'), lines: [[tr('Игрок'), v.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(v.amount))]], note: tr('Визит снова станет неоплаченным и попадет в долг. Касса не меняется.'), confirmLabel: tr('Снять закрытие') }))) return;
    await run(v.player_id + 'unwaive', () => mutate('own_visit_set_paid', { s: sessionId, p: v.player_id, is_paid: false }));
  };

  if (error !== null) return <div role="alert" className="ks-callout">{tr('Не удалось загрузить оплату за визит: {error}', { error: coachError(error) })} <button type="button" className="ks-link" onClick={() => setReload(n => n + 1)}>{tr('Повторить')}</button></div>;
  if (visits === null || visits.length === 0) return null; // у группы нет игроков «за визит» с отметкой «Был»: блок не нужен
  const known = !!sessionId && paymentKnown(waivers, sessionId);
  const canWaive = admin && !!sessionId && waiverManageable(waivers, sessionId);
  return (
    <section aria-label={tr('Оплата за визит')} style={{ marginTop: 20 }}>
      <h2>{tr('Оплата за визит')}</h2>
      <p className="muted">{tr('Игроки без абонемента платят за каждое посещение. Если не оплатили сейчас, визит остается в долге и виден в «Кассе».')}</p>
      {!known && <p className="muted">{tr('Статус оплаты недоступен')}</p>}
      {visits.map(v => {
        const waived = sessionId ? waiverOf(waivers, sessionId, v.player_id) : undefined;
        const payment = sessionId ? paymentOf(waivers, sessionId, v) : undefined;
        return <div className="ks-mark" key={v.player_id} role="group" aria-label={tr('Визит: {x}', { x: v.players?.full_name ?? '' })} style={{ flexWrap: 'wrap' }}>
          <b>{v.players?.full_name ?? tr('Игрок')}</b>
          <span className="muted">{gel(Number(v.amount))}</span>
          {payment && (waived ? <span className="ks-ok">{tr('Закрыто без оплаты')}</span> : payment.paid ? <span className="ks-ok">{tr('Оплачено')}{payment.method ? ` (${tr(payment.method)})` : ''}</span> : <span className="error">{tr('Не оплачено')}</span>)}
          <span className="ks-actions" style={{ flexWrap: 'wrap', minWidth: 0 }}>
            {payment && !waived && !payment.paid && PAYMENT_METHODS.map(m => (
              <button key={m} type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void pay(v, m)}>{tr(m)}</button>
            ))}
            {canWaive && payment && !payment.paid && !waived && Number(v.amount) > 0 && <button type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void waive(v)}>{tr('Закрыть без оплаты')}</button>}
            {payment && payment.paid && !waived && admin && <button type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void unpay(v, payment)}>{tr('Отменить оплату')}</button>}
            {canWaive && waived && <button type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void unwaive(v)}>{tr('Снять закрытие')}</button>}
          </span>
          {admin && waived?.waived_reason && <span className="muted" style={{ flexBasis: '100%', minWidth: 0, overflowWrap: 'anywhere', fontSize: 13 }}>{waivedLine(waived)}</span>}
        </div>;
      })}
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {dialog}
      {waiveDialog}
    </section>
  );
}
