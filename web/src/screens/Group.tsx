import CoachSquadRead from './CoachSquadRead';
import ParentContacts from './ParentContacts';
import { useEffect, useRef, useState } from 'react';
import { coachError, fmtDate, plural, type CoachGroup, errMsg } from '../lib/coach';
import { fetchLedgerTotals } from '../lib/pointsLedger';
import { supabase } from '../lib/supabase';
import { tgApp } from '../lib/telegram';
import { useNav, useNavState } from '../nav';
import { EmptyState, ListRow, Pill, Segmented, SkeletonRows } from '../ui/components';
import { GroupPicker } from '../ui/coach';
import { BackNav } from '../ui/nav';
import { Failure } from './Message';
import QuarterNotes from './QuarterNotes';
import { noteQuarters, todayTbilisi } from '../lib/quarter';
import PlayerProgress from './PlayerProgress';
import PointsLedger from './PointsLedger';
import { tr } from '../i18n';

interface Player { id: string; full_name: string }
interface ManualRow { id: string; points: number; event_date: string; status: string; cancel_reason: string | null; components: { note?: string } | null }
interface ManualStatus { active: boolean; remaining?: Record<string, number>; month_total?: number; month_cap?: number }
interface Parent { player_id: string; parent_name: string | null; telegram_id: number }

// «Группа»: игроки группы; карточка игрока с ручными баллами и контактами родителей.
type CoachProfileScope = { actorId: string | null; clubId: string | null; current: () => boolean; signal: AbortSignal };
type GroupProps = { groups: CoachGroup[]; coach?: boolean; profileScope?: CoachProfileScope };

export default function Group(props: GroupProps) {
  const nav = useNav();
  const squad = props.coach && nav.top.screen === 'coachSquad' ? props.groups.find(g => g.id === nav.top.params.gid) : undefined;
  if (squad) return <CoachSquadRead key={squad.id} gid={squad.id} groupName={squad.name} back={() => nav.back()} />;
  const noted = nav.top.screen === 'quarterNotes' ? props.groups.find(g => g.id === nav.top.params.gid) : undefined;
  if (noted) return <QuarterNotes gid={noted.id} groupName={noted.name} onBack={() => nav.back()} />;
  return <GroupRoster {...props} />;
}

function GroupRoster({ groups, coach = false, profileScope }: GroupProps) {
  // Выбранная группа возвращается при «Назад» из карточки игрока; карточка — запись стека раздела
  const nav = useNav();
  const [gidPick, setGid] = useNavState('gid', groups[0]?.id ?? '', { entry: 0, persist: { kind: 'uuid' } });
  const gid = groups.some(g => g.id === gidPick) ? gidPick : groups[0]?.id ?? ''; // сохраненной группы может уже не быть
  type Roster = { gid: string; players: Player[]; totals: Record<string, number> | null };
  const [roster, setRoster] = useState<Roster | null>(null);
  const loadedGroup = useRef<string | null>(null);
  const [error, setError] = useState<{ gid: string; text: string } | null>(null);
  const [reload, setReload] = useState(0);
  const inPlayer = nav.top.screen === 'player';

  useEffect(() => {
    // Opening the player already verified in this group must not tear down and remount
    // their card. Revalidate the ranking on return without discarding a same-group list.
    if (inPlayer && loadedGroup.current === gid) return;
    let current = true;
    void (async () => {
      const p = await supabase.from('players').select('id, full_name').eq('group_id', gid).eq('status', 'active').order('full_name');
      if (!current) return;
      if (p.error) {
        loadedGroup.current = null;
        setRoster(null);
        return setError({ gid, text: errMsg(p.error) });
      }
      const list = (p.data ?? []) as Player[];
      const led = await fetchLedgerTotals(list.map(x => x.id));
      if (!current) return;
      loadedGroup.current = gid;
      setError(null);
      setRoster({ gid, players: list, totals: led.error ? null : led.totals });
    })();
    return () => { current = false; };
  }, [gid, reload, inPlayer]);

  if (error?.gid === gid) return <Failure title={tr('Не удалось загрузить группу')} text={error.text} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const current = roster?.gid === gid ? roster : null;
  const players = current?.players;
  const totals = current?.totals;
  const open = inPlayer ? players?.find(p => p.id === nav.top.params.id) : undefined;
  if (open) return <PlayerCard key={open.id} gid={gid} player={open} onBack={() => nav.back()} profileScope={coach ? profileScope : undefined} />;
  if (inPlayer && !current) return <main className="page"><BackNav onBack={() => nav.back()} managed /><h1>{tr('Игрок')}</h1><div role="status" aria-label={tr('Загрузка')}><PointsFormSkeleton /></div></main>;

  return (
    <main className="page ks-group-roster">
      <h1>{tr('Группа')}</h1>
      <GroupPicker groups={groups} value={gid} onChange={setGid} />
      {coach && gid && <div><ListRow title={tr('Состав и посещаемость')} sub={[tr('Посещаемость за 30 дней')]} onClick={() => nav.push('coachSquad', { gid })} /></div>}
      {noteQuarters(todayTbilisi()).length > 0 && (!players || players.length > 0) && <div className="ks-roster-note">
        {!players ? <div className="ks-roster-note-loading" aria-hidden="true">
          <ListRow title={tr('Слово за 3 месяца')} sub={[tr('Пара фраз родителю о каждом ребенке')]} end={<span className="ks-chev" aria-hidden="true" />} />
        </div> : <ListRow title={tr('Слово за 3 месяца')} sub={[tr('Пара фраз родителю о каждом ребенке')]} onClick={() => nav.push('quarterNotes', { gid })} />}
      </div>}
      {current && !totals && (
        <p className="muted" role="alert">
          {tr('Не удалось загрузить баллы, поэтому баллов и мест нет. Список показан по алфавиту.')}{' '}
          <button type="button" className="ks-back" onClick={() => setReload(n => n + 1)}>{tr('Повторить')}</button>
        </p>
      )}
      {!players ? <div className="ks-roster-loading" role="status" aria-label={tr('Загрузка')}><SkeletonRows /></div> : players.length === 0 ? (
        <EmptyState icon="users" title={tr('В группе нет игроков')} />
      ) : (
        (() => {
          const list = totals ? [...players].sort((a, b) => (totals[b.id] ?? 0) - (totals[a.id] ?? 0) || a.full_name.localeCompare(b.full_name, 'ru')) : players;
          const places = totals ? competitionPlaces(list.map(p => totals[p.id] ?? 0)) : [];
          return list.map((p, i) => (
            <ListRow
              key={p.id}
              avatar={p.full_name}
              title={p.full_name}
              sub={totals ? [tr('Место {x} по баллам', { x: places[i] })] : undefined}
              end={totals && <Pill tone="primary">{totals[p.id] ?? 0}</Pill>}
              onClick={() => nav.push('player', { id: p.id })}
            />
          ));
        })()
      )}
    </main>
  );
}

// Места при равных баллах: равные баллы делят место, следующее пропускается (1, 1, 1, 4).
// Вход отсортирован по убыванию баллов.
export function competitionPlaces(sortedDesc: number[]): number[] {
  const out: number[] = [];
  sortedDesc.forEach((v, i) => out.push(i > 0 && v === sortedDesc[i - 1] ? out[i - 1] : i + 1));
  return out;
}

// Reserve the shape of the score controls; the shells expose no made-up scores or actions.
function PointsFormSkeleton() {
  return <div className="ks-card ks-points-placeholder" aria-hidden="true">
    <i className="choice" /><i className="allowance" /><i className="caption" /><i className="input" /><i className="save" />
  </div>;
}

// #992: one fresh, read-only projection after opening a player in an assigned
// group. Missing/denied embedded rows are not a confirmed empty position.
function CoachPosition({ playerId, gid, scope }: { playerId: string; gid: string; scope: CoachProfileScope }) {
  const { actorId, clubId, current, signal } = scope;
  const [attempt, retry] = useState(0);
  type Result = { attempt: number; signal: AbortSignal; current: () => boolean } & ({ position: string | null } | { error: true });
  const [loaded, setLoaded] = useState<Result | null>(null);

  useEffect(() => {
    let live = true;
    const authorized = () => live && Boolean(actorId) && !signal.aborted && current();
    if (!authorized()) return;
    void (async () => {
      try {
        let query = supabase.from('players').select('id, group_id, status, player_profiles!inner(primary_position)')
          .eq('id', playerId).eq('group_id', gid).eq('status', 'active');
        // Old single-club accounts may not have club_id. The assigned group
        // and restrictive my_club RLS still apply (0363).
        if (clubId) query = query.eq('club_id', clubId);
        const { data, error } = await query.abortSignal(signal).maybeSingle();
        if (!authorized()) return;
        const row = data as { id: string; group_id: string; status: string; player_profiles: { primary_position: unknown } | null } | null;
        const position = row?.player_profiles?.primary_position;
        if (error || row?.id !== playerId || row.group_id !== gid || row.status !== 'active'
            || (position !== null && (typeof position !== 'string' || !position.trim() || [...position].length > 40))) {
          setLoaded({ attempt, signal, current, error: true });
          return;
        }
        setLoaded({ attempt, signal, current, position });
      } catch {
        if (authorized()) setLoaded({ attempt, signal, current, error: true });
      }
    })();
    return () => { live = false; };
  }, [actorId, clubId, current, signal, playerId, gid, attempt]);

  if (!actorId || signal.aborted || !current()) return null;
  const result = loaded?.attempt === attempt && loaded.signal === signal && loaded.current === current ? loaded : null;
  return <p className="muted" style={{ margin: '0 0 8px', overflowWrap: 'anywhere' }}
    role={!result ? 'status' : 'error' in result ? 'alert' : undefined}>
    {!result ? tr('Позиция: {primary_position}', { primary_position: '…' })
      : 'error' in result ? <>{tr('Не удалось загрузить позицию')}{' '}
        <button type="button" className="ks-back" onClick={() => retry(n => n + 1)}>{tr('Повторить')}</button></>
      : tr('Позиция: {primary_position}', { primary_position: result.position ?? tr('Не указана') })}
  </p>;
}

function PlayerCard({ gid, player, onBack, profileScope }: { gid: string; player: Player; onBack: () => void; profileScope?: CoachProfileScope }) {
  const [ledger, setLedger] = useState<{ total: number; count: number } | null>(null);
  const [parents, setParents] = useState<Parent[] | null | 'na'>(null);
  const [nicks, setNicks] = useState<Record<string, string>>({}); // telegram_id → ник (0218); пока функции нет или она отказала, ников нет
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [pts, setPts] = useState('1');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // ручные баллы по правилам (миграция 0123); пока правила не действуют, начислять нельзя
  const [manual, setManual] = useState<ManualStatus | null | undefined>(undefined);
  const [manualRows, setManualRows] = useState<ManualRow[]>([]);
  const [manualError, setManualError] = useState<string | null>(null); // ошибка чтения журнала ручных баллов: не выдается за «начислений нет»
  const [manualTry, setManualTry] = useState(0);
  const [req, setReq] = useState(() => crypto.randomUUID());
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [progress, setProgress] = useState(false); // «Прогресс» (#1088, П8): грузится только после нажатия

  useEffect(() => {
    void (async () => {
      const st = await supabase.rpc('points_manual_status', { p: player.id });
      // ошибка статуса не равна «ручных начислений нет»: прежние данные остаются, показываются предупреждение и повтор
      if (st.error) return setManualError(errMsg(st.error));
      const info = st.data as ManualStatus | null;
      setManual(info?.active ? info : null);
      if (!info?.active) { setManualError(null); return setManualRows([]); }
      const rows = await supabase.from('points_ledger').select('id, points, event_date, status, cancel_reason, components').eq('player_id', player.id).eq('source_type', 'manual').order('event_date', { ascending: false }).order('created_at', { ascending: false }).limit(30);
      if (rows.error) return setManualError(errMsg(rows.error)); // уже загруженные строки остаются на экране
      setManualError(null);
      setManualRows((rows.data ?? []) as ManualRow[]);
    })();
  }, [player.id, reload, manualTry]);

  useEffect(() => {
    void (async () => {
      let total = 0;
      let count = 0;
      let after: string | null = null; // по ключу (id), а не по смещению: запись между страницами не дает дубля
      for (;;) {
        let q = supabase.from('points_ledger').select('id, points').eq('player_id', player.id).eq('status', 'active');
        if (after) q = q.gt('id', after);
        const e = await q.order('id', { ascending: true }).limit(1000);
        if (e.error) return setError(errMsg(e.error));
        const page = (e.data ?? []) as { id: string; points: number }[];
        for (const r of page) { total += r.points; count += 1; }
        if (page.length < 1000) break;
        after = page[page.length - 1].id;
      }
      setLedger({ total, count });
    })();
  }, [player.id, reload]);

  const award = async () => {
    if (!ledger || busy) return;
    setBusy(true);
    setMsg(null);
    // новая система: заявка с постоянным req, повтор после обрыва связи не создает второе начисление
    const r = await supabase.rpc('points_manual_award', { p: player.id, pts: Number(pts), note, req });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: coachError(r.error.message) });
    setReq(crypto.randomUUID());
    setNote('');
    setMsg({ ok: true, text: tr('Баллы начислены.') });
    setLedger(null);
    setReload(n => n + 1);
  };
  const cancelManual = async (id: string) => {
    if (!ledger || busy) return;
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('points_manual_cancel', { entry: id, reason });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: coachError(r.error.message) });
    setCancelId(null);
    setReason('');
    setMsg({ ok: true, text: tr('Начисление отменено.') });
    setLedger(null);
    setReload(n => n + 1);
  };
  if (error) return <Failure title={tr('Не удалось загрузить игрока')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={<BackNav onBack={onBack} managed />} />;
  const total = ledger?.total ?? 0;
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1 style={{ overflowWrap: 'anywhere' }}>{player.full_name}</h1>
      {profileScope && <CoachPosition key={JSON.stringify([profileScope.actorId, profileScope.clubId, gid, player.id])}
        playerId={player.id} gid={gid} scope={profileScope} />}
      <p className="muted" style={{ marginBottom: 12 }}>{ledger
        ? <>{tr('Всего: {total} {word}', { total, word: plural(total) })}{ledger.count > 0 ? tr(' · начислений: {count}', { count: ledger.count }) : ''}</>
        : <span className="ks-points-line" role="status" aria-label={tr('Загрузка')} />}</p>
      <button type="button" className="ks-btn secondary" style={{ marginBottom: 12 }} aria-expanded={progress} onClick={() => setProgress(v => !v)}>{progress ? tr('Скрыть прогресс') : tr('Прогресс')}</button>
      {progress && <PlayerProgress playerId={player.id} />}

      <h2 className="ks-sub">{tr('Ручные баллы')}</h2>
      {manual === undefined && !manualError ? <PointsFormSkeleton /> : !manual ? (
        manualError ? (
          <p className="muted" role="alert">
            {tr('Не удалось проверить, доступны ли ручные баллы: {err}', { err: manualError })}{' '}
            <button type="button" className="ks-back" onClick={() => setManualTry(n => n + 1)}>{tr('Повторить')}</button>
          </p>
        ) : (
          <p className="muted">{tr('Ручные баллы доступны, когда действуют правила баллов.')}</p>
        )
      ) : (
      <div className="ks-card">
        <Segmented mode="filter"
          label={tr('Сколько баллов')}
          value={pts}
          onChange={setPts}
          items={(manual?.remaining ? Object.keys(manual.remaining).sort() : ['1', '2', '3', '4', '5']).map(v => ({ value: v, label: '+' + v }))}
        />
        {manual?.remaining && (
          <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
            {tr('Осталось в этом месяце: {left}. Всего за месяц {total} из {cap}.', { left: Object.keys(manual.remaining).sort().map(k => `+${k} — ${manual.remaining?.[k] ?? 0}`).join(', '), total: manual.month_total ?? 0, cap: manual.month_cap ?? 0 })}
          </p>
        )}
        <label className="ks-label" htmlFor="b-note">{tr('За что (увидит родитель)')}</label>
        <input id="b-note" className="ks-input" value={note} maxLength={200} onChange={e => { setNote(e.target.value); setMsg(null); }} placeholder={tr('Например: отлично играл в защите')} />
        {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
        <div style={{ height: 10 }} />
        <button type="button" className="ks-btn" disabled={!ledger || busy || note.trim() === ''} onClick={() => void award()}>
          {tr('Начислить')}
        </button>
      </div>
      )}

      <ParentContacts gid={gid} playerId={player.id} />

      {manual && (manualRows.length > 0 || manualError) && (
        <>
          <h2 className="ks-sub">{tr('Ручные начисления')}</h2>
          {manualError && (
            <p className="muted" role="alert">
              {manualRows.length > 0 ? tr('Не удалось загрузить ручные начисления, показаны ранее загруженные: {err}', { err: manualError }) : tr('Не удалось загрузить ручные начисления: {err}', { err: manualError })}{' '}
              <button type="button" className="ks-back" onClick={() => setManualTry(n => n + 1)}>{tr('Повторить')}</button>
            </p>
          )}
          {manualRows.map(m => (
            <div className="ks-card" key={m.id}>
              <div className="ks-line">
                <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{m.components?.note ?? tr('Без комментария')}</span>
                <Pill tone="primary">+{m.points}</Pill>
              </div>
              <div className="ks-muted" style={{ fontSize: 13 }}>{fmtDate(m.event_date)}{m.status === 'cancelled' ? tr(' · отменено: {x}', { x: m.cancel_reason ?? '' }) : ''}</div>
              {m.status === 'active' && cancelId !== m.id && (
                <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={!ledger || busy} onClick={() => { if (!ledger) return; setCancelId(m.id); setReason(''); setMsg(null); }}>{tr('Отменить')}</button>
              )}
              {cancelId === m.id && (
                <div style={{ marginTop: 8 }}>
                  <label className="ks-label" htmlFor="b-reason">{tr('Причина отмены')}</label>
                  <input id="b-reason" className="ks-input" value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder={tr('Например: начислил не тому ребенку')} />
                  <div className="ks-actions" style={{ marginTop: 8 }}>
                    <button type="button" className="ks-btn secondary" onClick={() => setCancelId(null)}>{tr('Не отменять')}</button>
                    <button type="button" className="ks-btn" disabled={!ledger || busy || reason.trim() === ''} onClick={() => void cancelManual(m.id)}>{tr('Подтвердить отмену')}</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </>
      )}

      <h2 className="ks-sub">{tr('История баллов')}</h2>
      {!ledger ? <div className="ks-card" aria-busy="true"><b>{tr('Баллы')}</b><span className="ks-points-line" /></div> : ledger.count === 0 ? <p className="muted">{tr('Начислений пока нет.')}</p> : <PointsLedger playerId={player.id} />}
    </main>
  );
}
