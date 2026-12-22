import { SectionTabs } from '../ui/SectionTabs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { tbilisiToday } from '../lib/campAttention';
import { coachError, DAYS, fmtDate, fmtShort, isoDow, type CoachGroup, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useTodayMutations } from '../lib/todayMutationScope';
import { EmptyState, ListRow } from '../ui/components';
import { GroupPicker } from '../ui/coach';
import { useMainButton } from '../ui/nav';
import { dirtyGuard, useDirtyGuard, useNav, useNavState } from '../nav';
import IndMarks, { indDay, indTitle, type IndSession } from './IndMarks';
import { Failure, Loading } from './Message';
import GuestVisits from './GuestVisits';
import OwnVisits, { ATTENDANCE_SAVED } from './OwnVisits';
import { isMissingColumn } from '../lib/payMode';
import { absenceDate, isAbsenceMissing } from './TrainingAbsence';
import DayChange, { DayChangeGate } from './DayChange';
import SessionPick, { sessionKey, type SessionTarget } from './SessionPick';

import { onRosterOn, type StatusLogPoint } from '../lib/playerStatus';
import { tr } from '../i18n';

// «Функции group_roster_on_date в базе нет» (0253 не применена): только PGRST202 либо точное сообщение об этой функции; остальные ошибки показываются.
const isMissingRpc = (e: unknown): boolean => {
  if (e && typeof e === 'object' && (e as { code?: unknown }).code === 'PGRST202') return true;
  let m = '';
  try { m = JSON.stringify(e) ?? ''; } catch { /* не разобрать: обычная ошибка */ }
  return m.includes('Could not find the function public.group_roster_on_date');
};

type Status = 'present' | 'absent' | 'excused';
interface Slot { id?: string; group_id: string; weekday: number; kind: string; starts_at?: string; ends_at?: string | null; location?: string | null }
interface Player { id: string; full_name: string }

interface RosterRow { session_id: string; starts_at: string; topic: string | null; goalkeepers: boolean; player_id: string | null; full_name: string | null; attended: boolean | null }
/** Строки функции ind_roster_list (занятие × игрок) → занятия с составом, в том же порядке (позже — выше). */
export function groupRoster(rows: RosterRow[]): IndSession[] {
  const out = new Map<string, IndSession>();
  for (const r of rows) {
    let s = out.get(r.session_id);
    if (!s) out.set(r.session_id, (s = { id: r.session_id, starts_at: r.starts_at, topic: r.topic, goalkeepers: r.goalkeepers, individual_bookings: [] }));
    if (r.player_id) s.individual_bookings.push({ player_id: r.player_id, attended: r.attended, players: { full_name: r.full_name ?? '' } });
  }
  return [...out.values()];
}

interface ExtraRosterRow { session_id: string; starts_on: string; place: string | null; player_id: string | null; full_name: string | null; attended: boolean | null }
/** Строки функции extra_roster_list (тренировка × игрок) → тренировки с составом; для общего списка со временем 00:00. */
export function groupExtraRoster(rows: ExtraRosterRow[]): IndSession[] {
  const out = new Map<string, IndSession>();
  for (const r of rows) {
    let s = out.get(r.session_id);
    if (!s) out.set(r.session_id, (s = { id: r.session_id, kind: 'extra', starts_at: `${r.starts_on}T00:00:00`, topic: r.place, goalkeepers: false, individual_bookings: [] }));
    if (r.player_id) s.individual_bookings.push({ player_id: r.player_id, attended: r.attended, players: { full_name: r.full_name ?? '' } });
  }
  return [...out.values()];
}

// Вкладка «Индивидуальные» — группы «Индивидуальные», «Вратари…», «Дополнительные» (как в старом приложении)
const isIndGroup = (name: string) => /^(Индивидуальные|Вратар|Дополнительные)/.test(name);

// «Отметки»: вкладки «Группы» и «Индивидуальные», выбор группы и даты, ниже сразу список детей — как в старом приложении.
type SpecialLink = { gid: string; day: string; key: string };
type ResolveExisting = () => Promise<{ data: string | null; error: { message: string; reason: 'changed' | 'offline' } | null }>;
const changed = (): Awaited<ReturnType<ResolveExisting>> => ({ data: null, error: { message: tr('Занятие изменилось или больше недоступно'), reason: 'changed' } });
const offline = (): Awaited<ReturnType<ResolveExisting>> => ({ data: null, error: { message: tr('Не удалось загрузить занятие'), reason: 'offline' } });
const resolveSpecial = async (gid: string, key: string, id: string, isCurrent: () => boolean): ReturnType<ResolveExisting> => {
  if (!isCurrent()) return changed();
  try {
    const r = await supabase.from('sessions').select('id').eq('group_id', gid).eq('source_key', key).maybeSingle();
    if (!isCurrent()) return changed();
    if (r.error) return offline();
    return r.data?.id === id ? { data: id, error: null } : changed();
  } catch { return offline(); }
};

export default function Sessions({ groups, admin = false, existing }: { groups: CoachGroup[]; admin?: boolean; existing?: SpecialLink }) {
  if (existing) {
    const group = groups.find(g => g.id === existing.gid);
    return group
      ? <LinkedSpecial key={existing.gid + '|' + existing.key} group={group} link={existing} />
      : <main className="page"><p role="alert">{tr('Занятие изменилось или больше недоступно')}</p></main>;
  }
  return <SessionsJournal groups={groups} admin={admin} />;
}

function LinkedSpecial({ group, link }: { group: CoachGroup; link: SpecialLink }) {
  const { isCurrent } = useTodayMutations();
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ id?: string; error?: 'changed' | 'offline' }>({});
  const { gid, day, key } = link;
  const parsed = /^ATT\|(\d{4}-\d{2}-\d{2})\|(moved|unscheduled)\|([01]\d|2[0-3])([0-5]\d)(?:\|(\d{4}-\d{2}-\d{2}))?$/.exec(key);
  const valid = parsed?.[1] === day && (parsed[2] === 'moved') === !!parsed[5];
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (!valid || !isCurrent()) return;
    let live = true;
    setResult({});
    void (async () => {
      try {
        const r = await supabase.from('sessions').select('id').eq('group_id', gid).eq('source_key', key).maybeSingle();
        if (live && isCurrent()) setResult(r.error ? { error: 'offline' } : r.data ? { id: r.data.id as string } : { error: 'changed' });
      } catch {
        if (live && isCurrent()) setResult({ error: 'offline' });
      }
    })();
    return () => { live = false; };
  }, [valid, gid, key, attempt, isCurrent]);

  // Deep links open an existing identity. Do not use session_special_open here:
  // a move removed or reattached since opening must not be recreated.
  const resolveExisting: ResolveExisting = () => result.id
    ? resolveSpecial(gid, key, result.id, () => alive.current && isCurrent())
    : Promise.resolve(changed());

  if (!valid || result.error) return <main className="page">
    <p role="alert">{result.error === 'offline' ? tr('Не удалось загрузить занятие') : tr('Занятие изменилось или больше недоступно')}</p>
    {valid && <button type="button" className="ks-btn secondary" onClick={() => retry(n => n + 1)}>{tr('Повторить')}</button>}
  </main>;
  const label = parsed[2] === 'moved' ? tr('Перенос вместо {day}', { day: fmtDate(parsed[5]) }) : tr('Внеплановая тренировка');
  return <main className="page">
    <h1>{tr('Отметки')}</h1>
    <h2>{label}</h2>
    <p>{group.name} · {fmtDate(day)} · {parsed[3]}:{parsed[4]}</p>
    {result.id ? <>
      <Roster gid={gid} date={day} existing={{ key, id: result.id, resolve: resolveExisting }} />
      <OwnVisits gid={gid} date={day} sourceKey={key} expectedSessionId={result.id} verify={resolveExisting} />
      <GuestVisits gid={gid} date={day} sourceKey={key} expectedSessionId={result.id} open={resolveExisting} />
    </> : <Loading />}
  </main>;
}

function SessionsJournal({ groups, admin }: { groups: CoachGroup[]; admin: boolean }) {
  // Выбор вкладки, даты и группы живет в записи списка (entry: 0): возвращается при «Назад» из индивидуальной отметки и при смене вкладок.
  // После перезагрузки возвращаются вкладка, группа и «Все группы»; дата — только в тот же день (kind: 'day')
  const { isCurrent, mutate } = useTodayMutations();
  const nav = useNav();
  const [tab, setTab] = useNavState<'grp' | 'ind'>('tab', 'grp', { entry: 0, persist: { kind: 'enum', values: ['grp', 'ind'] } });
  const [date, setDate] = useNavState('date', tbilisiToday(), { entry: 0, persist: { kind: 'day' } });
  const [gidPick, setGidPick] = useNavState('gid', '', { entry: 0, persist: { kind: 'uuid' } });
  const [all, setAll] = useNavState('all', false, { entry: 0, persist: { kind: 'bool' } });
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [indList, setIndList] = useState<IndSession[] | null>(null);
  const [indError, setIndError] = useState<string | null>(null);
  const [dayChangeOpen, setDayChangeOpen] = useState(false);
  const [reloadChanges, setReloadChanges] = useState(0);

  useEffect(() => {
    void (async () => {
      if (!isCurrent()) return;
      const r = await supabase.from('weekly_schedule').select('id, group_id, weekday, starts_at, ends_at, location, kind');
      if (!isCurrent()) return;
      if (r.error) return setError(errMsg(r.error));
      setSlots((r.data ?? []) as Slot[]);
    })();
  }, [reload, isCurrent]);

  // Индивидуальные, вратарские и дополнительные занятия выбранной даты. Тренер читает их через функции базы (без сумм и оплаты).
  useEffect(() => {
    if (tab !== 'ind') return;
    setIndList(null);
    setIndError(null);
    void (async () => {
      if (!isCurrent()) return;
      const ind = await supabase.rpc('ind_roster_list', { d_from: date, d_to: date });
      if (!isCurrent()) return;
      const ext = await supabase.rpc('extra_roster_list', { d_from: date, d_to: date });
      if (!isCurrent()) return;
      // сбой загрузки не равен «занятий нет»: показываем ошибку и повтор (#244)
      const failed = ind.error ?? ext.error;
      if (failed) return setIndError(coachError(failed.message));
      const list = [...groupRoster((ind.data ?? []) as RosterRow[]), ...groupExtraRoster((ext.data ?? []) as ExtraRosterRow[])];
      setIndList(list.sort((a, b) => a.starts_at.localeCompare(b.starts_at)));
    })();
  }, [tab, date, reload, isCurrent]);

  // несохраненные отметки не теряем молча: смена вкладки, группы, даты и режима сначала спрашивает подтверждение
  const guarded = <T,>(set: (v: T) => void) => (v: T) => dirtyGuard.leave(() => { if (isCurrent()) set(v); });
  const changeTab = guarded(setTab);
  const changeGroup = guarded(setGidPick);
  const changeDate = guarded(setDate);
  const changeAll = guarded(setAll);

  if (error) return <Failure title={tr('Не удалось загрузить расписание')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const openInd = nav.top.screen === 'ind' ? indList?.find(x => x.id === nav.top.params.id) : undefined;
  if (openInd) return <IndMarks managed session={openInd} onBack={() => { nav.back(); setReload(n => n + 1); }} />;
  if (!slots) return <main className="page"><h1>{tr('Отметки')}</h1><Loading /></main>;

  const dow = isoDow(date);
  const scheduled = (g: CoachGroup) => slots.some(x => x.group_id === g.id && x.weekday === dow && x.kind === 'Групповая');
  const shown = groups.filter(g => !isIndGroup(g.name) && (all || scheduled(g)));
  const gid = shown.some(g => g.id === gidPick) ? gidPick : shown[0]?.id ?? '';
  const gidGroup = shown.find(g => g.id === gid);
  if (dayChangeOpen && gidGroup) {
    return <DayChange groupId={gid} groupName={gidGroup.name} date={date} slots={slots.filter(x => x.group_id === gid) as never} onBack={() => setDayChangeOpen(false)} onSaved={() => setReloadChanges(n => n + 1)} />;
  }

  // обычное занятие дня по расписанию: как раньше, под шлюзом изменения дня
  const regular = () => (
    <DayChangeGate key={`dc|${gid}|${date}|${reloadChanges}`} gid={gid} date={date} canChange={date >= tbilisiToday() && scheduled(gidGroup!)} onOpen={() => dirtyGuard.leave(() => setDayChangeOpen(true))}>
      <Roster key={`${gid}|${date}`} gid={gid} date={date} />
      <OwnVisits key={`own|${gid}|${date}`} gid={gid} date={date} admin={admin} />
      <GuestVisits key={`guest|${gid}|${date}`} gid={gid} date={date} admin={admin} />
    </DayChangeGate>
  );

  return (
    <main className="page">
      <h1>{tr('Отметки')}</h1>
      <SectionTabs label={tr('Тип занятий')} value={tab} onChange={changeTab} items={[{ value: 'grp', label: tr('Группы') }, { value: 'ind', label: tr('Индивидуальные') }]}>
      <div className={tab === 'grp' && shown.length > 0 ? 'ks-pair' : undefined} style={{ marginBottom: 12 }}>
        {tab === 'grp' && shown.length > 0 && <GroupPicker groups={shown} value={gid} onChange={changeGroup} />}
        <input className="ks-input" type="date" aria-label={tr('Дата')} value={date} onChange={e => e.target.value && changeDate(e.target.value)} />
      </div>
      {tab === 'grp' && (
        <>
          {shown.length === 0 ? (
            <EmptyState icon="box" title={tr('Нет занятий в расписании')} text={tr('В этот день по расписанию тренировок нет. Для дополнительной или перенесенной нажмите «Другая группа (доп. или перенос)…».')} />
          ) : (
            <>
              {all ? (
                // #1020: в режиме «Другая группа» выбирается занятие: по расписанию, перенос или внеплановое
                <SessionPick key={`sp|${gid}|${date}`} gid={gid} date={date} scheduled={scheduled(gidGroup!)}>
                  {(t, setRosterBusy, bindExisting) => {
                    if (t.cls === 'regular') return regular();
                    const key = sessionKey(date, t);
                    const resolve: ResolveExisting | undefined = t.existing && key
                      ? () => resolveSpecial(gid, key, t.existing!.id, isCurrent)
                      : undefined;
                    const open = resolve ?? (async (active?: () => boolean) => {
                      const r = await openSpecial(mutate, gid, date, t, active);
                      if (!r.error && typeof r.data === 'string' && key && isCurrent() && (!active || active())) bindExisting(r.data, key);
                      return r;
                    });
                    return <>
                      <Roster key={`${gid}|${date}|special|${t.rev ?? 0}`} gid={gid} date={date} target={t}
                        existing={resolve && key ? { key, id: t.existing!.id, resolve } : undefined}
                        onBusyChange={setRosterBusy} onSavedSession={bindExisting} />
                      {key && <OwnVisits key={`own|${gid}|${key}`} gid={gid} date={date} admin={admin} sourceKey={key} expectedSessionId={t.existing?.id} verify={resolve} />}
                      {key && <GuestVisits key={`guest|${gid}|${key}`} gid={gid} date={date} admin={admin} sourceKey={key} expectedSessionId={t.existing?.id} open={open} />}
                    </>;
                  }}
                </SessionPick>
              ) : regular()}
            </>
          )}
          <button type="button" className="ks-link" aria-pressed={all} onClick={() => changeAll(!all)}>
            {all ? tr('Только группы по расписанию') : tr('Другая группа (доп. или перенос)…')}
          </button>
        </>
      )}
      {tab === 'ind' && (
        indError ? <Failure title={tr('Не удалось загрузить занятия')} text={indError} onRetry={() => setReload(n => n + 1)} /> : !indList ? <Loading /> : indList.length === 0 ? (
          <EmptyState icon="users" title={tr('Индивидуальных занятий нет')} text={tr('На выбранную дату нет индивидуальных, вратарских или дополнительных занятий.')} />
        ) : indList.map(x => (
          <ListRow key={x.id} title={indTitle(x)} sub={[x.topic ?? tr('без темы'), tr('Записано: {individual_bookingsN}', { individual_bookingsN: x.individual_bookings.length })]} onClick={() => nav.push('ind', { id: x.id })} />
        ))
      )}
      </SectionTabs>
    </main>
  );
}

// особое занятие (#1020): создается или находится тем же вызовом при сохранении отметок и при добавлении гостя
const openSpecial = (mutate: ReturnType<typeof useTodayMutations>['mutate'], gid: string, date: string, t: SessionTarget, active?: () => boolean) =>
  mutate('session_special_open', { g: gid, d: date, t: t.time, cls: t.cls, from_day: t.cls === 'moved' ? t.from : null }, active);

const REGULAR: SessionTarget = { cls: 'regular', time: '', from: null };

type RosterMarks = Record<string, Status>;
type RosterDraft = { marks: RosterMarks; confirmed: RosterMarks };

function Roster({ gid, date, target = REGULAR, existing, onBusyChange, onSavedSession }: {
  gid: string; date: string; target?: SessionTarget; existing?: { key: string; id: string; resolve: ResolveExisting };
  onBusyChange?: (busy: boolean) => void; onSavedSession?: (id: string, key: string) => void;
}) {
  const key = existing?.key ?? sessionKey(date, target);
  const tag = key ?? 'draft';
  const targetRef = useRef(tag);
  targetRef.current = tag;
  const loadedRef = useRef<{ tag: string; id: string | null } | null>(null);
  const [loadedTag, setLoadedTag] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { isCurrent, mutate } = useTodayMutations();
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [draft, setDraft] = useState<RosterDraft>(() => {
    const marks = {};
    return { marks, confirmed: marks };
  });
  const currentDraft = useRef(draft);
  const updateDraft = useCallback((next: RosterDraft) => {
    currentDraft.current = next;
    setDraft(next);
  }, []);
  const { marks, confirmed } = draft;
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const dirty = marks !== confirmed;
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useDirtyGuard(dirty); // несохраненные отметки: уход спрашивает подтверждение, на диск ничего не пишется

  useEffect(() => {
    let live = true;
    const active = () => live && isCurrent() && targetRef.current === tag;
    setLoadedTag(null);
    setError(null);
    setMsg(null);
    void (async () => {
      // 0253: кандидаты по истории групп и дате добавления (группа на день занятия, не текущая); пока функции нет в базе, прежний выбор по текущей группе
      type Cand = Player & { status: string; created_at?: string | null; external_id?: string | null; joined_on?: string | null };
      let all: Cand[];
      if (!active()) return;
      const rr = await supabase.rpc('group_roster_on_date', { g: gid, d: date });
      if (!active()) return;
      if (!rr.error) {
        all = (rr.data ?? []) as Cand[];
      } else if (isMissingRpc(rr.error)) {
        const selectRoster = (cols: string) => supabase.from('players').select(cols).eq('group_id', gid).order('full_name');
        let p = await selectRoster('id, full_name, status, created_at, external_id, joined_on');
        if (!active()) return;
        if (p.error && isMissingColumn(p.error)) p = await selectRoster('id, full_name, status, created_at, external_id'); // 0251 еще не применена
        if (!active()) return;
        if (p.error) return setError(errMsg(p.error));
        all = (p.data ?? []) as unknown as Cand[];
      } else return setError(errMsg(rr.error));
      const lg = await supabase.from('player_status_log').select('player_id, status, on_date, created_at').in('player_id', all.map(x => x.id)).limit(5000);
      if (!active()) return;
      if (lg.error) return setError(errMsg(lg.error));
      const logBy = new Map<string, StatusLogPoint[]>();
      for (const r of (lg.data ?? []) as (StatusLogPoint & { player_id: string })[]) logBy.set(r.player_id, [...(logBy.get(r.player_id) ?? []), r]);
      const s = key ? await supabase.from('sessions').select('id').eq('group_id', gid).eq('source_key', key).maybeSingle() : { data: null, error: null };
      if (!active()) return;
      if (s.error) return setError(errMsg(s.error));
      const sid = s.data?.id ?? null;
      if (existing?.id && sid !== existing.id) return setError(tr('Занятие изменилось или больше недоступно'));
      const loadedMarks: Record<string, Status> = {};
      if (s.data) {
        const a = await supabase.from('attendance').select('player_id, status').eq('session_id', (s.data as { id: string }).id);
        if (!active()) return;
        if (a.error) return setError(errMsg(a.error));
        for (const r of (a.data ?? []) as { player_id: string; status: Status }[]) loadedMarks[r.player_id] = r.status;
      }
      const current = currentDraft.current;
      const previous = loadedRef.current;
      if (current.marks !== current.confirmed && sid && previous && previous.id !== sid && previous.tag !== tag) {
        return setError(tr('Занятие изменилось или больше недоступно'));
      }
      if (current.marks === current.confirmed) updateDraft({ marks: loadedMarks, confirmed: loadedMarks });
      loadedRef.current = { tag, id: sid };
      setLoadedTag(tag);
      // в списке: кто занимался в этот день (ушедшие, вернувшиеся и добавленные позже не попадают; 0248), плюс те, у кого отметка уже есть
      setPlayers(all.filter(x => loadedMarks[x.id] || onRosterOn(x.status, logBy.get(x.id) ?? [], date, x.created_at, x.external_id, x.joined_on)).map(x => ({ id: x.id, full_name: x.full_name })));
    })().catch(() => { if (active()) setError(coachError('')); });
    return () => { live = false; };
  }, [gid, date, key, tag, existing?.id, reload, isCurrent, updateDraft]);

  // предупреждения родителей «Не придем» (0390): только подсказка, отметки они не ставят; сбой не мешает отмечать
  const [away, setAway] = useState<Map<string, string>>(new Map());
  const [awayFailed, setAwayFailed] = useState(false);
  const [awayReload, setAwayReload] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      let rows: { player_id: string; until: string }[] = [];
      let failed = false;
      try {
        const r = await supabase.rpc('group_absences_on_date', { g: gid, d: date });
        if (r.error) failed = !isAbsenceMissing(r.error);
        else rows = (r.data ?? []) as typeof rows;
      } catch { failed = true; }
      if (!live || !isCurrent()) return;
      setAway(new Map(rows.map(x => [x.player_id, x.until])));
      setAwayFailed(failed);
    })();
    return () => { live = false; };
  }, [gid, date, awayReload, isCurrent]);

  const set = (id: string, st: Exclude<Status, 'excused'>) => {
    if (!isCurrent() || saving.current) return;
    const previous = currentDraft.current;
    updateDraft({ ...previous, marks: { ...previous.marks, [id]: st } });
    setMsg(null);
  };
  const save = async () => {
    const { marks: snapshot, confirmed } = currentDraft.current;
    if (!isCurrent() || !mounted.current || saving.current || snapshot === confirmed || !players?.length || players.some(p => !snapshot[p.id]) || !key || loadedTag !== tag || targetRef.current !== tag) return;
    // Block repeated native callbacks and stale click handlers before React commits disabled states.
    saving.current = true;
    onBusyChange?.(true);
    const active = () => mounted.current && isCurrent() && targetRef.current === tag;
    setBusy(true);
    setMsg(null);
    try {
      let sid: string;
      if (existing) {
        const o = await existing.resolve();
        if (!active()) return;
        if (o.error || !o.data) return setMsg({ ok: false, text: o.error?.reason === 'offline' ? tr('Не удалось загрузить занятие') : tr('Занятие изменилось или больше недоступно') });
        sid = o.data;
      } else if (target.cls !== 'regular' && loadedRef.current?.id) {
        const o = await resolveSpecial(gid, key, loadedRef.current.id, active);
        if (!active()) return;
        if (o.error || !o.data) return setMsg({ ok: false, text: o.error?.reason === 'offline' ? tr('Не удалось загрузить занятие') : tr('Занятие изменилось или больше недоступно') });
        sid = o.data;
      } else {
        const o = target.cls === 'regular' ? await mutate('open_session', { g: gid, d: date }, active) : await openSpecial(mutate, gid, date, target, active);
        if (!active()) return;
        if (o.error || typeof o.data !== 'string') return setMsg({ ok: false, text: o.error ? coachError(o.error.message) : coachError('') });
        sid = o.data;
      }
      loadedRef.current = { tag, id: sid };
      if (target.cls !== 'regular') onSavedSession?.(sid, key);
      const list = Object.entries(snapshot).filter(([, status]) => status !== 'excused').map(([player_id, status]) => ({ player_id, status }));
      const m = await mutate('mark_attendance', { s: sid, marks: list }, active);
      if (!active()) return;
      if (m.error) return setMsg({ ok: false, text: coachError(m.error.message) });
      const latest = currentDraft.current;
      updateDraft({ ...latest, confirmed: snapshot });
      window.dispatchEvent(new Event(ATTENDANCE_SAVED));
      if (latest.marks === snapshot) setMsg({ ok: true, text: tr('Отметки сохранены. Баллы за посещаемость начислены автоматически.') });
    } catch (e) {
      if (active()) setMsg({ ok: false, text: e instanceof Error ? coachError(e.message) : errMsg(e) });
    } finally {
      saving.current = false;
      onBusyChange?.(false);
      if (mounted.current && isCurrent()) setBusy(false);
    }
  };
  const left = players ? players.filter(p => !marks[p.id]).length : 1; // сохранить можно, когда отмечены все (как в старом приложении)
  const canSave = dirty && !busy && !!key && loadedTag === tag && !!players && players.length > 0 && left === 0;
  const native = useMainButton({ text: tr('Сохранить отметки'), visible: true, enabled: canSave, loading: busy, onClick: () => void save() });

  if (error) return <Failure title={tr('Не удалось загрузить занятие')} text={error} onRetry={() => dirtyGuard.leave(() => { if (!mounted.current || !isCurrent()) return; const marks: RosterMarks = {}; updateDraft({ marks, confirmed: marks }); setError(null); setReload(n => n + 1); })} />;
  if (!players) return <Loading />;

  const awayCount = players.filter(p => away.has(p.id)).length;
  const count = (st: Status) => players.filter(p => marks[p.id] === st).length;
  const was = count('present'), absent = count('absent'), excused = count('excused');
  const setAll = (st: Exclude<Status, 'excused'> | null) => {
    if (!isCurrent() || saving.current) return;
    const previous = currentDraft.current;
    const all: RosterMarks = {};
    for (const p of players) {
      if (previous.marks[p.id] === 'excused') all[p.id] = 'excused';
      else if (st) all[p.id] = st;
    }
    updateDraft({ ...previous, marks: all });
    setMsg(null);
  };
  return (
    <>
      {players.length === 0 ? (
        <EmptyState icon="users" title={tr('В группе нет игроков')} text={tr('Активных игроков в этой группе нет.')} />
      ) : (
        <>
          <div className="ks-sumbar">
            <div className="ks-progress" aria-hidden="true">
              {players.map(p => <span key={p.id} className={marks[p.id] ?? ''} />)}
            </div>
            <div className="ks-sumrow ks-coach-attendance-summary">
              <p className="ks-counts">
                <span><b>{was}</b> {tr('были')}</span>
                <span><b>{absent}</b> {tr('не были')}</span>
                {excused > 0 && <span><b>{excused}</b> {tr('уваж.')}</span>}
                <span><b>{left}</b> {tr('осталось')}</span>
              </p>
              <span className="ks-sumbtns">
                <button type="button" className="ks-link" disabled={busy || excused === players.length} onClick={() => setAll('present')}>{tr('Все были')}</button>
                <button type="button" className="ks-link" disabled={busy || (!was && !absent)} onClick={() => setAll(null)}>{tr('Сбросить')}</button>
              </span>
            </div>
          </div>
          {awayCount > 0 && <p className="ks-absence-sum">{tr('Ожидаем {n} из {total}. Предупредили о пропуске: {away}.', { n: String(players.length - awayCount), total: String(players.length), away: String(awayCount) })}</p>}
          {awayFailed && <p className="error" role="alert">{tr('Не удалось проверить предупреждения о пропуске.')} <button type="button" className="ks-link" onClick={() => setAwayReload(n => n + 1)}>{tr('Повторить')}</button></p>}
          {players.map(p => (
            <div className="ks-mark ks-coach-attendance-mark" key={p.id} role="group" aria-label={tr('Посещаемость: {full_name}', { full_name: p.full_name })}>
              <b>{p.full_name}{away.has(p.id) && <small className="ks-absence">{away.get(p.id)! > date ? tr('Не придет до {x}', { x: absenceDate(away.get(p.id)!) }) : tr('Не придет')}</small>}</b>
              {marks[p.id] === 'excused' ? <span>{tr('Уважительная причина')}</span> : (
                <div className="ks-coach-attendance-actions">
                  {([['present', tr('Был')], ['absent', tr('Не был')]] as const).map(([st, label]) => (
                    <button key={st} type="button" className={`mk ${st}${marks[p.id] === st ? ' on' : ''}`} aria-pressed={marks[p.id] === st} disabled={busy} onClick={() => set(p.id, st)}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
          {!native && <div style={{ height: 96 }} aria-hidden="true" />}
          {!native && (
            <div className="ks-savebar">
              <span>{left > 0 ? <>{tr('Осталось отметить:')} <b>{left}</b></> : <>{tr('Отмечено:')} <b>{players.length}</b> {tr('из {playersN}', { playersN: players.length })}</>}</span>
              <button type="button" className="ks-btn" disabled={!canSave} onClick={() => void save()}>
                {tr('Сохранить отметки')}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
