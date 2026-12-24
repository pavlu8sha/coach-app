import { useEffect, useRef, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { tbilisiToday } from './OwnerExpenses';
import { tr } from '../i18n';

// Экран владельца клуба (#269, шаг 2, этап 2б-1): ставки оплаты тренировки и матча с датой действия.
// Условия: docs/acceptance/owner-finance-269-salary-rates-2026-12-05.md. Данные и право доступа дает сервер (owner_pay_rate*; 0258).
interface Rate { id: string; staff: string; kind: 'training' | 'match' | 'match_trainee' | 'match_operator'; amount: number; valid_from: string; voided: boolean; void_reason: string | null; current: boolean }
interface Form { staff: string; kind: string; amount: string; valid_from: string }

const KINDS: [string, string][] = [['training', tr('Тренировка')], ['match', tr('Матч')], ['match_trainee', tr('Матч: тренер на стажировке')], ['match_operator', tr('Матч: оператор')]];
const kindName = (k: string) => KINDS.find(([v]) => v === k)?.[1] ?? k;
const ERR: [string, string][] = [
  ['bad staff', tr('Укажите имя сотрудника (до 80 символов).')],
  ['bad kind', tr('Выберите вид ставки.')],
  ['bad amount', tr('Сумма: больше нуля и не больше 100 000.')],
  ['bad date', tr('Дата начала указана неверно: не раньше 2020 года и не дальше года вперед.')],
  ['duplicate', tr('На эту дату у сотрудника уже есть такая ставка: задайте другую дату или отмените прежнюю.')],
  ['bad reason', tr('Укажите причину отмены (до 500 символов).')],
  ['already voided', tr('Ставка уже отменена: обновите экран.')],
  ['not found', tr('Ставка не найдена: обновите экран.')],
  ['ambiguous club', tr('У владельца несколько клубов: раздел пока не поддерживает такой случай.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
const rateErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');

export default function OwnerPayRates() {
  const [sel, setSel] = useNavState('opr.staff', '');
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [bump, setBump] = useState(0);
  const [form, setForm] = useState<Form | null>(null);
  const [voidId, setVoidId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const token = useRef(0);
  const reload = () => setBump(b => b + 1);

  useEffect(() => {
    const my = ++token.current; // поздний ответ не затирает свежий
    setErr(null); setDenied(false);
    void (async () => {
      try {
        const [r, n] = await Promise.all([
          supabase.rpc('owner_pay_rates'),
          Promise.resolve(supabase.rpc('owner_salary_staff')).catch(() => ({ data: null, error: { message: 'network' } })),
        ]);
        if (my !== token.current) return;
        if (r.error) { if (isForbidden(r.error)) setDenied(true); else setErr(rateErr(r.error.message)); return; }
        setRates((r.data as Rate[] | null) ?? []); setNames(n.error ? [] : ((n.data as string[] | null) ?? []));
      } catch {
        if (my === token.current) setErr(rateErr('network'));
      }
    })();
  }, [bump]);

  const call = async (name: string, args: Record<string, unknown>, ok: () => void) => {
    setBusy(true);
    try {
      const r = await supabase.rpc(name, args);
      if (r.error) setFormErr(rateErr(r.error.message)); else { ok(); reload(); }
    } catch { setFormErr(rateErr('network')); } finally { setBusy(false); }
  };
  const openForm = () => { setFormErr(null); setVoidId(null); setForm({ staff: sel, kind: 'training', amount: '', valid_from: tbilisiToday() }); };
  const valid = (f: Form) => !!f.staff.trim() && num(f.amount) > 0 && !!f.valid_from;
  const save = () => {
    if (!form || busy || !valid(form)) return;
    void call('owner_pay_rate_add', { p_staff: form.staff, p_kind: form.kind, p_amount: num(form.amount), p_valid_from: form.valid_from }, () => { setSel(clean(form.staff)); setForm(null); setFormErr(null); });
  };
  const doVoid = () => {
    if (!voidId || !reason.trim() || busy) return;
    void call('owner_pay_rate_void', { p_id: voidId, p_reason: reason.trim() }, () => { setVoidId(null); setReason(''); setFormErr(null); });
  };

  const byStaff = new Map<string, Rate[]>();
  for (const r of rates ?? []) byStaff.set(r.staff, [...(byStaff.get(r.staff) ?? []), r]);
  const now = (list: Rate[]) => {
    const cur = KINDS.map(([k]) => list.find(r => r.kind === k && r.current)).filter((r): r is Rate => !!r);
    return cur.length ? cur.map((r, i) => `${i ? kindName(r.kind).toLowerCase() : kindName(r.kind)} ${gel(r.amount)}`).join(' · ') : tr('Сейчас ставки нет');
  };
  const listId = 'opr-staff-names';

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Ставки')}</h1>
      {denied && <p role="alert" className="ks-muted">{tr('Нет доступа к этому разделу.')}</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {!denied && !err && !rates && <Loading />}

      {rates && !denied && (
        <>
          <div className="ks-btns" style={{ marginTop: 8 }}>
            <button type="button" className="ks-btn" onClick={openForm}>{tr('Новая ставка')}</button>
          </div>
          <datalist id={listId}>{names.map(n => <option key={n} value={n} />)}</datalist>
          <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Ставка действует с даты начала и до следующей версии. Для работы берется ставка на дату самой работы. «Матч» — ставка тренера; у тренера на стажировке и оператора свои ставки, без них их матчи не начисляются. Ошибочную версию не правят, а отменяют с причиной. Суммы в лари.')}</p>

          {form && (
            <>
              <h2 className="ks-list-head"><span>{tr('Новая ставка')}</span></h2>
              <label className="field">{tr('Сотрудник')}
                <input list={listId} value={form.staff} maxLength={80} onChange={e => setForm({ ...form, staff: e.target.value })} />
              </label>
              <label className="field">{tr('Вид')}
                <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}>
                  {KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>
              </label>
              <label className="field">{tr('Сумма, ₾')}
                <input inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} />
              </label>
              <label className="field">{tr('Действует с')}
                <input type="date" value={form.valid_from} onChange={e => setForm({ ...form, valid_from: e.target.value })} />
              </label>
              {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn" disabled={busy || !valid(form)} onClick={save}>{busy ? tr('Сохраняю…') : tr('Сохранить ставку')}</button>
                <button type="button" className="ks-btn secondary" onClick={() => { setForm(null); setFormErr(null); }}>{tr('Закрыть')}</button>
              </div>
            </>
          )}

          {voidId && (
            <>
              <h2 className="ks-list-head"><span>{tr('Отмена ставки')}</span></h2>
              <label className="field">{tr('Причина отмены')}
                <input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} />
              </label>
              {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn danger" disabled={busy || !reason.trim()} onClick={doVoid}>{tr('Подтвердить отмену')}</button>
                <button type="button" className="ks-btn secondary" onClick={() => { setVoidId(null); setReason(''); setFormErr(null); }}>{tr('Не отменять')}</button>
              </div>
            </>
          )}

          <h2 className="ks-list-head"><span>{tr('Сотрудники')}</span><span>{byStaff.size}</span></h2>
          {byStaff.size === 0 && <EmptyState icon="box" title={tr('Ставок пока нет')} />}
          {[...byStaff.entries()].map(([staff, list]) => (
            <div key={staff}>
              <ListRow title={staff} selected={sel === staff} sub={[now(list)]} onClick={() => setSel(sel === staff ? '' : staff)} />
              {sel === staff && list.map(r => (
                <div key={r.id}>
                  <ListRow title={tr('{x} с {x2}', { x: kindName(r.kind), x2: fmtDate(r.valid_from) })}
                    sub={[[r.voided ? tr('Отменено') : r.current ? tr('Действует сегодня') : null].filter(Boolean).join(''), r.voided && r.void_reason ? tr('Причина: {void_reason}', { void_reason: r.void_reason }) : null].filter(Boolean) as string[]}
                    end={<Pill tone="neutral">{gel(r.amount)}</Pill>} />
                  {!r.voided && (
                    <div className="ks-btns">
                      <button type="button" className="ks-btn secondary sm" aria-label={tr('Отменить ставку {kind} {x} с {x2}', { kind: kindName(r.kind).toLowerCase(), x: gel(r.amount), x2: fmtDate(r.valid_from) })}
                        onClick={() => { setForm(null); setFormErr(null); setReason(''); setVoidId(r.id); }}>{tr('Отменить ставку')}</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </main>
  );
}
