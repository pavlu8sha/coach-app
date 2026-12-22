import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { PAYMENT_METHODS, isPaymentMethod, CASH, TRANSFER } from '../lib/paymentMethods';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, coachError, fmtDate, today, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { CashActorChanged, cashActorChangedText, useCashAuthorization } from '../lib/cashMutationScope';
import { reversePayment, changePaymentMethod, finishDiscount } from '../lib/cashOperations';
import { settledStorageWarning } from '../lib/paymentRetry';
import { usePaymentIntakeBranch } from '../ui/PaymentIntakeBranch';
import { paymentError, DUPLICATE_PAYMENT_NOTE } from '../lib/paymentAdd';
import { duplicateFeePayNote, feePayError, newFeeKey } from '../lib/feePay';
import { clubEventErr } from '../lib/clubEvents';
import { EmptyState, ListRow, Pill, SearchInput } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { useClosure } from '../ui/ClosureSheet';
import { MoreMenu } from '../ui/MoreMenu';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { campPaymentDuplicateNote, campPaymentError } from '../lib/campPay';
import { useClubSettings } from '../lib/clubSettings';
import { nextMonthDueFor } from '../lib/nextMonth';
import { loadDues, dueSubtotal, dayOf, r2, SECTIONS, type Due, type Pl } from '../lib/cashDues';
import { loadCashDay } from '../lib/loadCashDay';
import type { CashDay } from '../lib/cashDay';
import { gel } from './MonthPayments';
import { useNavState } from '../nav';
import { tr } from '../i18n';

const JUMPS = [
  { label: 'Абонемент', section: 'Абонемент' }, { label: 'Экипировка', section: 'Экипировка' },
  { label: 'Индивидуальные', section: 'Индивидуальные и вратари' }, { label: 'Дополнительные', section: 'Дополнительные тренировки' },
  { label: 'Сборы', section: 'Сборы' }, { label: 'Матчи', section: 'Взносы матчей' }, { label: 'События', section: 'Взносы событий' }, { label: 'Мероприятия', section: 'Мероприятия' },
  { label: 'Доп. посещения', section: 'Доп. посещения' }, { label: 'За визит', section: 'Оплата за визит' },
];
const errText = (m: string) => (m.includes('paid above total') ? tr('Оплата больше суммы заказа.') : m.includes('bad amount') ? tr('Сумма указана неверно.') : feePayError(m, coachError));

// «Прием оплат»: найти игрока, увидеть все, что к оплате, и принять платеж одним шагом (миграции 0023, 0034–0037).
export default function CashDesk() {
  // Выбранный игрок, поиск, день и способ оплаты возвращаются при смене вкладок. Введенные суммы (черновики) не сохраняются.
  const [q, setQ] = useNavState('cd.q', '');
  const [found, setFound] = useState<Pl[]>([]);
  const [player, setPlayer] = useNavState<Pl | null>('cd.player', null);
  const [day, setDay] = useNavState('cd.day', today());
  const { current: cashCurrent, start: cashStart, capture: cashCapture } = useCashAuthorization(day);
  const [payMethod, setPayMethod] = useNavState('cd.method', '');
  const [reload, setReload] = useState(0);
  const [dayReport, setDayReport] = useState<{ day: string; reload: number; player: Pl | null; owner: typeof cashCapture; report: CashDay } | null>(null);
  // A report belongs to this actor, date, and read revision, even before passive cleanup.
  const reportCurrent = dayReport?.day === day && dayReport.reload === reload && dayReport.player === player && dayReport.owner === cashCapture;
  const cashDay = reportCurrent ? dayReport.report : null;
  const todayRows = cashDay?.rows ?? null;
  const todayFailed = cashDay?.failed ?? []; // #691
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const dayLoading = useRef(false); // загрузка дня идет: «Повторить» не запускает вторую (#691)
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      // поиск через cash_find_players (0154): только игроки, у которых пользователь может принимать оплаты
      void supabase.rpc('cash_find_players', { q: q.trim() }).then(r => {
        if (r.error) return;
        const rows = (r.data ?? []) as { id: string; full_name: string; group_id: string | null; external_id: string | null; birth_date: string | null; status: string; group_name: string | null }[];
        setFound(rows.map(x => ({ id: x.id, full_name: x.full_name, group_id: x.group_id, external_id: x.external_id, birth_date: x.birth_date, status: x.status, groups: x.group_name ? { name: x.group_name } : null })));
      });
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  // Daily report combines the same three read-only sources as before.
  useEffect(() => {
    setDayReport(null);
    let alive = true;
    const actorCurrent = cashCapture();
    const current = () => alive && actorCurrent();
    if (!current()) { dayLoading.current = false; return; }
    dayLoading.current = true;
    void loadCashDay(day, current).then(result => {
      if (!current()) return;
      dayLoading.current = false;
      setDayReport({ day, reload, player, owner: cashCapture, report: result });
    }).catch(e => {
      if (!current()) return;
      dayLoading.current = false;
      console.error('касса за день', errMsg(e));
      setDayReport({ day, reload, player, owner: cashCapture, report: { rows: [], failed: [tr('данные дня')], totals: null } });
    });
    return () => { alive = false; };
  }, [reload, player, day, cashCapture]);

  // Отмена оплаты абонемента — записью с минусом (журнал платежей только добавляется)
  // запись с минусом берет способ отменяемого платежа, чтобы итоги «Наличные» и «Перевод» за день сходились
  const cancelPay = async (x: { id: string; amount: number; player_id?: string; pay_month?: string | null; method?: string | null; players?: { full_name: string } | null }) => {
    if (!x.player_id || cancelling || !reportCurrent) return;
    const actionCurrent = cashCapture();
    if (!actionCurrent()) return setCancelErr(cashActorChangedText());
    const ok = await ask({
      title: tr('Отменить оплату?'),
      lines: [[tr('Игрок'), x.players?.full_name], [tr('Сумма'), gel(Number(x.amount))], [tr('Способ'), tr(x.method ?? 'Исправление')], [tr('Дата'), fmtDate(day)]],
      note: tr('Будет записана запись с минусом на ту же сумму. Саму оплату удалить нельзя.'),
      confirmLabel: tr('Отменить оплату'),
      danger: true,
    });
    if (!ok || !actionCurrent()) return;
    setCancelling(x.id);
    setCancelErr(null);
    try {
      const auth = await cashStart();
      const { error } = await reversePayment(auth, { ...x, player_id: x.player_id }, day);
      if (!actionCurrent()) return;
      if (error) {
        // запись не сохранилась: не показываем отмену, которой нет в базе. Если платеж уже отменен (повтор или параллельный клик), обновляем список
        const already = (error as { code?: string }).code === '23505' || /cancels/.test(error.message);
        setCancelErr(already ? tr('Этот платеж уже отменен.')
          : /payment changed/.test(error.message) ? tr('Отмена не записана: {x}', { x: tr('оплата уже изменена или отменена. Список обновлен.') })
          : tr('Отмена не записана: {x}', { x: errText(error.message) }));
      }
    } catch (e) {
      if (!actionCurrent()) return;
      if (e instanceof CashActorChanged) { setCancelErr(cashActorChangedText()); return; }
      // сбой связи: запись могла дойти до сервера, а ответ потеряться, поэтому список перечитываем для сверки
      setCancelErr(tr('Отмена не записана: {x} Проверьте список: отмена могла примениться.', { x: errText(errMsg(e)) }));
    } finally {
      if (cashCurrent()) { setCancelling(null); setReload(n => n + 1); }
    }
  };
  // Исправление способа оплаты абонемента через payment_set_method (0216): у authenticated нет права UPDATE на payments (0004), запись идет функцией и попадает в audit_log
  const methodError = (m: string) =>
    /payment changed|payment cancelled|not a payment|payment not found/.test(m) ? tr('оплата уже изменена или отменена. Список обновлен.')
      : /payment cash handover|payment cash refund allocation|payment cash holder assigned/.test(m) ? tr('эта оплата связана с кассовыми операциями. Способ оплаты менять нельзя.')
      : /forbidden/.test(m) ? tr('нет прав на это действие.')
      : /audit not installed|PGRST202|Could not find the function|does not exist/.test(m) ? tr('правка способа еще не установлена в базе (нужны миграции 0179 и 0216).')
      : errText(m);
  const changeMethod = async (x: { id: string; amount: number; method?: string | null; players?: { full_name: string } | null }) => {
    if (cancelling || !reportCurrent) return;
    const actionCurrent = cashCapture();
    if (!actionCurrent()) return setCancelErr(cashActorChangedText());
    if (!isPaymentMethod(x.method)) return; // неизвестный способ не подменяем
    const from = x.method;
    const to = from === TRANSFER ? CASH : TRANSFER;
    const ok = await ask({
      title: tr('Изменить способ оплаты?'),
      lines: [[tr('Игрок'), x.players?.full_name], [tr('Сумма'), gel(Number(x.amount))], [tr('Был способ'), tr(from)], [tr('Станет'), tr(to)]],
      note: tr('Сумма и дата не меняются. Правка запишется в журнал.'),
      confirmLabel: tr('Изменить способ'),
    });
    if (!ok || !actionCurrent()) return;
    setCancelling(x.id);
    setCancelErr(null);
    try {
      const auth = await cashStart();
      const { error } = await changePaymentMethod(auth, x.id, from, to);
      if (!actionCurrent()) return;
      if (error) setCancelErr(tr('Способ не изменен: {x}', { x: methodError(error.message) }));
    } catch (e) {
      if (!actionCurrent()) return;
      if (e instanceof CashActorChanged) { setCancelErr(cashActorChangedText()); return; }
      // сбой связи: запрос мог дойти до сервера, а ответ потеряться, поэтому список перечитываем для сверки
      setCancelErr(tr('Способ не изменен: {x} Проверьте список: правка могла примениться.', { x: errText(errMsg(e)) }));
    } finally {
      if (cashCurrent()) { setCancelling(null); setReload(n => n + 1); }
    }
  };
  const totals = cashDay?.totals ?? null;
  return (
    <main className="page">
      <h1>{tr('Прием оплат')}</h1>
      {cancelErr && <p className="error" role="alert">{cancelErr}</p>}
      {player ? (
        <>
          <div className="ks-card">
            <div className="ks-line">
              <span style={{ minWidth: 0 }}><b style={{ overflowWrap: 'anywhere' }}>{player.full_name}</b><br /><span className="muted">{[player.external_id, player.groups?.name ?? tr('без группы'), player.birth_date ? tr('{x} г.', { x: player.birth_date.slice(0, 4) }) : null].filter(Boolean).join(' · ')}</span></span>
              <button type="button" className="ks-btn secondary sm" onClick={() => { setPlayer(null); setReload(n => n + 1); }}>{tr('Сменить')}</button>
            </div>
          </div>
          <p className="ks-label">{tr('Способ оплаты')}</p>
          <div className="two" role="group" aria-label={tr('Способ оплаты')}>
            {PAYMENT_METHODS.map(m => (
              <button type="button" key={m} className={payMethod === m ? 'ks-btn' : 'ks-btn secondary'} aria-pressed={payMethod === m} onClick={() => setPayMethod(m)}>{tr(m)}</button>
            ))}
          </div>
          <PlayerDues embedded jumps player={player} sharedMethod={payMethod} />
        </>
      ) : (
        <>
          <SearchInput label={tr('Игрок (введите ФИ и выберите из списка)')} placeholder={tr('Фамилия или имя (от 2 букв)')} value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
          {q.trim().length >= 2 && found.length === 0 ? (
            <EmptyState icon="search" title={tr('Никого не найдено')} text={tr('Проверьте написание.')} />
          ) : (
            found.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} sub={[p.groups?.name ?? tr('без группы')]} onClick={() => setPlayer(p)} />)
          )}
        </>
      )}
      <h2 className="ks-list-head"><span>{day === today() ? tr('Внесено сегодня') : tr('Внесено {x}', { x: fmtDate(day) })}</span><span>{totals ? gel(totals.total) : ''}</span></h2>
      <div className="ks-quickdates" role="group" aria-label={tr('Быстрый выбор даты')}>
        <button type="button" className={day === today() ? 'ks-btn sm' : 'ks-btn sm secondary'} aria-pressed={day === today()} onClick={() => setDay(today())}>{tr('Сегодня')}</button>
        <button type="button" className={day === addDays(today(), -1) ? 'ks-btn sm' : 'ks-btn sm secondary'} aria-pressed={day === addDays(today(), -1)} onClick={() => setDay(addDays(today(), -1))}>{tr('Вчера')}</button>
      </div>
      <label className="field" style={{ marginBottom: 8 }}>{tr('Дата')}<input type="date" aria-label={tr('Дата платежей')} value={day} max={today()} onChange={e => e.target.value && setDay(e.target.value)} /></label>
      {todayRows && todayFailed.length > 0 && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Касса за день загружена не полностью')}</b>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Не удалось загрузить: {list}.', { list: todayFailed.join(', ') })}</p>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Список ниже неполный, итог за день не показан, пока данные не загрузятся.')}</p>
          <button type="button" className="ks-btn secondary" onClick={() => { if (dayLoading.current) return; dayLoading.current = true; setReload(n => n + 1); }}>{tr('Повторить')}</button>
        </div>
      )}
      {todayRows && totals && todayRows.length > 0 && (
        <div className="ks-tiles" style={{ marginBottom: 12, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          {PAYMENT_METHODS.map(method => (
            <div key={method} className="ks-tile"><b>{tr(method)}</b>{gel(method === CASH ? totals.cash : totals.transfer)}</div>
          ))}
          <div className="ks-tile"><b>{tr('Всего')}</b>{gel(totals.total)}</div>
        </div>
      )}
      {!todayRows ? <Loading /> : todayRows.length === 0 ? (todayFailed.length === 0 ? <p className="muted">{tr('В этот день платежей нет.')}</p> : null) : todayRows.map(x => {
        const name = x.players?.full_name ?? tr('Игрок');
        const can = x.canCorrect;
        const pill = <Pill tone={Number(x.amount) < 0 ? 'danger' : 'success'}>{gel(Number(x.amount))}</Pill>;
        // отмена оплаты абонемента — пункт меню «⋯» строки; окно подтверждения прежнее (cancelPay)
        const end = can ? (
          <>
            {pill}
            <MoreMenu label={tr('Действия: {name}', { name })} items={[...(isPaymentMethod(x.method) ? [{ label: tr('Изменить способ оплаты'), onSelect: () => void changeMethod(x) }] : []), { label: tr('Отменить оплату'), onSelect: () => void cancelPay(x) }]} />
          </>
        ) : pill;
        return <div key={x.what + x.id}><ListRow title={name} sub={[x.sub ?? [x.what, x.method].filter(Boolean).join(' · ')]} end={end} /></div>;
      })}
      {dialog}
      <p className="ks-muted" style={{ fontSize: 13 }}>{tr('В списке оплаты за день: абонементы, сборы, экипировка и занятия. У оплаты абонемента через «⋯» можно изменить способ или отменить ее; остальные оплаты отменяются в своих разделах.')}</p>
    </main>
  );
}

export function PlayerDues({ player, onBack, embedded = false, sharedMethod, jumps = false }: { player: Pl; onBack?: () => void; embedded?: boolean; sharedMethod?: string; jumps?: boolean }) {
  // One Tbilisi civil day drives both the debt month and next-month threshold.
  const settings = useClubSettings().values;
  const snapshotNow = new Date();
  const civilDay = dayOf(snapshotNow.toISOString());
  const nextDue = nextMonthDueFor(settings, new Date(civilDay + 'T12:00:00'));
  const playerKey = JSON.stringify([player.id, player.group_id, player.status, player.groups?.name, player.groups?.has_subscription]);
  const { capture: ownerCapture } = useCashAuthorization(playerKey);
  // Retry identity belongs to the verified actor/player, not a report revision or a mounted card.
  const { capture: retryOwner } = useCashAuthorization(player.id);
  const retryKeys = useMemo(() => new Map<string, { sig: string; key: string }>(), [retryOwner]);
  const [reload, setReload] = useState(0);
  const { start: readStart, capture: readCapture } = useCashAuthorization(JSON.stringify([playerKey, reload, civilDay, nextDue]));
  const [report, setReport] = useState<{ playerKey: string; owner: typeof ownerCapture; reload: number; civilDay: string; nextDue: boolean; dues: Due[]; missing: string[]; uncalc: boolean } | null>(null);
  const ownReport = report?.playerKey === playerKey && report.owner === ownerCapture ? report : null;
  const reportCurrent = ownReport?.reload === reload && ownReport.civilDay === civilDay && ownReport.nextDue === nextDue;
  // Old same-player rows may hold layout during refresh, not show a total or permit payment.
  const dues = ownReport?.dues ?? null;
  const missing = ownReport?.missing ?? [];
  const uncalc = ownReport?.uncalc ?? false;
  const refreshing = !!ownReport && !reportCurrent;
  const [failure, setFailure] = useState<{ playerKey: string; owner: typeof ownerCapture; reload: number; civilDay: string; nextDue: boolean; error: string } | null>(null);
  const error = failure?.playerKey === playerKey && failure.owner === ownerCapture && failure.reload === reload && failure.civilDay === civilDay && failure.nextDue === nextDue ? failure.error : null;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const retry = () => { setOpenKey(null); setReload(n => n + 1); };

  useEffect(() => {
    let alive = true;
    const current = readCapture();
    if (!current()) return;
    void readStart().then(auth => loadDues(player, nextDue, auth, snapshotNow)).then(d => {
      if (!alive || !current()) return;
      setReport({ playerKey, owner: ownerCapture, reload, civilDay, nextDue, ...d });
    }).catch(e => {
      if (!alive || !current()) return;
      setFailure({ playerKey, owner: ownerCapture, reload, civilDay, nextDue, error: errMsg(e) });
    });
    return () => { alive = false; };
  }, [playerKey, reload, civilDay, nextDue, ownerCapture, readCapture, readStart]);

  if (error) return <Failure title={tr('Не удалось загрузить долги игрока')} text={coachError(error)} embedded={embedded} onRetry={retry} />;
  const sum = reportCurrent && dues ? dueSubtotal(dues, uncalc, missing) : null;
  const Wrap = embedded ? 'div' : 'main';
  return (
    <Wrap className={embedded ? undefined : 'page'}>
      {!embedded && onBack && <BackNav onBack={onBack} />}
      {!embedded && <h1 style={{ overflowWrap: 'anywhere' }}>{player.full_name}</h1>}
      {jumps && dues && (
        <>
          <p className="ks-label">{tr('Перейти к оплате')}</p>
          <div className="two">
            {JUMPS.filter(j => j.section === SECTIONS[0] || dues.some(d => d.section === j.section)).map(j => ( // «Абонемент» всегда, остальные только при наличии раздела
              <button type="button" key={j.label} className="ks-btn secondary" onClick={() => document.querySelector(`[data-sec="${j.section}"]`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>{tr(j.label)}</button>
            ))}
          </div>
        </>
      )}
      <p className="muted">{embedded ? '' : `${player.groups?.name ?? tr('без группы')}`}{dues ? `${embedded ? '' : ' · '}${tr('к оплате: {sum}', { sum: sum === null ? tr('не рассчитано') : gel(sum) })}${missing.length ? tr(' (неполно)') : ''}` : ''}</p>
      {dues && uncalc && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Абонемент: не рассчитано')}</b>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Не удалось загрузить данные, необходимые для расчета задолженности. Сумма долга временно недоступна.')}</p>
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={retry}>{refreshing ? tr('Загружаю…') : tr('Повторить загрузку')}</button>
        </div>
      )}
      {dues && missing.length > 0 && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Список долгов неполный')}</b>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Не удалось загрузить: {list}.', { list: missing.join(', ') })}</p>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Отсутствие раздела не значит, что долга нет.')}</p>
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={retry}>{refreshing ? tr('Загружаю…') : tr('Повторить')}</button>
        </div>
      )}
      {msg && <p className="ks-ok">{msg}</p>}
      {reportCurrent && dues && missing.length === 0 && !uncalc && dues.length > 0 && !dues.some(d => !d.advance) && <p className="muted">{tr('Долгов нет. Ниже можно принять оплату вперед.')}</p>}
      {!dues ? <Loading /> : dues.length === 0 ? (!reportCurrent || missing.length > 0 || uncalc ? null : (
        <EmptyState icon="users" title={tr('Долгов нет')} text={tr('По абонементу, экипировке, занятиям, сборам, взносам матчей и событий и мероприятиям все оплачено.')} />
      )) : (
        SECTIONS.filter(s => dues.some(d => d.section === s)).map(s => (
          <section key={s} data-sec={s}>
            <h2 className="ks-sub">{tr(s)}</h2>
            {dues.filter(d => d.section === s).map(d => (
              <DueCard key={JSON.stringify([playerKey, d.key, d.due, d.paid, reload, civilDay, nextDue])} due={d} who={player.full_name} playerId={player.id} sharedMethod={sharedMethod} open={openKey === d.key} onOpen={() => setOpenKey(openKey === d.key ? null : d.key)} retryKeys={retryKeys} locked={!reportCurrent} revision={JSON.stringify([reload, civilDay, nextDue])} onPaid={dup => { setOpenKey(null); setMsg(dup ? (d.kind === 'camp' ? campPaymentDuplicateNote() : d.kind === 'match' || d.kind === 'event' || d.kind === 'club_event' ? duplicateFeePayNote() : DUPLICATE_PAYMENT_NOTE) : tr('Платеж записан.')); setReload(n => n + 1); }} onClosed={text => { setOpenKey(null); setMsg(text); setReload(n => n + 1); }} />
            ))}
          </section>
        ))
      )}
    </Wrap>
  );
}

function DueCard({ due, open, onOpen, onPaid, onClosed, sharedMethod, who, playerId, retryKeys, locked = false, revision = '' }: { due: Due; open: boolean; onOpen: () => void; onPaid: (duplicate?: boolean) => void; onClosed?: (text: string) => void; sharedMethod?: string; who: string; playerId: string; retryKeys: Map<string, { sig: string; key: string }>; locked?: boolean; revision?: string }) {
  const { current: cashCurrent, start: cashStart, capture: cashCapture } = useCashAuthorization(JSON.stringify([playerId, due.key, due.due, due.paid, open, locked, revision]));
  const left = r2(due.due - due.paid);
  const intake = usePaymentIntakeBranch(open && due.kind === 'sub' ? playerId : null);
  const [amount, setAmount] = useState(String(left));
  const [ownMethod, setMethod] = useState('');
  const method = sharedMethod !== undefined ? sharedMethod : ownMethod;
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const run = async (submit: (actionCurrent: () => boolean) => Promise<void>) => {
    if (pending.current || locked) return;
    const actionCurrent = cashCapture();
    if (!actionCurrent()) return setErr(cashActorChangedText());
    pending.current = true;
    try { await submit(actionCurrent); }
    catch (e) { if (actionCurrent()) setErr(e instanceof CashActorChanged ? cashActorChangedText() : errText(errMsg(e))); }
    // Same mounted card may become current again after collapse/reopen; release
    // busy only after the old request is over, without applying its result.
    finally { pending.current = false; if (cashCurrent()) setBusy(false); }
  };
  const [err, setErr] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  const { askClosure, closureDialog } = useClosure();
  const [discOpen, setDiscOpen] = useState(false);
  const [discAmount, setDiscAmount] = useState('0');
  const fixedAmount = due.kind === 'ind' || due.kind === 'extra' || due.kind === 'visit' || due.kind === 'own_visit'; // Эти RPC закрывают запись целиком, не принимают частичный платеж.
  const num = Number(amount.replace(',', '.'));
  const [recoverableDiscount, setRecoverableDiscount] = useState(false);
  useEffect(() => {
    setRecoverableDiscount(false);
    if (locked || !open || !due.hasDiscountPayment || !method || !date || date > today() || !Number.isFinite(num) || r2(num) < left || r2(num) > r2(due.paid)) return;
    let active = true;
    const actionCurrent = cashCapture();
    void cashStart().then(auth => due.hasDiscountPayment!(auth, { player_id: playerId, amount: num, paid_on: date, for_month: due.month, method }))
      .then(found => { if (active && actionCurrent()) setRecoverableDiscount(found); }, () => undefined);
    return () => { active = false; };
  }, [locked, open, due.hasDiscountPayment, method, date, num, left, due.paid, due.month, playerId, cashStart, cashCapture]);
  // Ключ запроса (#471, 0188): одно действие кассира = один ключ. Повтор после обрыва связи с теми же данными не создает вторую оплату;
  // другие данные получают новый ключ. После успешной записи ключ сбрасывается.
  const reqFor = (sig: string) => {
    const previous = retryKeys.get(due.key);
    if (previous?.sig === sig) return previous.key;
    const key = newFeeKey();
    retryKeys.set(due.key, { sig, key });
    return key;
  };
  // Скидка на доп. посещение: новая сумма к оплате, 0 закрывает посещение без оплаты; причина обязательна, автор и прежняя сумма пишутся в журнал (0221)
  const applyDiscount = async (actionCurrent: () => boolean) => {
    if (!due.closeFree) return;
    const d = Number(discAmount.replace(',', '.'));
    if (discAmount.trim() === '' || !Number.isFinite(d) || d < 0 || d >= left) return setErr(tr('Введите сумму к оплате от 0 и меньше текущей.'));
    const free = d === 0;
    const a = await askClosure({
      title: free ? tr('Закрыть без оплаты') : tr('Скидка на посещение'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [tr('Было'), gel(left)], [tr('Станет'), free ? tr('без оплаты') : gel(d)]],
      reasonOnly: true,
      confirmLabel: free ? tr('Закрыть без оплаты') : tr('Применить скидку'),
    });
    if (!a || !actionCurrent()) return;
    setBusy(true);
    setErr(null);
    const auth = await cashStart();
    const r = await due.closeFree(auth, d, a.reason);
    if (!actionCurrent()) return;
    if (r.error) return setErr(errText(r.error.message));
    onClosed?.(free ? tr('Посещение закрыто без оплаты.') : tr('Скидка применена.'));
  };
  const save = async (actionCurrent: () => boolean) => {
    if (!method) return setErr(sharedMethod !== undefined ? tr('Выберите способ оплаты вверху экрана: «Наличные» или «Перевод».') : tr('Выберите способ оплаты.'));
    const sum = fixedAmount ? left : num;
    if (!Number.isFinite(sum) || r2(sum) <= 0 || sum > 100000) return setErr(tr('Введите сумму больше нуля.'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = due.kind === 'sub' ? await intake.resolve() : null;
    if (!actionCurrent()) return;
    if (due.kind === 'sub' && !selected) return setErr(intake.problem);
    const ok = await ask({
      title: fixedAmount ? tr('Отметить занятие оплаченным?') : tr('Записать платеж?'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [tr('Сумма'), gel(sum)], [tr('Способ'), tr(method)], [tr('Дата'), fmtDate(date)], ...(selected ? [selected.detail] : [])],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: tr('Записать'),
    });
    if (!ok || !actionCurrent()) return;
    setBusy(true);
    setErr(null);
    const auth = await cashStart();
    const r = await due.pay(auth, sum, method, date, reqFor(`${sum}|${method}|${date}`), undefined, selected?.branch);
    if (!actionCurrent()) return;
    if (r.error) return setErr(due.kind === 'sub' ? paymentError(r.error) : due.kind === 'camp' ? campPaymentError(r.error.message, errText) : due.kind === 'club_event' ? tr(clubEventErr(r.error.message)) : errText(r.error.message));
    retryKeys.delete(due.key);
    if (r.warning && onClosed) return onClosed(r.warning);
    onPaid(r.duplicate);
  };
  // «Оплатить со скидкой»: то же, что внести меньшую сумму и затем применить скидку месяца, одним действием
  const payWithDiscount = async (actionCurrent: () => boolean) => {
    if (!method) return setErr(sharedMethod !== undefined ? tr('Выберите способ оплаты вверху экрана: «Наличные» или «Перевод».') : tr('Выберите способ оплаты.'));
    const recovering = r2(num) >= left;
    if (!due.discount || !Number.isFinite(num) || r2(num) <= 0 || (recovering && !due.recoverDiscountPayment)) return setErr(tr('Введите сумму больше нуля и меньше остатка.'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = recovering ? null : await intake.resolve();
    if (!actionCurrent()) return;
    if (!recovering && !selected) return setErr(intake.problem);
    const ok = await ask({
      title: recovering ? tr('Завершить скидку без нового платежа?') : tr('Оплатить со скидкой?'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [recovering ? tr('Предыдущий платеж') : tr('Внесем'), gel(num)], [tr('Скидка'), tr('месяц закрывается, остаток не считается долгом')], [tr('Способ'), tr(method)], [tr('Дата'), fmtDate(date)], ...(selected ? [selected.detail] : [])],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: recovering ? tr('Завершить скидку') : tr('Оплатить'),
    });
    if (!ok || !actionCurrent()) return;
    setBusy(true);
    setErr(null);
    const auth = await cashStart();
    const p = recovering ? await due.recoverDiscountPayment!(auth, num, method, date)
      : await due.pay(auth, num, method, date, undefined, true, selected?.branch);
    if (!actionCurrent()) return; // A confirmed payment remains in A's recovery ticket.
    if (p.error) return setErr(due.kind === 'sub' ? paymentError(p.error) : errText(p.error.message));
    const d = await finishDiscount(auth, due.discount!);
    if (!actionCurrent()) return;
    // платеж уже записан: повторно его не отправляем, только сообщаем об ошибке скидки
    if (d.status === 'unknown') return setErr(tr('Платеж записан. Ответ по скидке не получен. Проверьте скидку в «Оплатах за месяц», платеж не повторяйте.'));
    if (d.status === 'failed') return setErr(tr('{x}, но скидку не применили ({x2}). Примените скидку в «Оплатах за месяц», платеж повторять не нужно.', { x: p.duplicate ? tr('Платеж уже был записан ранее, второй не создан') : tr('Платеж записан'), x2: errMsg(d.error) }));
    retryKeys.delete(due.key);
    if (p.settle?.() === false && onClosed) return onClosed(settledStorageWarning);
    onPaid(p.duplicate);
  };
  return (
    <div className="ks-card ks-due">
      <div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{due.title}</b><span role="img" aria-label={tr('Осталось оплатить {x}', { x: gel(left) })}><Pill tone={due.advance ? 'neutral' : 'danger'} dot>{gel(left)}</Pill></span></div>
      <div className="ks-muted" style={{ fontSize: 13 }}>{due.paid > 0 ? tr('Внесено {paid} из {due}', { paid: gel(due.paid), due: gel(due.due) }) : tr('К оплате {due}', { due: gel(due.due) })}{due.sub ? ` · ${due.sub}` : ''}</div>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={locked} onClick={onOpen}>{open ? tr('Свернуть') : tr('Принять оплату')}</button>
      {open && !locked && (
        <div style={{ marginTop: 8 }}>
          {!fixedAmount && <label className="field">{tr('Сумма, ₾ (меньше остатка — частичный платеж, останется долг)')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>}
          {(() => {
            const dateField = due.kind === 'sub' || due.kind === 'eq' || due.kind === 'camp' || due.kind === 'ind' || due.kind === 'extra' || due.kind === 'visit' || due.kind === 'own_visit' || due.kind === 'match' || due.kind === 'event' || due.kind === 'club_event' ? <label className="field">{tr('Дата')}<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></label> : null;
            const methodField = sharedMethod !== undefined ? null : <label className="field">{tr('Способ')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label>;
            return dateField && methodField ? <div className="two pay-fields">{dateField}{methodField}</div> : dateField ?? methodField;
          })()}
          {intake.field}
          {err && <p className="error">{err}</p>}
          <button type="button" className="ks-btn" disabled={busy} onClick={() => void run(save)}>{fixedAmount ? tr('Отметить оплаченным ({x})', { x: gel(left) }) : tr('Записать платеж')}</button>
          {!fixedAmount && due.discount && Number.isFinite(num) && r2(num) > 0 && (r2(num) < left || recoverableDiscount) && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} onClick={() => void run(payWithDiscount)}>{r2(num) < left ? tr('Оплатить со скидкой') : tr('Завершить скидку')}</button>}
          {due.closeFree && (
            <>
              <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} aria-expanded={discOpen} onClick={() => { setDiscOpen(v => !v); setErr(null); }}>{tr('Скидка или закрыть без оплаты')}</button>
              {discOpen && (
                <div style={{ marginTop: 8 }}>
                  <label className="field">{tr('Сумма к оплате после скидки, ₾ (0 — закрыть без оплаты)')}<input inputMode="decimal" value={discAmount} onChange={e => setDiscAmount(e.target.value.replace(/[^\d.,]/g, '').slice(0, 7))} /></label>
                  <button type="button" className="ks-btn" disabled={busy} onClick={() => void run(applyDiscount)}>{tr('Применить')}</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {dialog}
      {closureDialog}
    </div>
  );
}
