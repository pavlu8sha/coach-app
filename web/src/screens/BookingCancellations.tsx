import { currencySign } from '../lib/currency';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { useCallback, useEffect, useState } from 'react';
import { coachError, fmtDate, hm } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { Loading } from './Message';
import { tr } from '../i18n';

interface Row {
  id: string; kind: 'individual' | 'goalkeeper' | 'extra'; session_id: string; starts_at: string; label: string | null; amount: number | string;
  status: 'cancelled' | 'awaiting' | 'kept' | 'transferred' | 'refunded'; cancelled_at: string; decided_at: string | null; note: string | null;
  players: { full_name: string } | null;
}
interface Target { kind: string; session_id: string; starts_at: string; label: string | null; amount: number | string }

const KIND: Record<Row['kind'], string> = { individual: tr('Индивидуальная'), goalkeeper: tr('Вратарская'), extra: tr('Дополнительная') };
const STATUS: Record<Row['status'], string> = { cancelled: tr('Отменена'), awaiting: tr('Ждет решения'), kept: tr('Оплата у клуба'), transferred: tr('Оплата перенесена'), refunded: tr('Возврат') };
const gel = (n: number | string) => `${Number(n)} ${currencySign()}`;
const when = (r: Row) => `${fmtDate(r.starts_at.slice(0, 10))} ${hm(r.starts_at.slice(11, 16))}`;

const errText = (m: string) =>
  m.includes('already decided') ? tr('Решение по этой записи уже принято.')
  : m.includes('amount mismatch') ? tr('Сумма на выбранном занятии другая: перенос невозможен, выберите «Оставить клубу» или «Вернуть».')
  : m.includes('target booking not found') ? tr('Выбранная запись не найдена или уже оплачена.')
  : m.includes('session already started') ? tr('Занятие уже началось.')
  : m.includes('bad method') ? tr('Выберите способ: наличные или перевод.')
  : coachError(m);

// Отмененные родителем записи и решения по оплате (миграция 0145, Issue #274): оставить клубу, перенести на другое занятие, вернуть.
export default function BookingCancellations() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [method, setMethod] = useState('');
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [target, setTarget] = useState('');
  const { ask, dialog } = useConfirm();

  const load = useCallback(async () => {
    const r = await supabase.from('booking_cancellations').select('id, kind, session_id, starts_at, label, amount, status, cancelled_at, decided_at, note, players(full_name)').order('cancelled_at', { ascending: false }).limit(200);
    if (r.error) return setError(errText(r.error.message));
    setRows((r.data ?? []) as unknown as Row[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const choose = async (r: Row) => {
    setOpen(open === r.id ? null : r.id);
    setTargets(null);
    setTarget('');
    setMsg(null);
    if (open === r.id) return;
    const t = await supabase.rpc('booking_transfer_targets', { c: r.id });
    setTargets(t.error ? [] : ((t.data ?? []) as Target[]));
  };

  const run = async (r: Row, fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    setBusy(r.id);
    setMsg(null);
    const res = await fn();
    setBusy(null);
    if (res.error) return setMsg({ ok: false, text: errText(res.error.message) });
    setMsg({ ok: true, text: ok });
    setOpen(null);
    await load();
  };

  const keep = async (r: Row) => {
    if (!(await ask({ title: tr('Оставить оплату клубу?'), lines: [[tr('Игрок'), r.players?.full_name ?? tr('Игрок')], [tr('Занятие'), when(r)], [tr('Сумма'), gel(r.amount)]], note: tr('Оплата останется за клубом, в кассе ничего не изменится.'), confirmLabel: tr('Оставить клубу') }))) return;
    await run(r, () => supabase.rpc('booking_cancel_keep', { c: r.id }), tr('Оплата оставлена клубу.'));
  };
  const refund = async (r: Row) => {
    if (!(await ask({ title: tr('Оформить возврат?'), lines: [[tr('Игрок'), r.players?.full_name ?? tr('Игрок')], [tr('Занятие'), when(r)], [tr('Сумма'), gel(r.amount)], [tr('Способ'), tr(method)]], note: tr('В кассовом отчете появится строка возврата со знаком минус. Исходная оплата не меняется.'), confirmLabel: tr('Оформить возврат'), danger: true }))) return;
    await run(r, () => supabase.rpc('booking_cancel_refund', { c: r.id, mth: method }), tr('Возврат оформлен.'));
  };
  const transfer = async (r: Row) => {
    const t = (targets ?? []).find(x => x.session_id === target);
    if (!t) return;
    if (!(await ask({ title: tr('Перенести оплату?'), lines: [[tr('Игрок'), r.players?.full_name ?? tr('Игрок')], [tr('С занятия'), when(r)], [tr('На занятие'), `${fmtDate(t.starts_at.slice(0, 10))} ${hm(t.starts_at.slice(11, 16))}`], [tr('Сумма'), gel(r.amount)]], note: tr('Запись на выбранное занятие станет оплаченной. Новых денег в кассе не появится.'), confirmLabel: tr('Перенести') }))) return;
    await run(r, () => supabase.rpc('booking_cancel_transfer', { c: r.id, tk: t.kind, ts: t.session_id }), tr('Оплата перенесена.'));
  };

  if (error) return <p className="error">{error}</p>;
  if (!rows) return <Loading />;
  const waiting = rows.filter(r => r.status === 'awaiting');
  const rest = rows.filter(r => r.status !== 'awaiting');
  return (
    <>
      {msg && <p className={msg.ok ? 'muted' : 'error'} role={msg.ok ? undefined : 'alert'}>{msg.text}</p>}
      <h3>{tr('Ждут решения по оплате')}</h3>
      {waiting.length === 0 ? <EmptyState icon="box" title={tr('Решений не требуется')} text={tr('Оплаченные записи, отмененные родителями или клубом, появятся здесь.')} /> : waiting.map(r => (
        <div className="ks-card" key={r.id}>
          <ListRow title={r.players?.full_name ?? tr('Игрок')} sub={[`${KIND[r.kind]} · ${when(r)}`, r.label ?? '']} end={<Pill tone="warning" dot>{gel(r.amount)}</Pill>} onClick={() => void choose(r)} />
          {open === r.id && (
            <div style={{ marginTop: 8 }}>
              <button type="button" className="ks-btn secondary" disabled={busy === r.id} onClick={() => void keep(r)}>{tr('Оставить клубу')}</button>
              <label className="field" style={{ marginTop: 8 }}>{tr('Способ возврата')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label>
              <button type="button" className="ks-btn secondary" disabled={busy === r.id || !method} onClick={() => void refund(r)}>{tr('Вернуть')}</button>
              <label className="field" style={{ marginTop: 8 }}>{tr('Перенести на занятие')}
                <select value={target} onChange={e => setTarget(e.target.value)} disabled={!targets || targets.length === 0}>
                  <option value="">{targets === null ? tr('Загрузка…') : targets.length === 0 ? tr('Нет подходящих записей') : tr('Выберите занятие')}</option>
                  {(targets ?? []).map(t => <option key={t.session_id} value={t.session_id}>{`${fmtDate(t.starts_at.slice(0, 10))} ${hm(t.starts_at.slice(11, 16))} · ${KIND[t.kind as Row['kind']] ?? t.kind}`}</option>)}
                </select>
              </label>
              <p className="ks-muted" style={{ fontSize: 13 }}>{tr('Перенос возможен на неоплаченную запись ребенка на ту же сумму: сначала запишите его на нужное занятие.')}</p>
              <button type="button" className="ks-btn secondary" disabled={busy === r.id || !target} onClick={() => void transfer(r)}>{tr('Перенести')}</button>
            </div>
          )}
        </div>
      ))}
      <h3>{tr('История отмен')}</h3>
      {rest.length === 0 ? <p className="muted">{tr('Пока пусто.')}</p> : rest.map(r => (
        <ListRow key={r.id} title={r.players?.full_name ?? tr('Игрок')} sub={[`${KIND[r.kind]} · ${when(r)}`, r.note ?? '']} end={<Pill tone={r.status === 'cancelled' ? 'neutral' : 'success'}>{STATUS[r.status]}{Number(r.amount) > 0 ? ` · ${gel(r.amount)}` : ''}</Pill>} />
      ))}
      {dialog}
    </>
  );
}
