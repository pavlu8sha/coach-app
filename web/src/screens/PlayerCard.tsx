import { SectionTabs } from '../ui/SectionTabs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errMsg, fmtDate, groupHasSubscription, playerTeam, today } from '../lib/coach';
import { seasonStart } from '../lib/seasonStats';
import { afterLeftMonthTest, importedStartDay, pausedMonthTest, playerAddedDay, type PlayerStatus, type StatusLogPoint } from '../lib/playerStatus';
import { supabase } from '../lib/supabase';
import { Avatar } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useNavState } from '../nav';
import { PlayerDues } from './CashDesk';
import PlayerStatusPanel from './PlayerStatusPanel';
import PlayerPayMode from './PlayerPayMode';
import { playerMemoSlot, usePlayerMemoViewActive, type PlayerCardMemoScope } from '../lib/playerCardMemo';
import { Failure, Loading } from './Message';
import { EquipmentTab, MatchesTab, PointsTab, SessionsTab } from './PlayerCardTabs';
import PlayerAttendanceTab from './PlayerAttendanceTab';
import PlayerProgress from './PlayerProgress';
import PlayerParentTelegram from './PlayerParentTelegram';
import { prefetchPoints } from './PointsLedger';
import { DEBT_START, ledgerStart } from '../lib/debtSeason';
import { isMissingColumn, loadPayMode, perVisitMonth, type PayMode } from '../lib/payMode';
import { useClubSettings } from '../lib/clubSettings';
import { nextMonthDueFor } from '../lib/nextMonth';
import { monthIso, monthName, nextMonth } from '../lib/monthFormat';
import { tariffFor, type MonthlyPrice as Price, type MonthlySubscription as Sub } from '../lib/monthlyFinance';
import { Row } from './MonthPayments';
import type { PlayerForm } from './PlayerEdit';
import { tr } from '../i18n';
import './PlayerCard.css';

interface Pay { amount: number; paid_on: string; pay_month?: string | null }
const payMonthOf = (p: Pay) => p.pay_month ?? `${p.paid_on.slice(0, 7)}-01`;

/** История платежей начинается с первого месяца игрока: самый ранний из месяца создания, абонемента и платежа. Месяцы до него не показываем (пришел в декабре, значит история с декабря). */
export function firstMonth(subMonths: string[], pays: { amount: number; month: string }[], created: string | null, fallback: string): string {
  const net = new Map<string, number>();
  pays.forEach(x => net.set(x.month, (net.get(x.month) ?? 0) + x.amount));
  const paid = [...net].filter(([, v]) => v > 0).map(([k]) => k); // платеж с отменой дает 0 и месяц не открывает
  return [...subMonths, ...paid, created ?? fallback].sort()[0];
}

export function visibleMonths(months: string[], start: string, end?: string | null): string[] {
  return months.filter(m => m >= start && (!end || m <= end));
}

/** Последний месяц ушедшего игрока: самый поздний из абонементов и платежей. Дальше месяцы не рисуем: это не долги, а пустые строки после ухода. */
export function lastMonth(subMonths: string[], pays: { month: string }[], fallback: string): string {
  return [...subMonths, ...pays.map(x => x.month), fallback].sort().slice(-1)[0];
}

export interface CardPlayer extends PlayerForm { id: string; external_id: string | null; group_name: string | null; group_has_subscription?: boolean | null }

// Запомненные данные карточки (запись 18.12.2026): возврат из «Изменить данные» рисует карточку сразу полной высоты,
// без заглушки вместо месяцев, а свежие данные подтягиваются тихо. docs/UI_PLAYER_CARD_BLINK_2026-12-18_ACCEPTANCE.md
interface CardMemo { prices: Price[]; pays: Pay[]; subs: Map<string, Sub>; created: string | null; addedLimited: boolean; endsOn: string | null; payMode: PayMode | null; payModeFailed: boolean; shirt: string | null; statusLog: StatusLogPoint[]; photo: string | null }
const cardMemo = playerMemoSlot<Partial<CardMemo>>();
type Props = { player: CardPlayer; onBack: () => void; onEdit: () => void; onStatus?: (s: PlayerStatus) => void; managed?: boolean; memoScope?: PlayerCardMemoScope; playerClubId?: string | null; manualContactOpen?: (username: string) => void };

// managed: карточка открыта через стек навигации (Players), ее «Назад» зарегистрирован слоем навигации
export default function PlayerCard(props: Props) {
  return <PlayerCardInner key={`${props.memoScope?.epoch ?? 0}:${props.player.id}:${props.playerClubId ?? ''}`} {...props} />;
}

function PlayerCardInner({ player, onBack, onEdit, onStatus, managed, memoScope, playerClubId, manualContactOpen }: Props) {
  const activeView = usePlayerMemoViewActive(memoScope);
  const canMemo = memoScope?.allows(playerClubId) ?? false;
  const [memo] = useState(() => canMemo ? memoScope?.read(cardMemo, player.id) : undefined);
  const snapshot = useRef<Partial<CardMemo>>(memo ?? {});
  const remember = useCallback((part: Partial<CardMemo>) => {
    if (!activeView()) return;
    snapshot.current = { ...snapshot.current, ...part };
    if (canMemo && snapshot.current.pays !== undefined && !snapshot.current.payModeFailed) {
      memoScope?.write(cardMemo, player.id, snapshot.current);
    }
  }, [activeView, canMemo, player.id, memoScope]);
  const [status, setStatus] = useState<PlayerStatus>(player.status);
  const nextDue = nextMonthDueFor(useClubSettings().values); // следующий месяц красный только с N-го числа (по умолчанию 22), раньше это оплата вперед (0230)
  const [pays, setPays] = useState<Pay[] | null>(memo?.pays ?? null);
  const months = useMemo(() => {
    const out: string[] = [];
    // оплаченный месяц виден при любом начале долгов (0486, Д7); неоплаченные раньше начала отсеиваются ниже
    const from = (pays ?? []).reduce((a, p) => { const m = payMonthOf(p); return m < a ? m : a; }, ledgerStart());
    const now = new Date();
    // следующий месяц тоже в списке: родители платят вперед, и экран «Оплаты за месяц» его показывает
    for (let d = new Date(now.getFullYear(), now.getMonth() + 1, 1); monthIso(d) >= from; d.setMonth(d.getMonth() - 1)) out.push(monthIso(d));
    return out;
  }, [pays]);
  const [prices, setPrices] = useState<Price[]>(memo?.prices ?? []);
  const [subs, setSubs] = useState<Map<string, Sub>>(memo?.subs ?? new Map());
  const [created, setCreated] = useState<string | null>(memo?.created ?? null); // месяц добавления игрока; у импорта — месяц начала занятий из старого приложения
  const [addedLimited, setAddedLimited] = useState(memo?.addedLimited ?? false); // игрок добавлен в приложении: абонементы до месяца добавления не считаем началом истории (0248)
  const [endsOn, setEndsOn] = useState<string | null>(memo?.endsOn ?? null); // дата ухода из старой таблицы (если нет журнала)
  const [payModeFailed, setPayModeFailed] = useState(memo?.payModeFailed ?? false);
  const [payMode, setPayMode] = useState<PayMode | null>(memo?.payMode ?? null); // тип оплаты (0200): у игрока «за визит» месяцы абонемента с месяца начала не показываются
  const [shirt, setShirt] = useState<string | null>(memo?.shirt ?? null); // номер из самого свежего заказа экипировки
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [photo, setPhoto] = useState<string | null>(memo?.photo ?? null); // фото для просмотра (К2): украшение, ошибка чтения оставляет кружок с инициалами
  const [statusLog, setStatusLog] = useState<StatusLogPoint[]>(memo?.statusLog ?? []); // журнал статусов: месяцы паузы без платежей не рисуем
  const [openMonth, setOpenMonth] = useNavState<string | null>('openMonth', null); // раскрытый месяц возвращается при «Назад» из правки
  const [tab, setTab] = useNavState<'sub' | 'dues' | 'sessions' | 'attend' | 'equip' | 'matches' | 'points' | 'progress'>('tab', 'sub', { persist: { kind: 'enum', values: ['sub', 'dues', 'sessions', 'attend', 'equip', 'matches', 'points', 'progress'] } });

  useEffect(() => {
    let live = true;
    const active = () => live && activeView();
    const fail = (cause: unknown) => {
      if (!active()) return;
      snapshot.current = {};
      memoScope?.forget(player.id);
      setError(errMsg(cause));
    };
    if (active()) void (async () => {
      const pr = await supabase.from('prices').select('group_id, amount, valid_from, valid_to').eq('kind', 'subscription');
      if (!active()) return;
      const pay = await supabase.from('payments').select('amount, paid_on, pay_month').eq('player_id', player.id).order('pay_month', { ascending: false }).limit(1000);
      if (!active()) return;
      const sb = await supabase.from('subscriptions').select('player_id, month, discount, written_off, closed_kind, closed_reason').eq('player_id', player.id);
      if (!active()) return;
      let cr = await supabase.from('players').select('created_at, starts_on, ends_on, external_id, joined_on').eq('id', player.id).maybeSingle();
      if (!active()) return;
      if (cr.error && isMissingColumn(cr.error)) cr = await supabase.from('players').select('created_at, starts_on, ends_on, external_id').eq('id', player.id).maybeSingle(); // 0251 еще не применена
      if (!active()) return;
      const bad = pr.error ?? pay.error ?? sb.error ?? cr.error ?? (cr.data ? null : { message: tr('Игрок не найден') });
      if (bad) { fail(bad); return; }
      let pm: PayMode | null = null;
      let pmFailed = false;
      try { pm = await loadPayMode(player.id); } catch { pmFailed = true; }
      if (!active()) return;
      const eq = await supabase.from('equipment_orders').select('number, ordered_on').eq('player_id', player.id);
      if (!active()) return;
      const sh = eq.error ? snapshot.current.shirt ?? null : ((eq.data ?? []) as { number: string | null; ordered_on: string | null }[]).sort((a, b) => (b.ordered_on ?? '').localeCompare(a.ordered_on ?? '')).map(o => (o.number ?? '').trim()).find(Boolean) ?? null;
      const row = cr.data as { created_at?: string; starts_on?: string | null; ends_on?: string | null; external_id?: string | null; joined_on?: string | null };
      const d = playerAddedDay(row.created_at, row.external_id, row.joined_on);
      // Импорт без даты вступления: месяцы до «занимался с» не рисуем долгом. Строка абонемента или платеж за более ранний месяц
      // по-прежнему открывают его (addedLimited = false), серверные долги и начисления от этой даты не зависят.
      const from = d ?? importedStartDay(row.starts_on, row.ends_on);
      const createdM = from ? `${from.slice(0, 7)}-01` : null;
      const ends = row.ends_on ?? null;
      const nextPrices = ((pr.data ?? []) as Price[]).map(x => ({ ...x, amount: Number(x.amount) }));
      const nextPays = ((pay.data ?? []) as Pay[]).map(x => ({ ...x, amount: Number(x.amount) }));
      const nextSubs = new Map(((sb.data ?? []) as (Sub & { month: string })[]).map(x => [x.month, x]));
      setCreated(createdM); setAddedLimited(!!d); setEndsOn(ends);
      setPayMode(pm); setPayModeFailed(pmFailed); setShirt(sh);
      setPrices(nextPrices); setPays(nextPays); setSubs(nextSubs);
      if (pmFailed) memoScope?.forget(player.id);
      remember({ prices: nextPrices, pays: nextPays, subs: nextSubs, created: createdM, addedLimited: !!d, endsOn: ends, payMode: pm, payModeFailed: pmFailed, shirt: sh });
    })().catch(fail);
    return () => { live = false; };
  }, [player.id, reload, activeView, memoScope, remember]);

  useEffect(() => {
    let live = true;
    const publish = (log: StatusLogPoint[]) => {
      if (!live || !activeView()) return;
      setStatusLog(log);
      remember({ statusLog: log });
    };
    if (activeView()) Promise.resolve(supabase.from('player_status_log').select('status, on_date, created_at').eq('player_id', player.id).limit(200))
      .then(r => publish(!r.error ? ((r.data ?? []) as StatusLogPoint[]) : []), () => publish([]));
    return () => { live = false; };
  }, [player.id, status, reload, activeView, remember]);

  useEffect(() => {
    let live = true;
    if (activeView()) void (async () => {
      const r = await supabase.rpc('player_photo_get', { p: player.id });
      if (live && activeView() && !r.error) {
        const photo = ((r.data ?? {}) as { photo?: string | null }).photo ?? null;
        setPhoto(photo); remember({ photo });
      }
    })().catch(() => { /* Photo is optional. */ });
    return () => { live = false; };
  }, [player.id, activeView, remember]);
  useEffect(() => { if (activeView()) prefetchPoints(player.id); }, [player.id, activeView]); // вкладка «Баллы» открывается без пустого экрана

  if (memoScope && !memoScope.active()) return null;
  if (error) return <Failure title={tr('Не удалось загрузить игрока')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={<BackNav onBack={onBack} managed={managed} />} />;
  // признак группы сильнее ее названия (#1008); пока он не задан, действует правило по названию
  const hasSub = groupHasSubscription({ name: player.group_name, has_subscription: player.group_has_subscription });
  const payMonths = (pays ?? []).map(x => ({ amount: x.amount, month: payMonthOf(x) }));
  const isPausedMonth = pausedMonthTest(statusLog);
  const afterLeft = afterLeftMonthTest(status, statusLog, endsOn);
  const gotIn = (m: string) => (pays ?? []).filter(p => payMonthOf(p) === m).reduce((s, p) => s + p.amount, 0);
  const currentJersey = player.jersey_number !== null && player.jersey_team === playerTeam(player.group_name) && player.jersey_season_start === seasonStart(today()) ? player.jersey_number : null;

  return (
    <main className="page ks-calm">
      <BackNav onBack={onBack} managed={managed} />
      <div className="ks-line" style={{ margin: "8px 0 4px", justifyContent: "flex-start", flexWrap: "nowrap" }}>
        {photo ? <img className="ks-avatar lg ks-avatar-photo" src={`data:image/jpeg;base64,${photo}`} alt={tr('Фото игрока')} /> : <Avatar name={player.full_name} large />}
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1 style={{ margin: 0, overflowWrap: 'anywhere' }}>{player.full_name}</h1>
          <p className="muted">{[player.external_id, player.group_name ?? tr('без группы')].filter(Boolean).join(' · ')}</p>
          {player.primary_position && <p className="muted">{tr('Позиция: {primary_position}', { primary_position: player.primary_position })}</p>}
          {currentJersey !== null ? <p className="muted">{tr('Игровой номер: {currentJersey}', { currentJersey })}</p> : shirt && <p className="muted">{tr('Номер: {shirt}', { shirt })}</p>}
          <p className="muted">{player.birth_date ? tr('Дата рождения: {x}', { x: fmtDate(player.birth_date) }) : tr('Дата рождения не указана')}</p>
        </div>
      </div>
      <PlayerStatusPanel playerId={player.id} status={status} externalId={player.external_id} onChanged={st => { if (activeView()) { setStatus(st); onStatus?.(st); } }} />
      <PlayerPayMode playerId={player.id} memoScope={memoScope} playerClubId={playerClubId} />
      <PlayerParentTelegram key={`${player.id}:${player.group_id ?? ''}:${status}`} playerId={player.id} withdrawOnly={!player.group_id || status !== 'active'} openContact={manualContactOpen} />
      <button type="button" className="ks-btn secondary" onClick={onEdit}>{tr('Изменить данные')}</button>

      <SectionTabs label={tr('Раздел карточки')} value={tab} onChange={setTab}
        header={tabs => <div className="ks-player-card-tabs">{tabs}</div>} items={[
        { value: 'sub', label: tr('Абонемент') }, { value: 'dues', label: tr('К оплате') }, { value: 'sessions', label: tr('Занятия') }, { value: 'attend', label: tr('Посещения') },
        { value: 'equip', label: tr('Экипировка') }, { value: 'matches', label: tr('Матчи') }, { value: 'points', label: tr('Баллы') }, { value: 'progress', label: tr('Прогресс') },
      ]}>
      <div style={{ height: 12 }} />
      {tab === 'dues' && <PlayerDues embedded player={{ id: player.id, full_name: player.full_name, group_id: player.group_id, groups: player.group_name ? { name: player.group_name } : null, status }} />}
      {tab === 'sessions' && <SessionsTab playerId={player.id} />}
      {tab === 'attend' && <PlayerAttendanceTab playerId={player.id} />}
      {tab === 'equip' && <EquipmentTab playerId={player.id} staff />}
      {tab === 'matches' && <MatchesTab playerId={player.id} />}
      {tab === 'points' && <PointsTab playerId={player.id} />}
      {tab === 'progress' && <PlayerProgress playerId={player.id} />}
      {tab === 'sub' && !hasSub && (
        <div className="ks-card">
          <p>{tr('У этой группы нет абонемента: оплата идет за занятия.')}</p>
          <button type="button" className="ks-btn secondary" onClick={() => setTab('dues')}>{tr('Открыть «К оплате»')}</button>
        </div>
      )}
      {(tab === 'sub' || tab === 'dues') && payModeFailed && <p className="error" role="alert">{tr('Не удалось загрузить тип оплаты игрока: месяцы абонемента могут быть показаны неверно. Закройте и откройте карточку еще раз.')}</p>}
      {tab === 'sub' && payMode?.pay_mode === 'per_visit' && payMode.pay_mode_from && (
        <p className="muted" style={{ margin: '0 0 8px' }}>{tr('С {x} игрок платит за визит: абонемент не начисляется. Визиты и оплата во вкладке «К оплате». Месяцы до этой даты ниже.', { x: fmtDate(payMode.pay_mode_from) })}</p>
      )}
      {tab === 'sub' && payMode?.pay_mode === 'subscription' && payMode.pay_mode_from && payMode.pay_mode_until && (
        <p className="muted" style={{ margin: '0 0 8px' }}>{tr('С {from} по {until} (не включая) игрок платил за визит: абонемент за эти месяцы не начисляется. С {until} снова абонемент.', { from: fmtDate(payMode.pay_mode_from), until: fmtDate(payMode.pay_mode_until) })}</p>
      )}
      {tab === 'sub' && hasSub && (pays === null ? <Loading /> : visibleMonths(months, firstMonth(addedLimited ? [] : [...subs.keys()], payMonths, created, DEBT_START), status !== 'active' ? lastMonth([...subs.keys()], payMonths, firstMonth(addedLimited ? [] : [...subs.keys()], payMonths, created, DEBT_START)) : null).filter(m => !((isPausedMonth(m) || afterLeft(m)) && gotIn(m) <= 0) && (m >= DEBT_START || gotIn(m) > 0) && !perVisitMonth(payMode, m)).map(m => {
        const tariff = player.group_id ? tariffFor(prices, player.group_id, m) : null;
        const got = gotIn(m);
        const sub = subs.get(m);
        const paidUp = !!sub?.written_off || !!sub?.discount || (tariff !== null && got >= tariff);
        return (
          <Row key={`${m}|${got}`} player={{ id: player.id, full_name: player.full_name }} title={monthName(m)} month={m} tariff={tariff} got={got} sub={sub} paidUp={paidUp} advance={m < DEBT_START || (m > monthIso(new Date()) && !nextDue)} open={openMonth === m} onOpen={() => setOpenMonth(openMonth === m ? null : m)} onSaved={() => { if (activeView()) { setOpenMonth(null); setReload(n => n + 1); } }} />
        );
      }))}
      </SectionTabs>
    </main>
  );
}
