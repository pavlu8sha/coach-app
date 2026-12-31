import { clubCity } from '../lib/clubTime';
import { useEffect, useRef, useState } from 'react';
import { useGroupOrder } from '../lib/groupOrder';
import { groupPlaysMatches, matchTeam, rosterGroups, type CoachGroup, errMsg } from '../lib/coach';
import { FILTER_LABEL, LIFECYCLE_LABEL, activityLine, feeAllowed, feeText, fmtWhen, parseFee, matchesFilter, fromTbilisiLocal, responseText, rsvpError, toTbilisiLocal, type Lifecycle, type RsvpResponse, type SummaryFilter } from '../lib/matchRsvp';
import { supabase } from '../lib/supabase';
import { useServerTimeReached } from '../lib/serverClock';
import { useTodayMutations } from '../lib/todayMutationScope';
import { Avatar, Pill } from '../ui/components';
import { PlayerSearch } from '../ui/PlayerSearch';
import { useNav } from '../nav';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { eventTitle, isClosed, type EventRow } from './Events';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

export interface RsvpMatch { id: string; team: string; opponent: string | null; starts_at: string | null; lifecycle_status: Lifecycle; kind: string | null; venue: string | null; address: string | null; notes: string | null; tournament_id: string | null }
interface Summary { invited: number; yes: number; no: number; unanswered: number; reminders: number; last_reminder_at: string | null }
interface RosterRow { player_id: string; full_name: string; group_name: string | null; status: string; response: RsvpResponse | null; responded_by_name: string | null; responded_by_coach: boolean; responded_at: string | null; answer_until: string | null }

const COLS = 'id, team, opponent, starts_at, lifecycle_status, kind, venue, address, notes, tournament_id';
export type Note = { ok: boolean; text: string };
const TONE: Record<Lifecycle, 'success' | 'warning' | 'danger' | 'neutral'> = { published: 'success', draft: 'warning', cancelled: 'danger', legacy: 'neutral' };
const title = (m: RsvpMatch) => (m.opponent ? `${m.team} · ${m.opponent}` : tr('{team} · соперник не указан', { team: m.team }));

type Loaded<T> = { status: 'loading' } | { status: 'error'; text: string } | { status: 'ok'; data: T };
/**
 * Независимая загрузка одного блока карточки матча (#768): состояния loading / ok / error, ошибка Supabase и отклоненный Promise
 * не превращаются в пустые данные. Ответ устаревшего запроса (смена матча, повторная загрузка, «Повторить») отбрасывается.
 * При обновлении (`version`) прежние данные остаются до ответа, при ошибке нового запроса показывается ошибка, а не старые данные.
 */
function useLoad<T>(key: string, version: number, enabled: boolean, fetcher: () => PromiseLike<{ data: T | null; error: unknown }>): [Loaded<T>, () => void] {
  const [st, setSt] = useState<{ key: string; res: Loaded<T> } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void (async () => {
      try {
        const r = await fetcher();
        if (!alive) return;
        if (r.error) setSt({ key, res: { status: 'error', text: errMsg(r.error) } }); else setSt({ key, res: { status: 'ok', data: r.data as T } });
      } catch (e) {
        if (!alive) return;
        setSt({ key, res: { status: 'error', text: errMsg(e) } });
      }
    })();
    return () => { alive = false; };
    // fetcher замыкает key и actions текущего рендера; перезапуск только по ключу, версии и повтору
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version, attempt, enabled]);
  const res: Loaded<T> = st && st.key === key ? st.res : { status: 'loading' };
  return [res, () => { setSt(null); setAttempt(n => n + 1); }];
}

/** Ошибка отдельного блока с повтором (не пустое состояние). */
function BlockError({ title, text, onRetry, label = tr('Повторить') }: { title: string; text: string; onRetry: () => void; label?: string }) {
  return (
    <div role="alert" className="ks-card">
      <p className="ks-error">{title}</p>
      <p className="muted">{text}</p>
      <button type="button" className="ks-btn secondary" onClick={onRetry}>{label}</button>
    </div>
  );
}

/**
 * Создание матча с подтверждением (черновик + состав). После создания родитель-экран открывает единый экран матча
 * («Состав и ответы» и «Результат», CoachMatches); отдельного списка «Матчи с подтверждением» больше нет (PR 3).
 * Все правила (кто может, сроки, лимит напоминаний) проверяет база; здесь только вызовы.
 */
export function RsvpCreate({ groups, all, preset, onBack, onCreated }: { groups: CoachGroup[]; all: boolean; preset?: string; onBack: () => void; onCreated: (id: string, note: Note) => void }) {
  const { compareGroups } = useGroupOrder();
  // команда матча: «U13» (все группы возраста) или группа «U13-A», «U13-B» (как в «Добавить матч», миграция 0193)
  const names = groups.filter(groupPlaysMatches).map(g => g.name);
  const teams = [...new Set([...names.map(matchTeam), ...names.filter(n => /-[A-Z]$/.test(n))])].sort(compareGroups);
  const [team, setTeam] = useState(teams[0] ?? '');
  const [kind, setKind] = useState<'friendly' | 'game'>(preset ? 'game' : 'friendly'); // из карточки события сразу «матч чемпионата» этого события
  const [opp, setOpp] = useState('');
  const [when, setWhen] = useState('');
  const [venue, setVenue] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [tour, setTour] = useState(preset ?? '');
  const [fee, setFee] = useState('');
  const [guestFee, setGuestFee] = useState('');
  const [events, setEvents] = useState<EventRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      const r = await supabase.rpc('event_list');
      if (!r.error) setEvents((r.data ?? []) as EventRow[]);
    })();
  }, []);
  // события, куда можно добавить игру, те же, что в «Добавить матч»: идущие, своих команд тренера (у администратора и тренера всех команд любые);
  // команда события может быть и «U9», и «U9-B», поэтому сверяем и с названием группы, и с командой без буквы
  const tours = events.filter(e => !isClosed(e) && (all || groups.some(g => g.name === e.team || matchTeam(g.name) === e.team)));
  const tourEvent = kind === 'game' ? events.find(e => e.id === tour) : undefined;
  const feeShown = feeAllowed(kind, tourEvent?.kind);
  const guestFeeShown = tourEvent?.kind === 'championship' || tourEvent?.kind === 'festival';
  const matchTeamName = tourEvent ? tourEvent.team : team; // игра события получает команду события, как в event_add_game
  // у команды с буквой («U13-B») состав только ее группы, у команды без буквы («U13») все группы возраста
  const teamGroups = rosterGroups(team, groups);
  const save = async () => {
    if (!team || !when) return setError(tr('Выберите команду и укажите дату и время.'));
    const f = feeShown ? parseFee(fee) : { value: null };
    if ('error' in f) return setError(f.error);
    const guest = guestFeeShown && guestFee.trim() !== '' ? parseFee(guestFee) : { value: null };
    if ('error' in guest) return setError(guest.error);
    if (guest.value != null && guest.value <= 0) return setError(tr('Укажите взнос с игрока больше нуля.'));
    setBusy(true);
    setError(null);
    const c = await supabase.from('clubs').select('id').limit(1);
    const club = ((c.data ?? []) as { id: string }[])[0]?.id;
    if (!club) { setBusy(false); return setError(tr('Клуб не найден')); }
    const r = await supabase.rpc(guest.value != null ? 'match_rsvp_create_guest_draft' : 'match_rsvp_create_draft', {
      p_club: club, p_kind: kind, p_team: matchTeamName, p_opponent: opp, p_starts_at: fromTbilisiLocal(when),
      p_venue: venue, p_address: address, p_notes: notes, p_tournament: kind === 'game' && tour ? tour : null,
      // сумма передается, только если введена: так создание работает и до применения миграции 0226
      ...(f.value != null ? { p_fee: f.value } : {}),
      ...(guest.value != null ? { p_guest_fee: guest.value } : {}),
    });
    if (r.error) { setBusy(false); return setError(rsvpError(r.error.message)); }
    // Состав добавляется сразу (ТЗ §1): у чемпионата — список события, иначе основная группа или все группы команды.
    // Если не вышло, черновик все равно создан, состав можно заполнить кнопкой на экране матча.
    const id = String(r.data);
    const seeds: Record<string, unknown>[] = kind === 'game' && tour ? [{ m: id }]
      : teamGroups.map(g => ({ m: id, p_group: g.id }));
    let added = 0;
    let seedError: string | null = null;
    for (const a of seeds) {
      const sr = await supabase.rpc('match_rsvp_seed', a);
      if (sr.error) { seedError = rsvpError(sr.error.message); break; }
      added += Number(sr.data ?? 0);
    }
    setBusy(false);
    // Результат показываем на экране матча: тренер видит, сколько игроков добавлено, или почему состав не заполнился
    onCreated(id, seedError ? { ok: false, text: tr('Черновик создан, но состав не добавлен: {seedError}. Нажмите «Заполнить состав» или добавьте игроков поиском.', { seedError }) }
      : seeds.length === 0 ? { ok: false, text: tr('Черновик создан, но группы команды не найдены. Добавьте игроков поиском ниже.') }
      : { ok: added > 0, text: added > 0 ? tr('Черновик создан, в состав добавлено игроков: {added}', { added }) : tr('Черновик создан, но в выбранных группах нет активных игроков. Добавьте игроков поиском ниже.') });
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Новый матч')}</h1>
      {tourEvent ? (
        <p className="muted" style={{ marginBottom: 8 }}>{tr('Команда: {team} (из события)', { team: tourEvent.team })}</p>
      ) : (
        <>
          <label className="ks-label" htmlFor="rs-team">{tr('Команда')}</label>
          <select id="rs-team" className="ks-select" value={team} onChange={e => setTeam(e.target.value)}>
            {teams.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </>
      )}
      <label className="ks-label" htmlFor="rs-kind">{tr('Тип')}</label>
      <select id="rs-kind" className="ks-select" value={kind} onChange={e => setKind(e.target.value as 'friendly' | 'game')}>
        <option value="friendly">{tr('Товарищеский матч')}</option>
        <option value="game">{tr('Матч чемпионата')}</option>
      </select>
      {kind === 'game' && (
        <>
          <label className="ks-label" htmlFor="rs-tour">{tr('Чемпионат или фестиваль')}</label>
          <select id="rs-tour" className="ks-select" value={tour} onChange={e => setTour(e.target.value)}>
            <option value="">{tr('Не выбран')}</option>
            {tours.map(e => <option key={e.id} value={e.id}>{eventTitle(e)} · {e.team}</option>)}
          </select>
        </>
      )}
      <label className="ks-label" htmlFor="rs-opp">{tr('Соперник')}</label>
      <input id="rs-opp" className="ks-input" value={opp} onChange={e => setOpp(e.target.value)} />
      <label className="ks-label" htmlFor="rs-when">{tr('Дата и время ({city})', { city: clubCity() })}</label>
      <input id="rs-when" className="ks-input" type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} />
      <label className="ks-label" htmlFor="rs-venue">{tr('Место')}</label>
      <input id="rs-venue" className="ks-input" value={venue} onChange={e => setVenue(e.target.value)} />
      <label className="ks-label" htmlFor="rs-addr">{tr('Адрес')}</label>
      <input id="rs-addr" className="ks-input" value={address} onChange={e => setAddress(e.target.value)} />
      <label className="ks-label" htmlFor="rs-notes">{tr('Заметка для родителей')}</label>
      <input id="rs-notes" className="ks-input" value={notes} onChange={e => setNotes(e.target.value)} />
      {guestFeeShown && (
        <>
          <label className="ks-label" htmlFor="rs-guest-fee">{tr('Гостевой взнос за матч, ₾')}</label>
          <input id="rs-guest-fee" className="ks-input" inputMode="decimal" value={guestFee} onChange={e => setGuestFee(e.target.value)} placeholder={tr('Без взноса')} />
          <p className="muted">{tr('Только для игравших, которых нет в заявке этого соревнования.')}</p>
        </>
      )}
      {feeShown && (
        <>
          <label className="ks-label" htmlFor="rs-fee">{tr('Взнос за матч, ₾')}</label>
          <input id="rs-fee" className="ks-input" inputMode="decimal" value={fee} onChange={e => setFee(e.target.value)} placeholder={tr('Без взноса')} />
          <p className="muted" style={{ fontSize: 13 }}>{tr('Родители увидят сумму в приглашении')}</p>
        </>
      )}
      {error && <p role="alert" className="ks-error">{error}</p>}
      <button type="button" className="ks-btn" disabled={busy} onClick={() => void save()}>{tr('Создать черновик')}</button>
    </main>
  );
}

// embedded: экран внутри единого экрана матча (раздел «Состав и ответы»): без своей кнопки «Назад» и заголовка; onLoaded сообщает актуальный матч
export function RsvpDetail({ id, groups, onBack, note, embedded = false, onLoaded, admin = false, onOpenResult }: { id: string; groups: CoachGroup[]; onBack: () => void; note?: Note; embedded?: boolean; onLoaded?: (m: RsvpMatch) => void; admin?: boolean; onOpenResult?: () => void }) {
  const { isCurrent, mutate } = useTodayMutations();
  const { ask: confirm, dialog } = useConfirm();
  const [m, setM] = useState<RsvpMatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<Note | null>(note ?? null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [newWhen, setNewWhen] = useState('');
  const [reason, setReason] = useState('');
  const [edit, setEdit] = useState<{ opponent: string; venue: string; address: string; notes: string; when: string; fee: string } | null>(null);
  const [fee, setFee] = useState<number | null>(null);
  const [guestFeeDraft, setGuestFeeDraft] = useState('');
  const [tourKind, setTourKind] = useState<string | undefined>(undefined); // вид события игры: у кубка взнос задается в матче
  const [filter, setFilter] = useState<SummaryFilter>('all');
  const [showHistory, setShowHistory] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (!isCurrent()) return;
        const r = await supabase.from('matches').select(COLS).eq('id', id).maybeSingle();
        if (!alive || !isCurrent()) return;
        if (r.error) return setError(errMsg(r.error));
        setM((r.data ?? null) as RsvpMatch | null);
        if (r.data) onLoaded?.(r.data as RsvpMatch);
        // сумма взноса читается отдельно: до применения миграции 0226 колонки нет, и это не должно ломать карточку
        const rm = r.data as RsvpMatch | null;
        if (rm?.tournament_id && rm.kind !== 'friendly') {
          const ev = await supabase.rpc('event_list');
          if (!alive || !isCurrent()) return;
          if (alive && !ev.error) setTourKind(((ev.data ?? []) as { id: string; kind: string }[]).find(e => e.id === rm.tournament_id)?.kind);
        }
        if (!isCurrent()) return;
        const f = await supabase.from('matches').select('fee').eq('id', id).maybeSingle();
        if (alive && isCurrent()) setFee(f.error || (f.data as { fee?: number | string | null } | null)?.fee == null ? null : Number((f.data as { fee: number | string }).fee));
      } catch (e) {
        if (alive && isCurrent()) setError(errMsg(e));
      }
    })();
    return () => { alive = false; };
  }, [id, reload, isCurrent]);
  // Сводка, состав, снимок отметок и история загружаются независимо друг от друга (#768)
  const guestDraft = admin && m?.id === id && m.lifecycle_status === 'draft' && (tourKind === 'championship' || tourKind === 'festival');
  const [guestL, retryGuest] = useLoad<{ amount: number | null; can_configure: boolean } | null>(id, reload, guestDraft, async () => {
    const r = await supabase.rpc('match_guest_fee_status', { m: id });
    return { data: r.data as { amount: number | null; can_configure: boolean } | null, error: r.error };
  });
  const [sumL, retrySum] = useLoad<Summary | null>(id, reload, true, async () => {
    const r = await supabase.rpc('match_rsvp_summary', { m: id });
    return { data: ((r.data ?? []) as Summary[])[0] ?? null, error: r.error };
  });
  const [rosterL, retryRoster] = useLoad<RosterRow[]>(id, reload, true, async () => {
    const r = await supabase.rpc('match_rsvp_roster', { m: id });
    return { data: (r.data ?? []) as RosterRow[], error: r.error };
  });
  // Последний неиспользованный снимок отметок (после переноса): дает кнопку «Вернуть отметки»; при ошибке кнопки нет, как раньше
  const [snapL] = useLoad<string | null>(id, reload, true, async () => {
    const r = await supabase.from('match_mark_snapshots').select('id').eq('match_id', id).is('restored_at', null).order('taken_at', { ascending: false }).limit(1);
    return { data: (((r.data ?? []) as { id: string }[])[0])?.id ?? null, error: r.error };
  });
  const [histL, retryHist] = useLoad<{ id: number; action: string; created_at: string }[]>(id, reload, showHistory, async () => {
    const r = await supabase.from('match_activity').select('id, action, created_at').eq('match_id', id).order('id', { ascending: false }).limit(50);
    return { data: (r.data ?? []) as { id: number; action: string; created_at: string }[], error: r.error };
  });
  const sum = sumL.status === 'ok' ? sumL.data : null;
  const roster = rosterL.status === 'ok' ? rosterL.data : [];
  const snapshot = snapL.status === 'ok' ? snapL.data : null;

  // Один вызов базы: показываем ошибку по-русски или обновляем экран
  const run = async (name: string, args: Record<string, unknown>, ok: (data: unknown) => string) => {
    if (!isCurrent()) return;
    setBusy(true);
    setMsg(null);
    const r = await mutate(name, args);
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: rsvpError(r.error.message) });
    setMsg({ ok: true, text: ok(r.data) });
    setReload(n => n + 1);
  };

  // «Матч начался» по часам сервера, как в match_rsvp_update (#887, 0358): без ожидания, с пересчетом в момент начала
  const started = useServerTimeReached(m?.starts_at);
  if (error) return <Failure title={tr('Не удалось загрузить матч')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={embedded ? undefined : <BackNav onBack={onBack} managed />} />;
  if (!m) return <Loading />;
  const Wrap = embedded ? 'div' : 'main';
  const st = m.lifecycle_status;
  const feeEditable = m.kind === 'friendly' || !m.tournament_id || tourKind === 'cup'; // у матча чемпионата и фестиваля взнос на событие; у кубка задается в матче
  const invited = roster.filter(p => p.status === 'invited'); // исключенные остаются в базе, в списке их нет
  const shown = invited.filter(p => matchesFilter(p.response, filter));
  const live = st === 'published' && !started;

  const remind = async () => {
    const unanswered = sum?.unanswered ?? 0;
    if (!(await confirm({ title: tr('Напомнить родителям?'), note: tr('Напоминание получат родители, не ответившие за {unanswered} игр. Родителю можно напоминать не чаще раза в 24 часа.', { unanswered }), confirmLabel: tr('Напомнить') }))) return;
    await run('match_rsvp_remind_unanswered', { m: id }, d => {
      const row = (Array.isArray(d) ? d[0] : d) as { queued?: number; skipped?: number } | null;
      return tr('Поставлено в очередь: {x}, пропущено (уже напоминали): {x2}', { x: row?.queued ?? 0, x2: row?.skipped ?? 0 });
    });
  };
  const cancel = async () => {
    if (!(await confirm({ title: tr('Отменить матч?'), note: tr('Матч останется в списке со статусом «Отменен», удалить его потом нельзя.'), confirmLabel: tr('Отменить матч'), danger: true }))) return;
    await run('match_rsvp_cancel', { m: id, p_reason: reason }, () => tr('Матч отменен'));
  };
  const restore = async () => {
    if (!snapshot) return;
    if (!(await confirm({ title: tr('Вернуть отметки?'), note: tr('Вернем отметки игроков и счет, которые были до переноса. Работает, только пока на матче нет новых отметок.'), confirmLabel: tr('Вернуть') }))) return;
    await run('match_rsvp_restore_marks', { p_snapshot: snapshot }, () => tr('Отметки и счет возвращены'));
  };
  const del = async () => {
    if (!(await confirm({ title: tr('Удалить черновик?'), note: tr('Удалить можно только пустой черновик. Отменить удаление нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    if (!isCurrent()) return;
    setBusy(true);
    const r = await mutate('match_rsvp_delete_draft', { m: id });
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: rsvpError(r.error.message) });
    onBack();
  };
  const reschedule = async () => {
    if (!newWhen) return setMsg({ ok: false, text: tr('Укажите новую дату и время.') });
    if (!(await confirm({ title: tr('Перенести матч?'), note: tr('Ответы родителей сбросятся, родители ответят заново. Если по матчу уже были отметки или счет, они сохранятся в снимке.'), confirmLabel: tr('Перенести') }))) return;
    await run('match_rsvp_reschedule', { m: id, p_starts_at: fromTbilisiLocal(newWhen), p_venue: m.venue, p_address: m.address }, () => tr('Матч перенесен'));
  };
  const openEdit = () => setEdit({ opponent: m.opponent ?? '', venue: m.venue ?? '', address: m.address ?? '', notes: m.notes ?? '', when: m.starts_at ? toTbilisiLocal(m.starts_at) : '', fee: fee == null ? '' : String(fee) });
  // Отправляем только измененные поля: база пишет в журнал, что именно поменялось
  const saveEdit = async () => {
    if (!edit) return;
    const p: Record<string, string | number | null> = {};
    if (edit.opponent.trim() !== (m.opponent ?? '')) p.opponent = edit.opponent;
    if (edit.venue.trim() !== (m.venue ?? '')) p.venue = edit.venue;
    if (edit.address.trim() !== (m.address ?? '')) p.address = edit.address;
    if (edit.notes.trim() !== (m.notes ?? '')) p.notes = edit.notes;
    if (edit.when && edit.when !== (m.starts_at ? toTbilisiLocal(m.starts_at) : '')) p.starts_at = fromTbilisiLocal(edit.when);
    const nf = feeEditable ? parseFee(edit.fee) : { value: fee };
    if ('error' in nf) return setMsg({ ok: false, text: nf.error });
    const feeChanged = nf.value !== fee;
    if (feeChanged) p.fee = nf.value;
    if (!Object.keys(p).length) return setEdit(null);
    if (feeChanged && st === 'published' && !(await confirm({ title: tr('Изменить сумму взноса?'), note: tr('Сумма изменится у неоплативших. У оплативших и со скидкой она останется прежней.'), confirmLabel: tr('Изменить сумму') }))) return;
    if (!isCurrent()) return;
    setBusy(true);
    setMsg(null);
    const r = await mutate('match_rsvp_update', { m: id, p });
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: rsvpError(r.error.message) });
    setEdit(null);
    setMsg({ ok: true, text: st === 'published' ? tr('Сохранено. Родителям отправлено сообщение об изменении') : tr('Сохранено') });
    setReload(n => n + 1);
  };
  // Состав: у события — список события, иначе игроки групп команды матча
  const fillRoster = async () => {
    if (!isCurrent()) return;
    setBusy(true);
    setMsg(null);
    let added = 0;
    let err: string | null = null;
    const targets = m.tournament_id ? [null] : rosterGroups(m.team, groups).map(g => g.id);
    if (!targets.length) {
      setBusy(false);
      const known = groups.some(g => g.name === m.team || matchTeam(g.name) === m.team);
      return setMsg({ ok: false, text: known ? tr('У команды нет групп, которые играют матчи. Добавьте игроков поиском ниже.') : tr('Группы этой команды не найдены. Добавьте игроков поиском ниже.') });
    }
    for (const g of targets) {
      const r = await mutate('match_rsvp_seed', g ? { m: id, p_group: g } : { m: id });
      if (!isCurrent()) return;
      if (r.error) { err = rsvpError(r.error.message); break; }
      added += Number(r.data ?? 0);
    }
    setBusy(false);
    if (err) return setMsg({ ok: false, text: err });
    setMsg({ ok: true, text: tr('Добавлено игроков: {added}', { added }) });
    setReload(n => n + 1);
  };
  const addPlayer = async (pl: { id: string; full_name: string }) => {
    await run('match_rsvp_invite', { m: id, p_players: [pl.id] }, () => (st === 'published' ? tr('{full_name} приглашен, родителям отправлено сообщение', { full_name: pl.full_name }) : tr('{full_name} добавлен в состав', { full_name: pl.full_name })));
  };
  const removePlayer = async (p: RosterRow) => {
    if (!(await confirm({ title: tr('Убрать из состава?'), lines: [[tr('Игрок'), p.full_name]], note: st === 'published' ? tr('Ответ родителя сохранится в журнале.') : undefined, confirmLabel: tr('Убрать'), danger: true }))) return;
    await run('match_rsvp_remove', { m: id, p_players: [p.player_id] }, () => tr('{full_name} убран из состава', { full_name: p.full_name }));
  };
  const setFor = (p: RosterRow, v: RsvpResponse) => run('match_rsvp_coach_set', { m: id, p_player: p.player_id, p_response: v }, () => `${p.full_name}: ${responseText(v)}`);

  return (
    <Wrap className={embedded ? undefined : 'page'}>
      {!embedded && <BackNav onBack={onBack} managed />}
      {dialog}
      {!embedded && <h1>{title(m)}</h1>}
      <p><Pill tone={TONE[st]}>{LIFECYCLE_LABEL[st]}</Pill> {m.starts_at ? fmtWhen(m.starts_at) : ''}</p>
      {[m.venue, m.address, m.notes].filter(Boolean).map(t => <p key={t} className="muted">{t}</p>)}
      {fee != null && fee > 0 && <p>{tr('Взнос: {x}', { x: feeText(fee) })}</p>}
      {guestDraft && guestL.status === 'error' && <BlockError title={tr('Не удалось загрузить гостевой взнос.')} text={guestL.text} onRetry={retryGuest} />}
      {guestDraft && guestL.status === 'ok' && guestL.data && (
        <>
          <p>{guestL.data.amount == null ? tr('Гостевой взнос не задан.') : tr('Гостевой взнос: {x}', { x: feeText(guestL.data.amount) })}</p>
          {guestL.data.can_configure && (
            <>
              <label className="ks-label" htmlFor="draft-guest-fee">{tr('Гостевой взнос за матч, ₾')}</label>
              <div className="ks-line">
                <input id="draft-guest-fee" className="ks-input" inputMode="decimal" value={guestFeeDraft} onChange={e => setGuestFeeDraft(e.target.value)} />
                <button type="button" className="ks-btn secondary" disabled={busy || !guestFeeDraft.trim()} onClick={() => {
                  const parsed = parseFee(guestFeeDraft);
                  if ('error' in parsed || parsed.value == null || parsed.value <= 0) return setMsg({ ok: false, text: tr('Укажите взнос с игрока больше нуля.') });
                  void run('match_guest_fee_assign', { m: id, p_guest_fee: parsed.value }, () => {
                    setGuestFeeDraft('');
                    return tr('Взнос сохранен.');
                  });
                }}>{tr('Сохранить')}</button>
              </div>
            </>
          )}
        </>
      )}
      {sumL.status === 'error' && <BlockError title={tr('Не удалось загрузить сводку ответов')} text={sumL.text} onRetry={retrySum} />}
      {sum && (
        <div className="ks-card" aria-label={tr('Сводка ответов')}>
          <p>{tr('Приглашено: {invited} · Будут: {yes} · Не будут: {no} · Не ответили: {unanswered}', { invited: sum.invited, yes: sum.yes, no: sum.no, unanswered: sum.unanswered })}</p>
          <p className="muted">{tr('Напоминаний отправлено: {n}', { n: sum.reminders })}{sum.last_reminder_at ? tr(' · последнее {x}', { x: fmtWhen(sum.last_reminder_at) }) : ''}</p>
        </div>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'ks-error'}>{msg.text}</p>}

      {st === 'draft' && (
        <>
          <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void fillRoster()}>{m.tournament_id ? tr('Заполнить состав из события') : tr('Заполнить состав команды')}</button>
          <div style={{ height: 8 }} />
          <button type="button" className="ks-btn" disabled={busy || rosterL.status !== 'ok' || invited.length === 0} onClick={() => void run('match_rsvp_publish', { m: id }, () => tr('Матч опубликован, родители видят приглашение'))}>{tr('Опубликовать')}</button>
          <div style={{ height: 8 }} />
          <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void del()}>{tr('Удалить черновик')}</button>
        </>
      )}
      {live && (
        <button type="button" className="ks-btn" disabled={busy || sumL.status !== 'ok' || (sum?.unanswered ?? 0) === 0} onClick={() => void remind()}>{tr('Напомнить не ответившим')}</button>
      )}
      {st === 'published' && !admin && (
        <p className="muted">{tr('Перенос и отмену матча выполняет администратор.')}</p>
      )}
      {st === 'published' && admin && (
        <>
          <label className="ks-label" htmlFor="rs-new">{tr('Новая дата и время ({city})', { city: clubCity() })}</label>
          <input id="rs-new" className="ks-input" type="datetime-local" value={newWhen} onChange={e => setNewWhen(e.target.value)} placeholder={m.starts_at ? toTbilisiLocal(m.starts_at) : ''} />
          <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void reschedule()}>{tr('Перенести матч')}</button>
          <label className="ks-label" htmlFor="rs-reason">{tr('Причина отмены')}</label>
          <input id="rs-reason" className="ks-input" value={reason} onChange={e => setReason(e.target.value)} />
          <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void cancel()}>{tr('Отменить матч')}</button>
        </>
      )}

      {(st === 'draft' || live) && (
        edit ? (
          <div className="ks-card" aria-label={tr('Изменить матч')}>
            <label className="ks-label" htmlFor="ed-opp">{tr('Соперник')}</label>
            <input id="ed-opp" className="ks-input" value={edit.opponent} onChange={e => setEdit({ ...edit, opponent: e.target.value })} />
            {(st !== 'published' || admin) && (
              <>
                <label className="ks-label" htmlFor="ed-when">{tr('Дата и время ({city})', { city: clubCity() })}{st === 'published' ? tr(': только время того же дня, дату меняет перенос') : ''}</label>
                <input id="ed-when" className="ks-input" type="datetime-local" value={edit.when} onChange={e => setEdit({ ...edit, when: e.target.value })} />
              </>
            )}
            <label className="ks-label" htmlFor="ed-venue">{tr('Место')}</label>
            <input id="ed-venue" className="ks-input" value={edit.venue} onChange={e => setEdit({ ...edit, venue: e.target.value })} />
            <label className="ks-label" htmlFor="ed-addr">{tr('Адрес или ссылка на карту')}</label>
            <input id="ed-addr" className="ks-input" value={edit.address} onChange={e => setEdit({ ...edit, address: e.target.value })} />
            <label className="ks-label" htmlFor="ed-notes">{tr('Заметка для родителей')}</label>
            <input id="ed-notes" className="ks-input" value={edit.notes} onChange={e => setEdit({ ...edit, notes: e.target.value })} />
            {feeEditable && (
              <>
                <label className="ks-label" htmlFor="ed-fee">{tr('Взнос за матч, ₾')}</label>
                <input id="ed-fee" className="ks-input" inputMode="decimal" value={edit.fee} onChange={e => setEdit({ ...edit, fee: e.target.value })} placeholder={tr('Без взноса')} />
              </>
            )}
            <button type="button" className="ks-btn" disabled={busy} onClick={() => void saveEdit()}>{tr('Сохранить')}</button>
            <div style={{ height: 8 }} />
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setEdit(null)}>{tr('Отмена')}</button>
          </div>
        ) : (
          <>
            <div style={{ height: 8 }} />
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={openEdit}>{tr('Изменить данные матча')}</button>
          </>
        )
      )}

      {snapshot && st === 'published' && (
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void restore()}>{tr('Вернуть отметки до переноса')}</button>
      )}

      <h2>{tr('Приглашенные')}</h2>
      {rosterL.status === 'loading' && <p className="muted">{tr('Загрузка состава…')}</p>}
      {rosterL.status === 'error' && <BlockError title={tr('Не удалось загрузить состав')} text={rosterL.text} onRetry={retryRoster} />}
      {rosterL.status === 'ok' && invited.length === 0 && <p className="muted">{tr('Состав пока пуст.')}</p>}
      {invited.length > 0 && (
        <div role="group" aria-label={tr('Фильтр по ответам')} className="ks-rsvp-filter">
          {(Object.keys(FILTER_LABEL) as SummaryFilter[]).map(f => {
            const n = invited.filter(p => matchesFilter(p.response, f)).length;
            return (
              <button key={f} type="button" aria-pressed={filter === f} aria-label={`${FILTER_LABEL[f]} (${n})`} onClick={() => setFilter(f)}>
                <b aria-hidden="true">{n}</b>
                <span aria-hidden="true">{FILTER_LABEL[f]}</span>
              </button>
            );
          })}
        </div>
      )}
      {invited.length > 0 && shown.length === 0 && <p className="muted">{tr('В этой группе никого нет.')}</p>}
      {shown.length > 0 && (
        <div className="ks-card ks-rsvp-list">
          {shown.map(p => (
            <div key={p.player_id} className="ks-rsvp-item">
              <div className="ks-rsvp-top">
                <Avatar name={p.full_name} />
                <span className="ks-row-main">
                  <span className="ks-row-title">{p.full_name}</span>
                  <span className="ks-row-sub">{[p.group_name, p.responded_by_coach ? tr('отметил тренер') : p.responded_by_name].filter(Boolean).join(' · ')}</span>
                </span>
                <Pill tone={p.response === 'yes' ? 'success' : p.response === 'no' ? 'danger' : 'neutral'}>{responseText(p.response)}</Pill>
              </div>
              {(st === 'draft' || live) && (
                <div className="ks-rsvp-acts">
                  {live && (['yes', 'no'] as RsvpResponse[]).map(v => (
                    <button key={v} type="button" className={`ks-btn ${p.response === v ? '' : 'secondary'}`} disabled={busy} aria-pressed={p.response === v} aria-label={`${p.full_name}: ${responseText(v)}`} onClick={() => void setFor(p, v)}>{responseText(v)}</button>
                  ))}
                  <button type="button" className="ks-link" disabled={busy} aria-label={tr('Убрать из состава: {full_name}', { full_name: p.full_name })} onClick={() => void removePlayer(p)}>{tr('Убрать')}</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {st === 'published' && started && (
        <div className="ks-card" role="status">
          <p>{tr('Матч начался: приглашения больше не меняются. Кто играл, отмечается в разделе «Результат»; игрока, которого нет в списке, добавляют там же поиском.')}</p>
          {onOpenResult && <button type="button" className="ks-btn secondary" style={{ minHeight: 44 }} onClick={onOpenResult}>{tr('Перейти к результату')}</button>}
        </div>
      )}
      {(st === 'draft' || live) && (
        <div className="ks-card" aria-label={tr('Добавить игрока')}>
          <PlayerSearch id="add-q" label={tr('Добавить игрока в состав')} placeholder={tr('Фамилия или имя')} exclude={id => invited.some(r => r.player_id === id)} busy={busy} onPick={addPlayer} />
        </div>
      )}

      <h2>{tr('История')}</h2>
      {!showHistory && <button type="button" className="ks-btn secondary" onClick={() => setShowHistory(true)}>{tr('Показать историю действий')}</button>}
      {showHistory && histL.status === 'loading' && <p className="muted">{tr('Загрузка…')}</p>}
      {showHistory && histL.status === 'error' && <BlockError title={tr('Не удалось загрузить историю')} text={histL.text} onRetry={retryHist} />}
      {showHistory && histL.status === 'ok' && histL.data.length === 0 && <p className="muted">{tr('Записей пока нет.')}</p>}
      {showHistory && histL.status === 'ok' && histL.data.map(a => <p key={a.id} className="muted">{activityLine(a)}</p>)}
    </Wrap>
  );
}

interface SeriesDay { when: string; opp: string }

/**
 * Серия матчей события (Issue #997): несколько дней подряд создаются одним действием, родителям уходит одно сообщение
 * со всеми днями, ответы по дням отдельные. Шаг 1: ввод дней, создаются черновики (состав из заявки события).
 * Шаг 2: проверка и публикация серии; если выйти, остаются обычные черновики матчей.
 */
export function SeriesCreate({ event, onBack, onDone }: { event: EventRow; onBack: () => void; onDone: (text: string) => void }) {
  const [days, setDays] = useState<SeriesDay[]>([{ when: '', opp: '' }, { when: '', opp: '' }, { when: '', opp: '' }]);
  const [venue, setVenue] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [fee, setFee] = useState('');
  const [guestFee, setGuestFee] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ ids: string[]; days: SeriesDay[] } | null>(null);
  const lock = useRef(false); // синхронная защита от двойного нажатия: состояние busy обновляется только после рендера
  const feeShown = feeAllowed('game', event.kind);
  const guestFeeShown = event.kind === 'championship' || event.kind === 'festival';
  const setDay = (i: number, patch: Partial<SeriesDay>) => setDays(d => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const create = async () => {
    if (lock.current) return;
    if (days.some(d => !d.when)) return setError(tr('Укажите дату и время каждого матча.'));
    const f = feeShown ? parseFee(fee) : { value: null };
    if ('error' in f) return setError(f.error);
    const guest = guestFeeShown && guestFee.trim() !== '' ? parseFee(guestFee) : { value: null };
    if ('error' in guest) return setError(guest.error);
    if (guest.value != null && guest.value <= 0) return setError(tr('Укажите взнос с игрока больше нуля.'));
    lock.current = true;
    try {
    setBusy(true);
    setError(null);
    const c = await supabase.from('clubs').select('id').limit(1);
    const club = ((c.data ?? []) as { id: string }[])[0]?.id;
    if (!club) { setBusy(false); return setError(tr('Клуб не найден')); }
    const items = days.map(d => ({ starts_at: fromTbilisiLocal(d.when), opponent: d.opp, venue, address, notes }));
    const r = await supabase.rpc(guest.value != null ? 'match_rsvp_create_guest_series' : 'match_rsvp_create_series', { p_club: club, p_tournament: event.id, p_items: items, ...(f.value != null ? { p_fee: f.value } : {}), ...(guest.value != null ? { p_guest_fee: guest.value } : {}) });
    setBusy(false);
    if (r.error) return setError(rsvpError(r.error.message));
    // база возвращает id по порядку начала; подписи дней сортируем так же
    const sorted = [...days].sort((a, b) => a.when.localeCompare(b.when));
    setCreated({ ids: (r.data ?? []) as string[], days: sorted });
    } finally { lock.current = false; }
  };
  const publish = async () => {
    if (!created || lock.current) return;
    lock.current = true;
    try {
      setBusy(true);
      setError(null);
      const r = await supabase.rpc('match_rsvp_publish_series', { p_ids: created.ids });
      setBusy(false);
      if (r.error) return setError(rsvpError(r.error.message));
      onDone(tr('Серия опубликована: матчей {idsN}. Родители получили одно сообщение со всеми днями.', { idsN: created.ids.length }));
    } finally { lock.current = false; }
  };
  if (created) {
    return (
      <main className="page">
        <BackNav onBack={onBack} managed />
        <h1>{tr('Проверьте серию')}</h1>
        <p className="muted">{tr('Созданы черновики, состав взят из заявки события «{event}». Родители еще ничего не получили. Одно сообщение на все дни уходит только при публикации серии; публикация матчей по одному даст отдельное сообщение на каждый.', { event: eventTitle(event) })}</p>
        {created.days.map((d, i) => (
          <p key={created.ids[i] ?? i} style={{ margin: '4px 0' }}>{fmtWhen(fromTbilisiLocal(d.when))}{d.opp ? ` · ${d.opp}` : ''}</p>
        ))}
        {error && <p className="error">{error}</p>}
        <button type="button" className="ks-btn" disabled={busy} onClick={() => void publish()}>{tr('Опубликовать серию (одно сообщение)')}</button>
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => onDone(tr('Черновики серии созданы: {idsN}. Опубликуйте их одним сообщением в блоке «Черновики серии» на экране события. Если публиковать матчи по одному, родители получат отдельное сообщение на каждый.', { idsN: created.ids.length }))}>{tr('Опубликовать позже')}</button>
      </main>
    );
  }
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Матчи серии')}</h1>
      <p className="muted" style={{ marginBottom: 8 }}>{tr('{x} · {team}. Состав каждого матча берется из заявки события. Родителям уйдет одно сообщение со всеми днями.', { x: eventTitle(event), team: event.team })}</p>
      {days.map((d, i) => (
        <div key={i} style={{ marginBottom: 8 }}>
          <label className="ks-label" htmlFor={`sr-when-${i}`}>{tr('Матч {n}: дата и время ({city})', { n: i + 1, city: clubCity() })}</label>
          <input id={`sr-when-${i}`} className="ks-input" type="datetime-local" value={d.when} onChange={e => setDay(i, { when: e.target.value })} />
          <label className="ks-label" htmlFor={`sr-opp-${i}`}>{tr('Матч {x}: соперник', { x: i + 1 })}</label>
          <input id={`sr-opp-${i}`} className="ks-input" value={d.opp} onChange={e => setDay(i, { opp: e.target.value })} />
          {days.length > 2 && <button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 36 }} onClick={() => setDays(x => x.filter((_, j) => j !== i))}>{tr('Убрать матч {x}', { x: i + 1 })}</button>}
        </div>
      ))}
      {days.length < 5 && <button type="button" className="ks-btn secondary" onClick={() => setDays(x => [...x, { when: '', opp: '' }])}>{tr('Добавить день')}</button>}
      <label className="ks-label" htmlFor="sr-venue">{tr('Место (для всех матчей)')}</label>
      <input id="sr-venue" className="ks-input" value={venue} onChange={e => setVenue(e.target.value)} />
      <label className="ks-label" htmlFor="sr-addr">{tr('Адрес')}</label>
      <input id="sr-addr" className="ks-input" value={address} onChange={e => setAddress(e.target.value)} />
      <label className="ks-label" htmlFor="sr-notes">{tr('Заметка для родителей')}</label>
      <input id="sr-notes" className="ks-input" value={notes} onChange={e => setNotes(e.target.value)} />
      {guestFeeShown && (
        <>
          <label className="ks-label" htmlFor="sr-guest-fee">{tr('Гостевой взнос за каждый матч, ₾')}</label>
          <input id="sr-guest-fee" className="ks-input" inputMode="decimal" value={guestFee} onChange={e => setGuestFee(e.target.value)} placeholder={tr('Без взноса')} />
          <p className="muted">{tr('Только для игравших, которых нет в заявке этого соревнования.')}</p>
        </>
      )}
      {feeShown && (
        <>
          <label className="ks-label" htmlFor="sr-fee">{tr('Взнос за каждый матч, ₾')}</label>
          <input id="sr-fee" className="ks-input" inputMode="decimal" value={fee} onChange={e => setFee(e.target.value)} placeholder={tr('Без взноса')} />
        </>
      )}
      {error && <p className="error">{error}</p>}
      <button type="button" className="ks-btn" disabled={busy} onClick={() => void create()}>{tr('Создать матчи')}</button>
    </main>
  );
}
