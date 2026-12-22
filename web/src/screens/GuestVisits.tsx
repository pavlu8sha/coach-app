import { PAYMENT_METHODS } from '../lib/paymentMethods';
import { useEffect, useRef, useState } from 'react';
import { coachError, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useTodayMutations } from '../lib/todayMutationScope';
import { useConfirm } from '../ui/ConfirmSheet';
import { useClosure } from '../ui/ClosureSheet';
import { SearchInput } from '../ui/components';
import { tr } from '../i18n';

// Доп. посещения (миграция 0178, раньше «Разовые посещения»): игрок другой группы пришел на эту тренировку. Не отметка группы и не абонемент:
// баллы начисляются автоматически, оплата идет отдельной строкой кассы и в долг по абонементу не входит.
interface Guest { player_id: string; amount: number; paid: boolean; paid_amount: number | null; method: string | null; players: { full_name: string; groups: { name: string } | null } | null }
interface Found { id: string; full_name: string; groups: { name: string } | null }

const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ₾`;
const errText = (m: string) =>
  m.includes('same group') ? tr('Игрок из этой же группы: его отмечают в списке группы.') :
  m.includes('player not active') ? tr('Игрок сейчас не занимается.') :
  m.includes('visit paid') ? tr('Сначала снимите оплату.') :
  m.includes('discount needs reason') ? tr('Укажите причину (не короче 3 символов).') :
  m.includes('invalid setting visit.fee') ? tr('В настройках неверная сумма разового посещения (visit.fee).') :
  m.includes('bad method') ? tr('Выберите способ оплаты: наличные или перевод.') :
  m.includes('forbidden') ? tr('Нет прав на это действие. Оплату снимает администратор.') :
  coachError(m);

type Opened = { data: unknown; error: { message: string } | null };
// sourceKey и open (#1020): гости перенесенного или внепланового занятия; по умолчанию обычное занятие дня
export default function GuestVisits({ gid, date, admin = false, sourceKey, expectedSessionId, open }: { gid: string; date: string; admin?: boolean; sourceKey?: string; expectedSessionId?: string; open?: (active?: () => boolean) => PromiseLike<Opened> }) {
  const { isCurrent, mutate } = useTodayMutations();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const active = () => mounted.current && isCurrent();
  const saving = useRef(false);
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const { ask, dialog } = useConfirm();
  const { askClosure, closureDialog } = useClosure();

  useEffect(() => {
    let live = true;
    const current = () => live && active();
    setError(null);
    setGuests(null);
    setSessionId(null);
    void (async () => {
      if (!current()) return;
      const s = await supabase.from('sessions').select('id').eq('group_id', gid).eq('source_key', sourceKey ?? 'ATT|' + date).maybeSingle();
      if (!current()) return;
      if (s.error) return setError(errMsg(s.error));
      const id = (s.data as { id: string } | null)?.id ?? null;
      if (expectedSessionId && id !== expectedSessionId) return setError(tr('Занятие изменилось или больше недоступно'));
      setSessionId(id);
      if (!id) return setGuests([]);
      const g = await supabase.from('session_guests')
        .select('player_id, amount, paid, paid_amount, method, players(full_name, groups(name))')
        .eq('session_id', id);
      if (!current()) return;
      if (g.error) return setError(errMsg(g.error));
      setGuests(((g.data ?? []) as unknown as Guest[]).sort((a, b) => (a.players?.full_name ?? '').localeCompare(b.players?.full_name ?? '', 'ru')));
    })().catch(() => { if (current()) setError(coachError('')); });
    return () => { live = false; };
  }, [gid, date, sourceKey, expectedSessionId, reload, isCurrent]);

  // Поиск игрока другой группы (тренер видит всех игроков клуба)
  useEffect(() => {
    const needle = q.trim();
    if (needle.length < 2) return setFound([]);
    let live = true;
    void (async () => {
      if (!isCurrent()) return;
      const r = await supabase.from('players').select('id, full_name, groups(name)').eq('status', 'active').neq('group_id', gid).ilike('full_name', `%${needle}%`).order('full_name').limit(8);
      if (live && isCurrent() && !r.error) setFound((r.data ?? []) as unknown as Found[]);
    })();
    return () => { live = false; };
  }, [q, gid, isCurrent]);

  const verify = async (id: string | null) => {
    if (!sourceKey) return active();
    if (!id || (expectedSessionId && id !== expectedSessionId) || !active()) return false;
    const s = await supabase.from('sessions').select('id').eq('group_id', gid).eq('source_key', sourceKey).maybeSingle();
    return active() && !s.error && s.data?.id === id;
  };
  const run = async (key: string, call: () => PromiseLike<{ error: { message: string } | null }>, ok?: string, sid = sessionId, ownedLock = false) => {
    if (!active() || (!ownedLock && saving.current)) return false;
    if (!ownedLock) saving.current = true;
    setBusy(key);
    setMsg(null);
    try {
      if (!(await verify(sid))) { if (active()) setMsg({ ok: false, text: tr('Занятие изменилось или больше недоступно') }); return false; }
      if (!active()) return false;
      const r = await call();
      if (!active()) return false;
      if (r.error) { setMsg({ ok: false, text: errText(r.error.message) }); return false; }
      if (ok) setMsg({ ok: true, text: ok });
      setReload(n => n + 1);
      return true;
    } catch (e) { if (active()) setMsg({ ok: false, text: errMsg(e) }); return false; }
    finally { if (!ownedLock) saving.current = false; if (active()) setBusy(null); }
  };

  const add = async (p: Found) => {
    if (!active() || saving.current) return;
    saving.current = true;
    setBusy('add-' + p.id);
    setMsg(null);
    try {
      let sid = sessionId;
      if (!sid) {
        const o = open ? await open(active) : await mutate('open_session', { g: gid, d: date }, active);
        if (!active()) return;
        if (o.error || typeof o.data !== 'string') return setMsg({ ok: false, text: o.error ? coachError(o.error.message) : coachError('') });
        sid = o.data;
        setSessionId(sid);
      }
      if (await run('add-' + p.id, () => mutate('session_guest_add', { s: sid, p: p.id }), tr('{full_name} добавлен как гость. Баллы начислены автоматически.', { full_name: p.full_name }), sid, true)) { setQ(''); setFound([]); }
    } catch (e) { if (active()) setMsg({ ok: false, text: errMsg(e) }); }
    finally { saving.current = false; if (active()) setBusy(null); }
  };
  const pay = async (g: Guest, mth: string) => {
    const name = g.players?.full_name ?? tr('Игрок');
    if (!(await ask({ title: tr('Принять оплату?'), lines: [[tr('Игрок'), name], [tr('Сумма'), gel(Number(g.amount))], [tr('Способ'), tr(mth)]], confirmLabel: tr('Принять оплату') }))) return;
    await run(g.player_id + mth, () => mutate('session_guest_set_paid', { s: sessionId, p: g.player_id, is_paid: true, mth }));
  };
  const unpay = async (g: Guest) => {
    if (!(await ask({ title: tr('Отменить оплату?'), lines: [[tr('Игрок'), g.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(g.paid_amount ?? g.amount))]], note: tr('Посещение снова станет неоплаченным, в кассе появится строка с минусом.'), confirmLabel: tr('Отменить оплату'), danger: true }))) return;
    await run(g.player_id + 'unpay', () => mutate('session_guest_set_paid', { s: sessionId, p: g.player_id, is_paid: false }));
  };
  // Закрытие без оплаты (0221): только администратор, причина обязательна; платежа нет, paid_amount = 0
  const closeFree = async (g: Guest) => {
    const a = await askClosure({
      title: tr('Закрыть без оплаты'),
      lines: [[tr('Игрок'), g.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(g.amount))]],
      reasonOnly: true,
      confirmLabel: tr('Закрыть без оплаты'),
    });
    if (!a) return;
    await run(g.player_id + 'free', () => mutate('session_guest_discount', { s: sessionId, p: g.player_id, due: 0, why: a.reason }), tr('Посещение закрыто без оплаты.'));
  };
  const reopen = async (g: Guest) => {
    if (!(await ask({ title: tr('Вернуть в долг?'), lines: [[tr('Игрок'), g.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(g.amount))]], note: tr('Посещение снова станет неоплаченным. Платежа не было, в кассе ничего не изменится.'), confirmLabel: tr('Вернуть в долг'), danger: true }))) return;
    await run(g.player_id + 'reopen', () => mutate('session_guest_set_paid', { s: sessionId, p: g.player_id, is_paid: false }));
  };
  const remove = async (g: Guest) => {
    if (!(await ask({ title: tr('Убрать гостя?'), lines: [[tr('Игрок'), g.players?.full_name ?? tr('Игрок')]], note: tr('Начисленные за это посещение баллы будут сняты.'), confirmLabel: tr('Убрать'), danger: true }))) return;
    await run(g.player_id + 'rm', () => mutate('session_guest_remove', { s: sessionId, p: g.player_id }));
  };

  if (error) return <p className="error">{tr('Не удалось загрузить доп. посещения: {error}', { error })}</p>;
  const have = new Set((guests ?? []).map(g => g.player_id));
  return (
    <section aria-label={tr('Доп. посещения')} style={{ marginTop: 20 }}>
      <h2>{tr('Доп. посещения')}</h2>
      <p className="muted">{tr('Игрок из другой группы пришел на эту тренировку. Баллы начисляются как за обычную тренировку, оплата записывается отдельно и в долг по абонементу не входит.')}</p>
      {guests === null ? <p className="muted">{tr('Загрузка…')}</p> : guests.map(g => {
        const free = g.paid && g.paid_amount !== null && Number(g.paid_amount) === 0;
        return (
        <div className="ks-mark ks-mark-guest" key={g.player_id} role="group" aria-label={tr('Гость: {x}', { x: g.players?.full_name ?? '' })}>
          <b>{g.players?.full_name ?? tr('Игрок')}</b>
          <span className="muted">{g.players?.groups?.name ?? tr('без группы')}{free ? '' : ` · ${gel(Number(g.amount))}`}</span>
          {free ? <span className="muted">{tr('Закрыто без оплаты')}</span> : g.paid ? <span className="ks-ok">{tr('Оплачено')}{g.method ? ` (${tr(g.method)})` : ''}</span> : <span className="error">{tr('Не оплачено')}</span>}
          <span className="ks-actions">
            {!g.paid && PAYMENT_METHODS.map(m => (
              <button key={m} type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void pay(g, m)}>{tr(m)}</button>
            ))}
            {!g.paid && admin && <button type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void closeFree(g)}>{tr('Без оплаты')}</button>}
            {!g.paid && <button type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void remove(g)}>{tr('Убрать')}</button>}
            {g.paid && admin && !free && <button type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void unpay(g)}>{tr('Отменить оплату')}</button>}
            {free && admin && <button type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void reopen(g)}>{tr('Вернуть в долг')}</button>}
          </span>
        </div>
        );
      })}
      <SearchInput label={tr('Добавить гостя')} placeholder={tr('Имя игрока другой группы')} value={q} onChange={setQ} />
      {found.filter(p => !have.has(p.id)).map(p => (
        <div className="ks-mark" key={p.id}>
          <b>{p.full_name}</b>
          <span className="muted">{p.groups?.name ?? tr('без группы')}</span>
          <button type="button" className="ks-btn secondary sm" disabled={busy !== null} onClick={() => void add(p)}>{tr('Добавить')}</button>
        </div>
      ))}
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {dialog}
      {closureDialog}
    </section>
  );
}
