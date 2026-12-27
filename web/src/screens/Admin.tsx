import { SectionTabs } from '../ui/SectionTabs';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNav, useNavState, useNavStore } from '../nav';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow } from '../ui/components';
import { ConfirmSheet, useConfirm } from '../ui/ConfirmSheet';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { Failure, Loading } from './Message';
import ParentsRoster from './ParentsRoster';
import { VerifiedPlayers } from './Players';
import { errMsg } from '../lib/coach';
import { genericKnown, userError } from '../lib/userError';
import { tr } from '../i18n';
import './Admin.css';

interface Pending {
  id: string;
  created_at: string;
  player_id: string;
  user_id: string;
  users: { display_name: string | null; telegram_id: number } | null;
  players: { full_name: string; groups: { name: string } | null } | null;
}

// Подсказка админу: кто уже привязан к этому ребенку и сколько детей уже у этого родителя.
interface Hint { guardians: string[]; childCount: number }
interface GuardianRow { player_id: string; user_id: string; users: { display_name: string | null } | null; players: { full_name: string } | null }

interface Del { id: string; created_at: string; users: { display_name: string | null; telegram_id: number } | null }

/** Запрос уже закрыт: его решил другой администратор, отменил родитель или прошла попытка, на которую не пришел ответ. */
const alreadyClosed = (e: { message: string }) => e.message.includes('already decided') || e.message.includes('already handled');
const actionError = (e: unknown): string => userError(e, m =>
  m.includes('guardian limit') ? tr('Связь не добавлена: у ребенка уже четыре привязанных родителя. Сначала один из них должен убрать свою связь у себя в приложении.')
    : m.includes('admin or coach') ? tr('Нельзя: это администратор или тренер, за ними числятся действия в журналах. Разберите вручную.')
    : genericKnown(m));

// Подтверждение связей «родитель — ребенок». Видно только администратору (проверяет и база).
export default function Admin({ canOpenGuardianCoverage = false }: { canOpenGuardianCoverage?: boolean } = {}) {
  const nav = useNav();
  const store = useNavStore();
  const coverageOpen = nav.top.screen === 'requests.guardian.coverage';
  const sectionEntry = Math.max(0, nav.entries.findIndex(e => e.screen === 'section' && e.params.id === 'requests'));
  const [rows, setRows] = useState<Pending[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Ошибка действия живет в карточке своего запроса и не закрывает остальной экран; закрытые запросы остаются на месте без кнопок (#1269).
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [closed, setClosed] = useState<Record<string, true>>({});
  const [deletions, setDeletions] = useState<{ status: 'loading' } | { status: 'ready'; rows: Del[] } | { status: 'error' }>({ status: 'loading' });
  const [reject, setReject] = useState<Del | null>(null);
  const [reason, setReason] = useState('');
  const [rejectError, setRejectError] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const rejectInFlight = useRef(false);
  const rejectTrigger = useRef<HTMLButtonElement | null>(null);
  const deletionsHeading = useRef<HTMLHeadingElement | null>(null);
  useLayoutEffect(() => {
    if (reject || !rejectTrigger.current) return;
    const trigger = rejectTrigger.current;
    rejectTrigger.current = null;
    (trigger.isConnected ? trigger : deletionsHeading.current)?.focus({ preventScroll: true });
  }, [reject]);
  const cancelReject = useCallback(() => {
    if (!rejectInFlight.current) setReject(null);
  }, []);
  const [hints, setHints] = useState<Record<string, Hint>>({});
  const [tab, setTab] = useNavState<'requests' | 'parents'>('ad.tab', 'requests', { entry: sectionEntry, persist: { kind: 'enum', values: ['requests', 'parents'] } });

  const load = useCallback(async () => {
    let list: Pending[];
    try {
      const r = await supabase
        .from('link_requests')
        .select('id, created_at, player_id, user_id, users!link_requests_user_id_fkey(display_name, telegram_id), players(full_name, groups(name))')
        .eq('status', 'pending')
        .order('created_at');
      if (r.error) return setError(errMsg(r.error));
      list = (r.data ?? []) as unknown as Pending[];
    } catch (e) {
      return setError(errMsg(e));
    }
    setError(null);
    setRows(list);
    // подсказки не критичны: при ошибке просто не показываем
    const pids = [...new Set(list.map(x => x.player_id))];
    const uids = [...new Set(list.map(x => x.user_id))];
    if (!list.length) return;
    try {
      const sel = 'player_id, user_id, users(display_name), players(full_name)';
      const [byPlayer, byUser] = await Promise.all([
        supabase.from('player_guardians').select(sel).in('player_id', pids),
        supabase.from('player_guardians').select(sel).in('user_id', uids),
      ]);
      const pg = (byPlayer.data ?? []) as unknown as GuardianRow[];
      const ug = (byUser.data ?? []) as unknown as GuardianRow[];
      const h: Record<string, Hint> = {};
      for (const x of list) {
        h[x.id] = {
          guardians: pg.filter(g => g.player_id === x.player_id && g.user_id !== x.user_id).map(g => g.users?.display_name ?? tr('без имени')),
          childCount: new Set(ug.filter(g => g.user_id === x.user_id).map(g => g.player_id)).size,
        };
      }
      setHints(byPlayer.error || byUser.error ? {} : h);
    } catch {
      setHints({});
    }
  }, []);

  const loadDeletions = useCallback(async () => {
    setDeletions({ status: 'loading' });
    try {
      const d = await supabase.from('data_requests').select('id, created_at, users!data_requests_user_id_fkey(display_name, telegram_id)').eq('status', 'open').order('created_at');
      setDeletions(d.error ? { status: 'error' } : { status: 'ready', rows: (d.data ?? []) as unknown as Del[] });
    } catch {
      setDeletions({ status: 'error' });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadDeletions(); }, [loadDeletions]);

  const { ask, dialog } = useConfirm();

  /** Действие с одним запросом. true: сервер подтвердил; ошибка остается в карточке этого запроса. */
  const act = async (id: string, call: () => PromiseLike<{ error: { message: string } | null }>): Promise<boolean> => {
    setBusy(id);
    setRowErrors(({ [id]: _, ...rest }) => rest);
    let error: { message: string } | null;
    try {
      error = (await call()).error;
    } catch (e) {
      error = e instanceof Error ? e : new Error('request failed');
    }
    setBusy(null);
    if (!error) return true;
    if (alreadyClosed(error)) setClosed(c => ({ ...c, [id]: true }));
    else setRowErrors(x => ({ ...x, [id]: actionError(error) }));
    return false;
  };

  const decide = async (row: Pending, approve: boolean) => {
    const ok = await ask({
      title: approve ? tr('Подтвердить связь?') : tr('Отклонить связь?'),
      lines: [[tr('Ребенок'), row.players?.full_name], [tr('Группа'), row.players?.groups?.name], [tr('Родитель'), row.users?.display_name ?? tr('без имени')]],
      note: approve ? tr('Родитель получит доступ к карточке этого ребенка.') : tr('Родитель не получит доступ к карточке ребенка.'),
      confirmLabel: approve ? tr('Подтвердить') : tr('Отклонить'),
      danger: !approve,
    });
    if (!ok) return;
    if (await act(row.id, () => supabase.rpc('decide_link', { r: row.id, approve }))) await load();
  };

  const erase = async (d: Del) => {
    if (!(await ask({ title: tr('Удалить данные родителя?'), lines: [[tr('Родитель'), d.users?.display_name ?? tr('без имени')]], note: tr('Будут удалены связи с детьми, запросы и отметки о согласии; имя в профиле очистится. Отменить нельзя.'), confirmLabel: tr('Удалить данные'), danger: true }))) return;
    if (await act(d.id, () => supabase.rpc('erase_parent', { r: d.id }))) await Promise.all([load(), loadDeletions()]);
  };

  const openReject = (d: Del, trigger: HTMLButtonElement) => {
    rejectTrigger.current = trigger;
    setReason('');
    setRejectError(false);
    setReject(d);
  };
  const rejectDel = async () => {
    if (!reject || rejectInFlight.current) return;
    rejectInFlight.current = true;
    setRejecting(true);
    setRejectError(false);
    try {
      const r = await supabase.rpc('reject_data_request', { r: reject.id, why: reason });
      if (r.error && alreadyClosed(r.error)) {
        setClosed(c => ({ ...c, [reject.id]: true }));
        setReject(null);
        return;
      }
      if (r.error) {
        setRejectError(true);
        return;
      }
      setReject(null);
      void loadDeletions();
    } catch {
      setRejectError(true);
    } finally {
      rejectInFlight.current = false;
      setRejecting(false);
    }
  };

  if (coverageOpen) return <VerifiedPlayers coverageBack={nav.back} />;
  if (!rows && !error) return <Loading title={tr('Запросы родителей')} />;
  const queue = error ? [] : rows ?? [];
  const waiting = queue.filter(r => !closed[r.id]).length;
  return (
    <main className="page">
      <h1>{tr('Запросы родителей')}</h1>
      {canOpenGuardianCoverage && <div className="ks-card"><ListRow icon="users" title={tr('Дети без привязки')} sub={[tr('Игроки · Привязки родителей')]} onClick={() => { if (store.top(nav.root).screen !== 'requests.guardian.coverage') nav.push('requests.guardian.coverage'); }} /></div>}
      <SectionTabs label={tr('Раздел')} value={tab} onChange={setTab} items={[{ value: 'requests', label: `${tr('Запросы')}${waiting ? ` (${waiting})` : ''}` }, { value: 'parents', label: tr('Родители') }]}>
        {tab === 'parents' && <ParentsRoster />}
        {dialog}
        {reject && (
          <ConfirmSheet
            title={tr('Отклонить запрос?')}
            note={tr('Родитель увидит причину отказа, если ее указать.')}
            confirmLabel={rejecting ? tr('Отклоняем…') : tr('Отклонить запрос')}
            danger
            busy={rejecting}
            onConfirm={() => void rejectDel()}
            onCancel={cancelReject}
          >
            <ExpandableTextarea label={tr('Причина отказа (необязательно)')} rows={3} expandable={false}
              readOnly={rejecting} value={reason} onChange={setReason} />
            {rejectError && <p role="alert">{tr('Не удалось отклонить запрос. Попробуйте еще раз.')}</p>}
          </ConfirmSheet>
        )}
        {tab === 'requests' && error && <Failure embedded title={tr('Не удалось загрузить запросы')} text={error} onRetry={() => { setError(null); setRows(null); void load(); }} />}
        {tab === 'requests' && !error && queue.length === 0 && <EmptyState icon="box" title={tr('Новых запросов нет')} text={tr('Когда родитель попросит связать его с ребенком, запрос появится здесь.')} />}
        {tab === 'requests' && queue.map(r => (
          <section className="ks-card" key={r.id}>
            <h2 className="ks-admin-request-name">{r.players?.full_name}</h2>
            <p className="muted">{r.players?.groups?.name ?? tr('без группы')}</p>
            <p>
              {tr('Запрашивает:')} <strong className="ks-admin-request-name">{r.users?.display_name ?? tr('без имени')}</strong> <span className="muted">(Telegram ID {r.users?.telegram_id})</span>
            </p>
            {!closed[r.id] && hints[r.id] && (
              <p className="muted">
                {hints[r.id].guardians.length ? tr('У ребенка уже привязаны: {x}.', { x: hints[r.id].guardians.join(', ') }) : tr('У ребенка пока нет привязанных родителей.')}{' '}
                {hints[r.id].childCount ? tr('У этого родителя уже привязано детей: {childCount}.', { childCount: hints[r.id].childCount }) : tr('Это первая привязка родителя.')}
              </p>
            )}
            {rowErrors[r.id] && <p role="alert">{rowErrors[r.id]}</p>}
            {closed[r.id] ? <p role="status">{tr('Запрос уже решен или отменен родителем. Делать ничего не нужно.')}</p> : <div className="ks-btns">
              <button className="ks-btn" disabled={busy === r.id} onClick={() => void decide(r, true)}>
                {tr('Подтвердить')}
              </button>
              <button className="ks-btn secondary" disabled={busy === r.id} onClick={() => void decide(r, false)}>
                {tr('Отклонить')}
              </button>
            </div>}
          </section>
        ))}
        {tab === 'requests' && (
          <>
            <h2 ref={deletionsHeading} tabIndex={-1} style={{ marginTop: 28 }}>{tr('Запросы на удаление данных')}</h2>
            {deletions.status === 'loading' && <Loading rows={2} />}
            {deletions.status === 'error' && (
              <Failure title={tr('Не удалось загрузить запросы на удаление данных')}
                text={tr('Повторите загрузку, чтобы проверить список.')} onRetry={() => void loadDeletions()} embedded />
            )}
            {deletions.status === 'ready' && deletions.rows.length === 0 && (
              <EmptyState icon="box" title={tr('Запросов на удаление данных нет')} />
            )}
            {deletions.status === 'ready' && deletions.rows.length > 0 && <p className="muted" style={{ marginBottom: 10 }}>
              {tr('«Удалить» убирает связи родителя с детьми, его запросы, отметки о согласии и имя в профиле. Данные игроков остаются у клуба. Учетную запись Telegram в Supabase (Authentication) при необходимости удалите вручную.')}
            </p>}
            {deletions.status === 'ready' && deletions.rows.map(d => (
              <article className="ks-card" key={d.id}>
                <h2 className="ks-admin-request-name">{d.users?.display_name ?? tr('без имени')}</h2>
                <p className="muted">Telegram ID {d.users?.telegram_id} · {d.created_at.slice(0, 10).split('-').reverse().join('.')}</p>
                {rowErrors[d.id] && <p role="alert">{rowErrors[d.id]}</p>}
                {closed[d.id] ? <p role="status">{tr('Запрос уже обработан. Делать ничего не нужно.')}</p> : <div className="ks-btns">
                  <button className="ks-btn" disabled={busy === d.id} onClick={() => void erase(d)}>{tr('Удалить данные')}</button>
                  <button className="ks-btn secondary" disabled={busy === d.id} onClick={e => openReject(d, e.currentTarget)}>{tr('Отклонить')}</button>
                </div>}
              </article>
            ))}
          </>
        )}
      </SectionTabs>
    </main>
  );
}
