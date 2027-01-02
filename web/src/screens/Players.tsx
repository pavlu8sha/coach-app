import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useGroupOrder } from '../lib/groupOrder';
import { errMsg, fmtDate, groupHasSubscription, today } from '../lib/coach';
import { useUpcomingBirthdays, type BirthdayScope } from '../lib/upcomingBirthdays';
import { useClubSettings } from '../lib/clubSettings';
import { nextMonthDueFor } from '../lib/nextMonth';
import { isMissingColumn, perVisitMonth, type PayMode } from '../lib/payMode';
import { statusLabel, statusTone, type PlayerStatus } from '../lib/playerStatus';
import { supabase } from '../lib/supabase';
import { settingsClub } from '../lib/settingWrite';
import { createPlayerCardMemoScope, usePlayerMemoViewActive, type PlayerCardMemoScope } from '../lib/playerCardMemo';
import { useNav, useNavState } from '../nav';
import { EmptyState, ListRow, Pill, SearchInput, type Tone } from '../ui/components';
import { FilterSheet } from '../ui/FilterSheet';
import StaffPlayerAvatar, { createStaffPhotoQueue } from '../ui/StaffPlayerAvatar';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { paidInFull, monthlyTariffs, type MonthlyPrice as Price } from '../lib/monthlyFinance';
import PlayerCard, { type CardPlayer } from './PlayerCard';
import PlayerEdit, { type PlayerForm } from './PlayerEdit';
import GuardianCoverage, { CoverageLoading } from './GuardianCoverage';
import PlayersImport from './PlayersImport';
import { tr } from '../i18n';

interface ProfileRow { first_name: string | null; last_name: string | null; primary_position: string | null; jersey_number: number | null; jersey_team: string | null; jersey_season_start: string | null }
interface Row extends Partial<PayMode> { id: string; club_id?: string | null; full_name: string; group_id: string | null; birth_date: string | null; status: PlayerStatus; external_id: string | null; joined_on?: string | null; player_profiles: ProfileRow | ProfileRow[] | null }
interface GroupRow { id: string; name: string; club_id: string; has_subscription?: boolean | null }
interface Sub { player_id: string; discount: boolean; written_off: boolean }
type StatusFilter = 'active' | 'paused' | 'inactive' | 'trial' | 'all';
// «Пробный» (#707, решение Павла 17.12.2026): открытая заявка на пробную (trials), как «В работе» в «Заявках»; это не статус игрока.
interface TrialRow { id: string; full_name: string; birth_year: number | null; status: string; stage: string | null; starts_at: string | null; created_at: string; groups: { name: string } | null }
const OPEN_TRIAL = ['new', 'contacted', 'trial'];

const calendarMonth = () => today().slice(0, 7) + '-01';
/** Месяц статуса: календарный; с N-го числа (payments.nextMonthDay, по умолчанию 22) следующий, он уже считается долгом, а не оплатой «вперед» (0230). */
const statusMonth = (nextDue: boolean) => {
  const [y, m] = calendarMonth().split('-').map(Number);
  return nextDue ? new Date(y, m, 1).toLocaleDateString('en-CA') : calendarMonth();
};
const monthLabel = (month: string) => new Date(month + 'T12:00:00').toLocaleDateString('ru', { month: 'numeric', year: '2-digit' });

/** Статус оплаты абонемента за месяц: как в «Оплатах за месяц» (списано и скидка считаются оплаченным). */
function payState(got: number, tariff: number | null, sub?: Sub): { tone: Tone; label: string } {
  if (sub?.written_off) return { tone: 'neutral', label: tr('Списано') };
  if (sub?.discount && got > 0 && !paidInFull(got, tariff)) return { tone: 'success', label: tr('Скидка') };
  if (tariff !== null && got >= tariff) return { tone: 'success', label: tr('Оплачено') };
  if (got > 0) return { tone: 'warning', label: tr('Частично') };
  return { tone: 'danger', label: tr('Не платил') };
}

// «Игроки» для администратора: поиск, фильтры, статус оплаты за текущий месяц. Права проверяет база (администратор читает все).
export function VerifiedPlayers({ coverageBack }: { coverageBack?: () => void } = {}) {
  const coverageOnly = coverageBack !== undefined;
  const [attempt, setAttempt] = useState(0);
  const [access, setAccess] = useState<PlayerCardMemoScope | 'denied' | 'retry' | null>(null);
  useLayoutEffect(() => {
    let live = true;
    let invalid = false;
    let observed: string | undefined;
    let verified: string | undefined;
    let scope: PlayerCardMemoScope | undefined;
    setAccess(null);
    const retire = () => {
      if (!live) return;
      invalid = true;
      scope?.revoke();
      setAccess('denied');
    };
    const sub = supabase.auth.onAuthStateChange?.((event, session) => {
      const id = session?.user?.id;
      if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !id)
        || (id && ((observed && id !== observed) || (verified && id !== verified)))
        || (event === 'USER_UPDATED' && verified)) {
        retire();
      } else if (id) observed = id;
    });
    const active = () => live && !invalid;
    void (async () => {
      const auth = await supabase.auth.getUser();
      if (!active()) return;
      if (auth.error) { setAccess('retry'); return; }
      verified = auth.data.user?.id;
      if (!verified || (observed && observed !== verified)) { retire(); return; }
      const staff = await supabase.from('users').select('id, is_admin, club_id').eq('id', verified).maybeSingle();
      if (!active()) return;
      if (staff.error) { setAccess('retry'); return; }
      if (!staff.data?.is_admin || staff.data.id !== verified) { retire(); return; }
      // The coverage RPC requires an explicit club; never use the generic
      // settings fallback for the shortcut from Requests.
      if (coverageOnly && (typeof staff.data.club_id !== 'string' || !staff.data.club_id)) { retire(); return; }
      const club = staff.data.club_id || (await settingsClub()).id;
      if (!active()) return;
      scope = createPlayerCardMemoScope(verified, typeof club === 'string' && club.length > 0 ? club : null);
      setAccess(scope);
    })().catch(() => { if (active()) setAccess('retry'); });
    return () => {
      live = false;
      scope?.revoke();
      sub?.data.subscription.unsubscribe();
    };
  }, [attempt, coverageOnly]);
  const coverageReturn = coverageBack && <BackNav managed onBack={coverageBack} />;
  if (access === 'denied') return <main className="page">{coverageReturn}<p role="alert">{tr('Нет прав на это действие.')}</p></main>;
  if (access === 'retry') return <Failure title={tr('Не удалось загрузить игроков')} text={tr('Не удалось загрузить данные')} onRetry={() => setAttempt(n => n + 1)} back={coverageReturn} />;
  if (access?.active()) return coverageBack
    ? <GuardianCoverage key={access.epoch} back={coverageBack} isScopeActive={access.active} fromRequests />
    : <Players key={access.epoch} memoScope={access} />;
  if (coverageBack) return <main className="page guardian-coverage">{coverageReturn}<h1>{tr('Игроки · Привязки родителей')}</h1><CoverageLoading /></main>;
  return <Loading title={tr('Игроки')} />;
}

// Read-only, transient Players view opened by the Attention signal. Do not
// mount the ordinary Players/payment list (it has a different cap and purpose).
export function UpcomingBirthdays({ scope, groups }: { scope?: BirthdayScope; groups: { id: string; name: string }[] }) {
  const [reload, setReload] = useState(0);
  const result = useUpcomingBirthdays(scope, true, reload);
  const title = tr('Дни рождения на неделю');
  if (!scope || !scope.current() || scope.signal.aborted) return <Failure title={title} text={tr('Нет прав на это действие.')} onRetry={() => setReload(n => n + 1)} />;
  if (!result) return <Loading title={title} />;
  if ('error' in result) return <Failure title={title} text={tr('Не удалось загрузить данные')} onRetry={() => setReload(n => n + 1)} />;
  const { start, end, rows } = result.week;
  const names = new Map(groups.map(g => [g.id, g.name]));
  return <main className="page">
    <h1>{title}</h1>
    <p className="muted">{tr('С {from} по {to} · 7 дней', { from: fmtDate(start), to: fmtDate(end) })}</p>
    <p className="ks-label">{tr('Игроков с днем рождения: {n}', { n: rows.length })}</p>
    {rows.length === 0 ? <EmptyState icon="users" title={tr('В этот период нет дней рождения')} /> : rows.map(row =>
      <ListRow key={row.id} title={row.name!} sub={[fmtDate(row.day), ...(row.groupId && names.get(row.groupId) ? [names.get(row.groupId)!] : [])]} />
    )}
  </main>;
}

export default function Players({ memoScope }: { memoScope?: PlayerCardMemoScope } = {}) {
  const scopeActive = usePlayerMemoViewActive(memoScope);
  const [photoQueue] = useState(createStaffPhotoQueue);
  const [players, setPlayers] = useState<Row[] | null>(null);
  const [hasJoinedColumn, setHasJoinedColumn] = useState(false); // 0251 применена: колонка players.joined_on читается
  const { sortGroups, groupByGroupName } = useGroupOrder();
  const [rawGroups, setGroups] = useState<GroupRow[]>([]);
  const groups = useMemo(() => sortGroups(rawGroups), [rawGroups, sortGroups]);
  const [paid, setPaid] = useState<Map<string, number>>(new Map());
  const [subs, setSubs] = useState<Map<string, Sub>>(new Map());
  const [prices, setPrices] = useState<Price[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // Фильтры живут в записи списка (entry: 0) и возвращаются при «Назад» из карточки. Поиск на диск не пишем: в нем могут быть имена детей.
  const nav = useNav();
  const [q, setQ] = useNavState('q', '', { entry: 0 });
  const [gidPick, setGid] = useNavState('gid', '', { entry: 0, persist: { kind: 'uuid' } });
  const [status, setStatus] = useNavState<StatusFilter>('status', 'active', { entry: 0, persist: { kind: 'enum', values: ['active', 'paused', 'inactive', 'trial', 'all'] } });
  const [onlyUnpaid, setOnlyUnpaid] = useNavState('onlyUnpaid', false, { entry: 0, persist: { kind: 'bool' } });
  const [years, setYears] = useNavState<string[]>('years', [], { entry: 0, persist: { kind: 'list', item: { kind: 'slug' }, max: 40 } });
  const [sheet, setSheet] = useState(false);
  const [trials, setTrials] = useState<{ rows: TrialRow[] } | { error: true } | null>(null);
  const settings = useClubSettings();
  const month = statusMonth(nextMonthDueFor(settings.values));

  useEffect(() => {
    if (!settings.loaded) return; // месяц зависит от настройки клуба
    let live = true;
    const active = () => live && scopeActive();
    if (active()) void (async () => {
      const g = await supabase.from('groups').select('id, name, club_id, has_subscription').order('name');
      if (!active()) return;
      // тип оплаты (0200, 0229): без миграции колонок нет — читаем прежние; настоящий сбой — ошибка экрана
      const profile = 'player_profiles(first_name, last_name, primary_position, jersey_number, jersey_team, jersey_season_start)';
      const base = 'id, club_id, full_name, group_id, birth_date, status, external_id';
      const selectPlayers = (cols: string) => supabase.from('players').select(`${base}, ${cols}${profile}`).order('full_name').limit(1000) as unknown as PromiseLike<{ data: Row[] | null; error: { code?: string; message: string } | null }>;
      // дата вступления (0251): без миграции колонки нет — читаем без нее, поле в форме скрыто
      let p = await selectPlayers('joined_on, pay_mode, pay_mode_from, pay_mode_until, ');
      if (!active()) return;
      const joinedLoaded = !p.error;
      if (p.error && isMissingColumn(p.error)) p = await selectPlayers('pay_mode, pay_mode_from, pay_mode_until, ');
      if (!active()) return;
      if (p.error && isMissingColumn(p.error)) p = await selectPlayers('pay_mode, pay_mode_from, ');
      if (!active()) return;
      if (p.error && isMissingColumn(p.error)) p = await selectPlayers('');
      if (!active()) return;
      const [pr, pay, sb] = await Promise.all([
        supabase.from('prices').select('group_id, amount, valid_from, valid_to').eq('kind', 'subscription'),
        supabase.from('payments').select('player_id, amount').eq('pay_month', month).limit(1000),
        supabase.from('subscriptions').select('player_id, discount, written_off').eq('month', month).limit(1000),
      ]);
      if (!active()) return;
      const bad = g.error ?? p.error ?? pr.error ?? pay.error ?? sb.error;
      if (bad) return setError(errMsg(bad));
      const m = new Map<string, number>();
      ((pay.data ?? []) as { player_id: string; amount: number }[]).forEach(x => m.set(x.player_id, (m.get(x.player_id) ?? 0) + Number(x.amount)));
      setGroups((g.data ?? []) as GroupRow[]);
      setHasJoinedColumn(joinedLoaded);
      setPlayers((p.data ?? []) as Row[]);
      setPrices(((pr.data ?? []) as Price[]).map(x => ({ ...x, amount: Number(x.amount) })));
      setPaid(m);
      setSubs(new Map(((sb.data ?? []) as Sub[]).map(x => [x.player_id, x])));
    })().catch(e => { if (active()) setError(errMsg(e)); });
    return () => { live = false; };
  }, [reload, settings.loaded, month, scopeActive]);

  // открытые заявки грузятся только для фильтра «Пробные»; ответ после смены фильтра не применяется
  useEffect(() => {
    if (status !== 'trial') { setTrials(null); return; }
    let alive = true;
    setTrials(null);
    Promise.resolve(supabase.from('trials').select('id, full_name, birth_year, status, stage, starts_at, created_at, groups(name)').order('created_at', { ascending: false }).limit(300)).then(r => {
      if (!alive || !scopeActive()) return;
      setTrials(r.error ? { error: true } : { rows: ((r.data ?? []) as unknown as TrialRow[]).filter(t => OPEN_TRIAL.includes(t.status)) });
    }, () => { if (alive && scopeActive()) setTrials({ error: true }); });
    return () => { alive = false; };
  }, [status, reload, scopeActive]);

  const gid = groups.some(g => g.id === gidPick) ? gidPick : ''; // после перезагрузки группы может уже не быть
  const groupName = useMemo(() => new Map(groups.map(g => [g.id, g.name])), [groups]);
  const groupById = useMemo(() => new Map(groups.map(g => [g.id, g])), [groups]);
  const allYears = useMemo(() => [...new Set((players ?? []).map(p => p.birth_date?.slice(0, 4)).filter((y): y is string => Boolean(y)))].sort().reverse(), [players]);
  const hasNoDate = (players ?? []).some(p => !p.birth_date);

  // у группы без абонемента (признак has_subscription, а пока его нет — индивидуальные и вратарские по названию) платят за занятия
  const tariff = useMemo(() => monthlyTariffs(prices, month), [prices, month]);
  const searchText = useMemo(() => new Map((players ?? []).map(p => [
    p, `${p.full_name} ${p.external_id ?? ''} ${groupName.get(p.group_id ?? '') ?? ''}`.toLowerCase(),
  ])), [players, groupName]);
  const noSub = (p: Row) => !groupHasSubscription(groupById.get(p.group_id ?? ''));
  const state = (p: Row) => noSub(p) ? { tone: 'neutral' as Tone, label: tr('Без абонемента') }
    : perVisitMonth({ pay_mode: p.pay_mode ?? null, pay_mode_from: p.pay_mode_from ?? null, pay_mode_until: p.pay_mode_until ?? null }, month) ? { tone: 'neutral' as Tone, label: tr('За визит') }
    : payState(paid.get(p.id) ?? 0, p.group_id ? tariff(p.group_id) : null, subs.get(p.id));
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (players ?? []).filter(p => {
      if (status === 'trial') return false; // пробные — заявки, список ниже
      if (status !== 'all' && p.status !== status) return false;
      if (gid && p.group_id !== gid) return false;
      if (years.length && !years.includes(p.birth_date?.slice(0, 4) ?? 'none')) return false;
      if (needle && !searchText.get(p)?.includes(needle)) return false;
      if (onlyUnpaid) {
        if (p.status !== 'active') return false;
        const { tone } = state(p);
        return tone === 'danger' || tone === 'warning';
      }
      return true;
    });
  }, [players, q, gid, status, years, onlyUnpaid, paid, subs, tariff, searchText, groupById, month]);

  if (memoScope && !memoScope.active()) return null;
  if (memoScope && nav.top.screen === 'guardian.coverage') {
    return <GuardianCoverage back={() => nav.back()} isScopeActive={scopeActive} />;
  }
  if (error) return <Failure title={tr('Не удалось загрузить игроков')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!players) return <Loading title={tr('Игроки')} />;
  const done = () => {
    nav.backToRoot();
    setReload(n => n + 1);
  };
  if (nav.top.screen === 'import') {
    return <PlayersImport groups={groups} onBack={() => nav.back()} onChanged={() => setReload(n => n + 1)} onDone={() => nav.backToRoot()} />;
  }
  // Карточка и правка — вложенные экраны стека; игрока берем из уже загруженного списка по id
  const topId = nav.top.params.id;
  const found = topId ? players.find(p => p.id === topId) : undefined;
  const profileOf = (p: Row): ProfileRow => (Array.isArray(p.player_profiles) ? p.player_profiles[0] : p.player_profiles) ?? { first_name: null, last_name: null, primary_position: null, jersey_number: null, jersey_team: null, jersey_season_start: null };
  const asCard = (p: Row): CardPlayer => ({ ...profileOf(p), id: p.id, full_name: p.full_name, birth_date: p.birth_date, group_id: p.group_id, status: p.status, external_id: p.external_id, group_name: groupName.get(p.group_id ?? '') ?? null, group_has_subscription: groupById.get(p.group_id ?? '')?.has_subscription ?? null });
  const openCard = (p: Row) => nav.push('card', { id: p.id });
  if (nav.top.screen === 'edit') {
    if (topId && !found) return <Loading title={tr('Игроки')} />; // игрока уже нет в списке: вернемся к списку
    const initial: PlayerForm = found
      ? { ...profileOf(found), id: found.id, full_name: found.full_name, birth_date: found.birth_date, group_id: found.group_id, status: found.status, external_id: found.external_id, joined_on: found.joined_on }
      : { full_name: '', first_name: null, last_name: null, primary_position: null, jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: null, group_id: null, status: 'active', external_id: null, joined_on: hasJoinedColumn ? null : undefined };
    return <main className="page ks-edit ks-calm"><PlayerEdit key={topId ?? 'new'} initial={initial} groups={groups}
      clubId={groups[0]?.club_id ?? null} actorId={memoScope?.uid} isActorCurrent={scopeActive} onDone={done} onCancel={() => nav.back()}
      onTransferred={() => {
        if (!topId || !scopeActive()) return;
        memoScope?.forget(topId);
        setReload(n => n + 1);
      }} /></main>;
  }
  if (nav.top.screen === 'card' && found) {
    return <PlayerCard managed player={asCard(found)} memoScope={memoScope} playerClubId={found.club_id} onBack={() => nav.back()} onStatus={() => setReload(n => n + 1)} onEdit={() => nav.push('edit', { id: found.id })} />;
  }
  const toggleYear = (y: string) => setYears(cur => (cur.includes(y) ? cur.filter(x => x !== y) : [...cur, y]));

  const statusNames: Record<StatusFilter, string> = { active: tr('Активные'), paused: tr('Пауза'), inactive: tr('Бывшие'), trial: tr('Пробные'), all: tr('Все') };
  const yearName = (y: string) => (y === 'none' ? tr('без даты') : y);
  const gName = gid ? groupName.get(gid) ?? '' : '';
  const count = (gid ? 1 : 0) + (status !== 'active' ? 1 : 0) + years.length;
  const reset = () => { setGid(''); setStatus('active'); setYears([]); };
  const Pillx = ({ label, onX }: { label: string; onX: () => void }) => (
    <span className="ks-pill-x">{label}<button type="button" aria-label={tr('Убрать {label}', { label })} onClick={onX}>✕</button></span>
  );

  return (
    <main className="page">
      <div className="ks-head">
        <h1>{tr('Игроки')}</h1>
        <button type="button" className="ks-btn sm" onClick={() => nav.push('edit')}>{tr('+ Добавить')}</button>
      </div>
      <SearchInput value={q} onChange={setQ} placeholder={tr('Поиск: ФИ, ID, группа')} label={tr('Поиск игроков')} suggestions={q.trim().length >= 2 ? list.slice(0, 8).map(p => p.full_name) : []} />
      <div className="ks-toolbar">
        {memoScope && <button type="button" className="ks-chip" onClick={() => nav.push('guardian.coverage')}>{tr('Привязки родителей')}</button>}
        <button type="button" className="ks-chip" onClick={() => setSheet(true)}>{count ? tr('Фильтры · {count}', { count }) : tr('Фильтры')}</button>
        <button type="button" className="ks-chip" aria-pressed={onlyUnpaid} onClick={() => setOnlyUnpaid(v => !v)}>{tr('Не оплатили')}</button>
        <button type="button" className="ks-chip" onClick={() => nav.push('import')}>{tr('Загрузить из таблицы')}</button>
      </div>
      {count > 0 && (
        <div className="ks-pills">
          {gid && <Pillx label={gName} onX={() => setGid('')} />}
          {status !== 'active' && <Pillx label={statusNames[status]} onX={() => setStatus('active')} />}
          {years.map(y => <Pillx key={y} label={yearName(y)} onX={() => toggleYear(y)} />)}
        </div>
      )}
      {sheet && (
        <FilterSheet showLabel={tr('Показать {listN}', { listN: list.length })} onReset={reset} onClose={() => setSheet(false)}>
          <label className="ks-label" htmlFor="pf-group">{tr('Группа')}</label>
          <select id="pf-group" className="ks-select" aria-label={tr('Группа')} value={gid} onChange={e => setGid(e.target.value)}>
            <option value="">{tr('Все группы')}</option>
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <label className="ks-label" htmlFor="pf-status">{tr('Статус')}</label>
          <select id="pf-status" className="ks-select" aria-label={tr('Статус')} value={status} onChange={e => setStatus(e.target.value as StatusFilter)}>
            {(Object.keys(statusNames) as StatusFilter[]).map(k => <option key={k} value={k}>{statusNames[k]}</option>)}
          </select>
          {(allYears.length > 0 || hasNoDate) && (
            <>
              <p className="ks-label">{tr('Год рождения (можно несколько)')}</p>
              <div className="ks-chips">
                {[...allYears, ...(hasNoDate ? ['none'] : [])].map(y => (
                  <button key={y} type="button" className="ks-chip" aria-pressed={years.includes(y)} onClick={() => toggleYear(y)}>{yearName(y)}</button>
                ))}
              </div>
            </>
          )}
        </FilterSheet>
      )}
      {status === 'trial' ? (
        <section aria-label={tr('Пробные')}>
          <h2 className="ks-list-head"><span>{tr('Пробные')}</span><span>{trials && 'rows' in trials ? trials.rows.length : ''}</span></h2>
          <p className="muted" style={{ marginBottom: 8 }}>{tr('Пробный — это заявка до зачисления. Вести ее: Еще → Заявки.')}</p>
          {trials === null ? <Loading /> : 'error' in trials ? (
            <p className="error">{tr('Не удалось загрузить заявки на пробную.')} <button type="button" className="ks-btn sm secondary" onClick={() => setReload(n => n + 1)}>{tr('Повторить')}</button></p>
          ) : trials.rows.length === 0 ? (
            <EmptyState icon="users" title={tr('Пробных сейчас нет.')} text={tr('Новые заявки появляются в «Заявках».')} />
          ) : (
            trials.rows.filter(t => !q.trim() || t.full_name.toLowerCase().includes(q.trim().toLowerCase())).map(t => (
              <ListRow
                key={t.id}
                avatar={t.full_name}
                title={t.full_name}
                sub={[[t.birth_year ? tr('{x} г.', { x: t.birth_year }) : null, t.groups?.name ?? null, t.starts_at ? tr('пробная {x}', { x: fmtDate(t.starts_at.slice(0, 10)) }) : null].filter(Boolean).join(' · ')].filter(Boolean)}
                end={<Pill tone="warning">{tr('Пробный')}</Pill>}
              />
            ))
          )}
        </section>
      ) : (<>
      <h2 className="ks-list-head"><span>{tr('Игроки')}</span><span>{list.length}</span></h2>
      <p className="muted" style={{ marginBottom: 8 }}>{tr('Статус оплаты за {x}', { x: monthLabel(month) })}</p>
      {list.length === 0 ? (
        <EmptyState icon="users" title={tr('Никого не нашли')} text={tr('Измените поиск или фильтры.')} />
      ) : (
        groupByGroupName(list, p => groupName.get(p.group_id ?? '') ?? tr('без группы')).map(([team, items]) => (
          <details className="ks-group" key={team} open={!!q.trim()}>
            <summary><div className="ks-line"><b>{team}</b><span className="muted">{tr('{itemsN} игр.', { itemsN: items.length })}</span></div></summary>
            {items.map(p => {
              const s = state(p);
              // название группы уже в заголовке списка: отдельная строка с ним делала карточку выше
              return (
                <ListRow
                  key={p.id}
                  avatar={p.full_name}
                  avatarContent={memoScope ? <StaffPlayerAvatar key={p.id} playerId={p.id} name={p.full_name} queue={photoQueue} isActive={scopeActive} /> : undefined}
                  title={p.full_name}
                  sub={[[p.external_id, p.birth_date ? tr('р. {x}', { x: fmtDate(p.birth_date) }) : null].filter(Boolean).join(' · ')].filter(Boolean)}
                  end={p.status !== 'active' ? <Pill tone={statusTone(p.status)}>{statusLabel(p.status)}</Pill> : <Pill tone={s.tone} dot>{s.label}</Pill>}
                  onClick={() => openCard(p)}
                />
              );
            })}
          </details>
        ))
      )}
      </>)}
    </main>
  );
}
