import { useEffect, useRef, useState } from 'react';
import { fmtWhen } from '../lib/matchRsvp';
import { coachError, fmtDate, matchTeam, today, type CoachGroup, errMsg } from '../lib/coach';
import { champFeeFor, useClubSettings } from '../lib/clubSettings';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, Segmented, NameDatalist, searchFocusProps } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import EventFees from './EventFees';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

// status появился в миграции 0103; без нее поле не приходит, и событие считается идущим
export interface EventRow { id: string; team: string; kind: string; name: string | null; starts_on: string | null; players: number; games: number; status?: 'active' | 'finished' | 'cancelled'; cancel_reason?: string | null }
export const isFinished = (e: Pick<EventRow, 'status'>) => e.status === 'finished';
export const isCancelled = (e: Pick<EventRow, 'status'>) => e.status === 'cancelled';
// закрытое событие (завершено или отменено) не предлагается в «Добавить матч» и RSVP
export const isClosed = (e: Pick<EventRow, 'status'>) => isFinished(e) || isCancelled(e);
interface RosterRow { player_id: string; full_name: string; group_name: string | null }
interface Player { id: string; full_name: string }

type Kind = 'championship' | 'festival' | 'cup';
export const KIND_TITLE: Record<string, string> = { championship: tr('Чемпионат'), festival: tr('Фестиваль'), cup: tr('Кубок') };
export const eventTitle = (e: Pick<EventRow, 'kind' | 'name'>) => e.name ?? KIND_TITLE[e.kind] ?? tr('Событие');
export const eventCounts = (e: Pick<EventRow, 'players' | 'games'>) => tr('Игроков: {players} · игр: {games}', { players: e.players, games: e.games });

// «Новое событие»: тип, команда, название, дата; сумму взноса задает только администратор; состав можно скопировать из другого события.
export function EventForm({ teams, events, admin, onBack, onCreated }: { teams: string[]; events: EventRow[]; admin: boolean; onBack: () => void; onCreated: (id: string) => void }) {
  const [kind, setKind] = useState<Kind>('championship');
  const [team, setTeam] = useState(teams[0] ?? '');
  const [name, setName] = useState('');
  const [date, setDate] = useState(today());
  const [fee, setFee] = useState('');
  const cfg = useClubSettings();
  // Для чемпионата подставляется взнос из настроек клуба (свой у команды или общий); любое введенное значение важнее.
  const defaultFee = admin && kind === 'championship' ? champFeeFor(cfg.values, cfg.scoped, team) : null;
  const [copy, setCopy] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    if (!team) return setErr(tr('Выберите команду.'));
    setBusy(true);
    setErr(null);
    const r = await supabase.rpc('event_create', { k: kind, tm: team, nm: name, d: date || null, fee: admin ? (fee !== '' ? Number(fee) : defaultFee) : null, copy_from: copy || null });
    setBusy(false);
    if (r.error) return setErr(coachError(r.error.message));
    onCreated(r.data as string);
  };
  const sameTeam = events.filter(e => e.team === team);
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Новое событие')}</h1>
      <Segmented mode="filter" label={tr('Тип события')} value={kind} onChange={setKind} items={[{ value: 'championship', label: tr('Чемпионат') }, { value: 'festival', label: tr('Фестиваль') }, { value: 'cup', label: tr('Кубок') }]} />
      <label className="ks-label" htmlFor="e-team">{tr('Команда')}</label>
      <select id="e-team" className="ks-select" value={team} onChange={e => { setTeam(e.target.value); setCopy(''); }}>
        {teams.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
      <label className="ks-label" htmlFor="e-name">{tr('Название')}</label>
      <input id="e-name" className="ks-input" value={name} onChange={e => setName(e.target.value)} placeholder={tr('Например, Championship 2')} maxLength={80} />
      <label className="ks-label" htmlFor="e-date">{tr('Дата начала')}</label>
      <input id="e-date" className="ks-input" type="date" value={date} onChange={e => setDate(e.target.value)} />
      {admin && (
        <>
          <label className="ks-label" htmlFor="e-fee">{tr('Взнос с игрока, ₾')}</label>
          <input id="e-fee" className="ks-input" inputMode="decimal" value={fee} onChange={e => setFee(e.target.value.replace(/[^\d.]/g, '').slice(0, 7))} placeholder={defaultFee !== null ? String(defaultFee) : '0'} />
        </>
      )}
      {sameTeam.length > 0 && (
        <>
          <label className="ks-label" htmlFor="e-copy">{tr('Скопировать состав из события')}</label>
          <select id="e-copy" className="ks-select" value={copy} onChange={e => setCopy(e.target.value)}>
            <option value="">{tr('Не копировать')}</option>
            {sameTeam.map(e => <option key={e.id} value={e.id}>{eventTitle(e)} · {e.players}</option>)}
          </select>
        </>
      )}
      {err && <p className="error">{err}</p>}
      <button type="button" className="ks-btn" disabled={busy} onClick={() => void save()}>{tr('Создать событие')}</button>
    </main>
  );
}

// Событие: состав участников (добавить группу или игрока, убрать) и добавление игры.
export function EventScreen({ event, groups, admin = false, onBack, onAddMatch, onAddSeries, notice, seriesDrafts, onPublishDrafts }: { event: EventRow; groups: CoachGroup[]; admin?: boolean; onBack: () => void; onAddMatch?: () => void; onAddSeries?: () => void; notice?: string | null; seriesDrafts?: { id: string; items: { id: string; starts_at: string | null; opponent: string | null }[] }[]; onPublishDrafts?: (ids: string[]) => Promise<string | null> }) {
  const { ask, dialog: confirmDialog } = useConfirm();
  const [roster, setRoster] = useState<RosterRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Player[]>([]);
  const [busy, setBusy] = useState(false);
  const draftsLock = useRef(false); // синхронная защита от двойной публикации серии
  const [finished, setFinished] = useState(isFinished(event));
  const [cancelledEv, setCancelledEv] = useState(isCancelled(event));
  const [reason, setReason] = useState('');
  const [cancelNote, setCancelNote] = useState<string | null>(event.cancel_reason ?? null);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  // команда «U10» объединяет группы U10-A и U10-B
  const teamGroups = groups.filter(g => g.name === event.team || matchTeam(g.name) === event.team);

  useEffect(() => {
    void (async () => {
      const r = await supabase.rpc('event_roster', { t: event.id });
      if (r.error) return setError(errMsg(r.error));
      setRoster((r.data ?? []) as RosterRow[]);
    })();
  }, [event.id, reload]);

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      void supabase.from('players').select('id, full_name').ilike('full_name', `%${q.trim()}%`).order('full_name').limit(8).then(r => {
        if (!r.error) setFound((r.data ?? []) as Player[]);
      });
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const run = async (p: PromiseLike<{ error: { message: string } | null }>, ok?: string) => {
    setBusy(true);
    setMsg(null);
    const r = await p;
    setBusy(false);
    if (r.error) return setMsg(coachError(r.error.message));
    if (ok) setMsg(ok);
    setReload(n => n + 1);
  };
  const add = (ids: string[]) => run(supabase.rpc('event_roster_add', { t: event.id, ids }));
  // Массовое добавление: сначала показываем, сколько игроков добавится (без уже стоящих в составе), и ждем подтверждения.
  // Каждому добавленному ставится взнос события, поэтому случайное нажатие дорого стоит.
  const addGroup = async () => {
    if (teamGroups.length === 0) return;
    setMsg(null);
    const p = await supabase.from('players').select('id').in('group_id', teamGroups.map(g => g.id)).eq('status', 'active');
    if (p.error) return setMsg(coachError(p.error.message));
    const inRoster = new Set((roster ?? []).map(r => r.player_id));
    const ids = ((p.data ?? []) as { id: string }[]).map(x => x.id).filter(id => !inRoster.has(id));
    if (ids.length === 0) return setMsg(tr('Вся команда уже в составе.'));
    if (!(await ask({ title: tr('Добавить игроков в состав?'), lines: [[tr('Команда'), event.team], [tr('Добавится игроков'), String(ids.length)]], note: tr('Каждому добавленному игроку будет назначен взнос события. Добавлять нужно только тех, кто играет в этом соревновании.'), confirmLabel: tr('Добавить в состав') }))) return;
    await add(ids);
  };

  // статус соревнования меняет только администратор (event_set_status, миграция 0103)
  const toggleStatus = async () => {
    setBusy(true);
    setStatusErr(null);
    const r = await supabase.rpc('event_set_status', { t: event.id, s: finished ? 'active' : 'finished' });
    setBusy(false);
    if (r.error) return setStatusErr(coachError(r.error.message));
    setFinished(!finished);
  };

  // отмена, возврат и удаление события (миграция 0270): только администратор; отмена и удаление через окно подтверждения
  const cancelEvent = async () => {
    const r0 = reason.trim();
    if (!r0) return;
    if (!(await ask({ title: tr('Отменить турнир?'), lines: [[tr('Турнир'), eventTitle(event)], [tr('Команда'), event.team], [tr('Причина'), r0]], note: tr('В отмененный турнир нельзя добавлять игроков и игры и принимать платежи. Состав и принятые платежи сохранятся; вернуть деньги нужно отдельно.'), confirmLabel: tr('Отменить турнир'), danger: true }))) return;
    setBusy(true);
    setStatusErr(null);
    const r = await supabase.rpc('event_cancel', { t: event.id, reason: r0 });
    setBusy(false);
    if (r.error) return setStatusErr(coachError(r.error.message));
    setCancelledEv(true);
    setCancelNote(r0);
  };
  const restoreEvent = async () => {
    setBusy(true);
    setStatusErr(null);
    const r = await supabase.rpc('event_restore', { t: event.id });
    setBusy(false);
    if (r.error) return setStatusErr(coachError(r.error.message));
    setCancelledEv(false);
    setFinished(false);
  };
  const deleteEvent = async () => {
    if (!(await ask({ title: tr('Удалить событие?'), lines: [[tr('Событие'), eventTitle(event)], [tr('Команда'), event.team], [tr('В составе'), String(roster?.length ?? event.players)]], note: tr('Событие и его неоплаченный состав будут удалены безвозвратно. Если есть игры или платежи, удаление не выполнится: используйте «Отменить турнир».'), confirmLabel: tr('Удалить событие'), danger: true }))) return;
    setBusy(true);
    setStatusErr(null);
    const r = await supabase.rpc('event_delete', { t: event.id });
    setBusy(false);
    if (r.error) return setStatusErr(coachError(r.error.message));
    onBack();
  };

  if (error) return <Failure title={tr('Не удалось загрузить состав')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={<BackNav onBack={onBack} managed />} />;
  if (!roster) return <Loading />;
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{eventTitle(event)}</h1>
      <p className="muted">{KIND_TITLE[event.kind]} · {event.team}{event.starts_on ? ` · ${fmtDate(event.starts_on)}` : ''} {cancelledEv ? <Pill tone="danger">{tr('Отменен')}</Pill> : finished ? <Pill tone="neutral">{tr('Завершен')}</Pill> : <Pill tone="success">{tr('Идет')}</Pill>}</p>
      {cancelledEv && <p className="ks-card note" role="status">{cancelNote ? tr('Турнир отменен: {note}. Состав, игры и платежи не меняются.', { note: cancelNote }) : tr('Турнир отменен. Состав, игры и платежи не меняются.')}</p>}
      {admin && !cancelledEv && (
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void toggleStatus()}>{finished ? tr('Вернуть в работу') : tr('Завершить соревнование')}</button>
      )}
      {admin && cancelledEv && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void restoreEvent()}>{tr('Вернуть турнир')}</button>}
      {admin && !cancelledEv && (
        <>
          <label className="ks-label" htmlFor="e-cancel-reason">{tr('Причина отмены турнира')}</label>
          <input id="e-cancel-reason" className="ks-input" value={reason} onChange={e => setReason(e.target.value)} maxLength={200} placeholder={tr('Например, не набрали команды')} />
          <button type="button" className="ks-btn secondary" disabled={busy || !reason.trim()} onClick={() => void cancelEvent()}>{tr('Отменить турнир')}</button>
        </>
      )}
      {admin && event.games === 0 && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void deleteEvent()}>{tr('Удалить событие')}</button>}
      {statusErr && <p className="error">{statusErr}</p>}
      <h2 className="ks-sub">{tr('Состав на чемпионат: {rosterN}', { rosterN: roster.length })}</h2>
      <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>{tr('Эти игроки автоматически попадают во все матчи события. Внутри матча отмечается, кто играл; гостя, которого нет в списке, добавляют в конкретный матч.')}</p>
      {teamGroups.length > 0 && !cancelledEv && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void addGroup()}>{tr('Добавить всю команду {team}', { team: event.team })}</button>}
      {roster.length === 0 ? (
        <EmptyState icon="users" title={tr('В составе пока никого')} text={tr('Добавьте игроков группы или найдите игрока по имени.')} />
      ) : (
        roster.map(p => (
          <ListRow key={p.player_id} avatar={p.full_name} title={p.full_name} sub={p.group_name ? [p.group_name] : undefined}
            end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} aria-label={tr('Убрать: {full_name}', { full_name: p.full_name })} disabled={busy} onClick={() => void run(supabase.rpc('event_roster_remove', { t: event.id, pid: p.player_id }))}>{tr('Убрать')}</button>} />
        ))
      )}
      {!cancelledEv && <>
      <h2 className="ks-sub">{tr('Добавить игрока')}</h2>
      <input className="ks-input" value={q} onChange={e => setQ(e.target.value)} placeholder={tr('Фамилия или имя (от 2 букв)')} aria-label={tr('Найти игрока')} list="ks-found-names" autoComplete="off" {...searchFocusProps} /><NameDatalist id="ks-found-names" names={found.map(f => f.full_name)} />
      {found.filter(f => !roster.some(r => r.player_id === f.id)).map(f => (
        <ListRow key={f.id} avatar={f.full_name} title={f.full_name} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} disabled={busy} onClick={() => { setQ(''); setFound([]); void add([f.id]); }}>{tr('Добавить')}</button>} />
      ))}
      </>}
      {admin && <EventFees eventId={event.id} reloadKey={reload} cancelled={cancelledEv} onChanged={() => setReload(n => n + 1)} />}
      {!cancelledEv && <>
      {notice && <p className="muted" role="status">{notice}</p>}
      {onPublishDrafts && (seriesDrafts ?? []).map(g => (
        <div key={g.id} className="ks-card" aria-label={tr('Черновики серии')}>
          <h2 className="ks-sub">{tr('Черновики серии')}</h2>
          <p className="muted" style={{ fontSize: 13 }}>{tr('Матчей серии, еще не опубликованных: {itemsN}. Родители получат одно сообщение со всеми днями. Публикация матчей по одному даст отдельное сообщение на каждый.', { itemsN: g.items.length })}</p>
          {[...g.items].sort((x, y) => String(x.starts_at).localeCompare(String(y.starts_at))).map(d => (
            <p key={d.id} style={{ margin: '2px 0', fontSize: 14 }}>{d.starts_at ? fmtWhen(d.starts_at) : tr('без даты')}{d.opponent ? ` · ${d.opponent}` : ''}</p>
          ))}
          <button type="button" className="ks-btn" disabled={busy} onClick={async () => {
            if (draftsLock.current) return;
            draftsLock.current = true;
            setBusy(true);
            setMsg(null);
            try {
              const err = await onPublishDrafts([...g.items].sort((x, y) => String(x.starts_at).localeCompare(String(y.starts_at))).map(d => d.id));
              if (err) setMsg(err);
            } finally { draftsLock.current = false; setBusy(false); }
          }}>{tr('Опубликовать черновики серией')}</button>
        </div>
      ))}
      <h2 className="ks-sub">{tr('Матчи турнира')}</h2>
      <p className="muted" style={{ fontSize: 13 }}>{tr('Состав матча берется из заявки турнира, правка состава матча заявку не меняет.')}</p>
      <button type="button" className="ks-btn" disabled={!onAddMatch} onClick={() => onAddMatch?.()}>{tr('Добавить матч')}</button>
      <button type="button" className="ks-btn secondary" disabled={!onAddSeries} onClick={() => onAddSeries?.()}>{tr('Добавить матчи (серия)')}</button>
      </>}
      {msg && <p className="error">{msg}</p>}
      {confirmDialog}
    </main>
  );
}
