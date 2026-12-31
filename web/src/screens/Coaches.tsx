import { SectionTabs } from '../ui/SectionTabs';
import CoachWorkspace from './CoachWorkspace';
import { useGroupOrder } from '../lib/groupOrder';
import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '../lib/coach';
import CoachCardLink from './CoachCardLink';
import TrainerRegistry from './TrainerRegistry';
import { dirtyGuard, useNav, useNavState } from '../nav';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, SearchInput } from '../ui/components';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

interface User { id: string; telegram_id: number; display_name: string | null; chosen_role: string | null }
interface Group { id: string; name: string }

const label = (u: User) => u.display_name ?? `Telegram ${u.telegram_id}`;

export default function Coaches() {
  const [tab, setTab] = useNavState<'access' | 'registry' | 'audit'>('co.tab', 'access', { entry: 0 });
  const nav = useNav();
  if (nav.top.screen === 'coach') return <CoachAccess />;
  return (
    <main className="page">
      <h1>{tr('Тренеры')}</h1>
      <SectionTabs label={tr('Тренеры')} value={tab} onChange={v => dirtyGuard.leave(() => setTab(v))}
        items={[{ value: 'access', label: tr('Доступ') }, { value: 'registry', label: tr('Реестр') }, { value: 'audit', label: tr('Сверка') }]}>
      {tab === 'registry' ? <TrainerRegistry /> : tab === 'audit' ? <CoachWorkspace audit /> : <CoachAccess />}
      </SectionTabs>
    </main>
  );
}

// Для администратора: назначение групп тренерам. Тренером становится любой вошедший пользователь, которому назначена группа.
// Права проверяет база (политика coach_groups_admin_write).
function CoachAccess() {
  const { sortGroups } = useGroupOrder();
  const [users, setUsers] = useState<User[] | null>(null);
  const [rawGroups, setGroups] = useState<Group[]>([]);
  const groups = useMemo(() => sortGroups(rawGroups), [rawGroups, sortGroups]);
  const [links, setLinks] = useState<Set<string>>(new Set()); // "userId|groupId"
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const nav = useNav();
  const [q, setQ] = useNavState('co.q', '', { entry: 0 }); // поиск на диск не пишем: в нем имена
  // открытый тренер — запись стека: «Назад» и системная кнопка возвращают к списку с тем же поиском и прокруткой
  const openId = nav.top.screen === 'coach' ? nav.top.params.id : null;
  const open = openId && users ? users.find(u => u.id === openId) ?? null : null;
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const u = await supabase.from('users').select('id, telegram_id, display_name, chosen_role').eq('is_admin', false).order('display_name').limit(1000);
      if (u.error) return setError(errMsg(u.error));
      const g = await supabase.from('groups').select('id, name').order('name');
      if (g.error) return setError(errMsg(g.error));
      const c = await supabase.from('coach_groups').select('user_id, group_id');
      if (c.error) return setError(errMsg(c.error));
      setUsers((u.data ?? []) as User[]);
      setGroups((g.data ?? []) as Group[]);
      setLinks(new Set(((c.data ?? []) as { user_id: string; group_id: string }[]).map(r => `${r.user_id}|${r.group_id}`)));
    })();
  }, [reload]);

  const coachIds = useMemo(() => new Set([...links].map(k => k.split('|')[0])), [links]);

  const toggle = async (u: User, g: Group) => {
    const key = `${u.id}|${g.id}`;
    setBusy(key);
    setMsg(null);
    const r = links.has(key)
      ? await supabase.from('coach_groups').delete().eq('user_id', u.id).eq('group_id', g.id)
      : await supabase.from('coach_groups').insert({ user_id: u.id, group_id: g.id });
    setBusy(null);
    if (r.error) return setMsg(errMsg(r.error));
    setLinks(s => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  };

  if (error) return <Failure embedded={!openId} title={tr('Не удалось загрузить тренеров')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={openId ? <BackNav onBack={() => nav.back()} managed /> : undefined} />;
  if (!users) return <Loading title={tr('Тренеры')} />;

  if (open) {
    return (
      <main className="page">
        <BackNav onBack={() => nav.back()} managed />
        <h1 style={{ overflowWrap: 'anywhere' }}>{label(open)}</h1>
        <p className="muted" style={{ marginBottom: 12 }}>{tr('Здесь меняются права аккаунта. Доступ к отметкам может распространяться на весь клуб. Группы в реестре назначаются отдельно.')}</p>
        <CoachCardLink key={open.id} userId={open.id} name={open.display_name ?? ''} groups={groups.filter(g => links.has(`${open.id}|${g.id}`)).map(g => g.id)} />
        {groups.map(g => {
          const key = `${open.id}|${g.id}`;
          return (
            <div className="ks-card" key={g.id}>
              <label className="ks-check">
                <input type="checkbox" checked={links.has(key)} disabled={busy === key} onChange={() => void toggle(open, g)} />
                <span>{g.name}</span>
              </label>
            </div>
          );
        })}
        {msg && <p className="error">{msg}</p>}
      </main>
    );
  }

  const needle = q.trim().toLowerCase();
  const found = users.filter(u => !needle || label(u).toLowerCase().includes(needle) || String(u.telegram_id).includes(needle));
  const coaches = found.filter(u => coachIds.has(u.id));
  const applicants = found.filter(u => !coachIds.has(u.id) && u.chosen_role === 'coach');
  const others = needle ? found.filter(u => !coachIds.has(u.id) && u.chosen_role !== 'coach') : [];
  const row = (u: User) => (
    <ListRow key={u.id} avatar={label(u)} title={label(u)} sub={[`Telegram ID ${u.telegram_id}`]} end={coachIds.has(u.id) ? <Pill tone="primary">{tr('Тренер')}</Pill> : undefined} onClick={() => nav.push('coach', { id: u.id })} />
  );

  return (
    <div style={{ marginTop: 12 }}>
      <SearchInput label={tr('Найти пользователя')} placeholder={tr('Имя или Telegram ID')} value={q} onChange={setQ} />
      <div style={{ height: 12 }} />
      {coaches.length > 0 && <h3>{tr('Тренеры')}</h3>}
      {coaches.map(row)}
      {applicants.length > 0 && (
        <>
          <h3>{tr('Хотят стать тренерами')}</h3>
          <p className="muted" style={{ marginBottom: 8 }}>{tr('Выбрали роль тренера при входе. Откройте человека и назначьте группы.')}</p>
          {applicants.map(row)}
        </>
      )}
      {needle && (
        <>
          <h3>{tr('Другие пользователи')}</h3>
          {others.length === 0 ? <p className="muted">{tr('Никого не найдено. Человек должен хотя бы раз открыть приложение из Telegram.')}</p> : others.map(row)}
        </>
      )}
      {!needle && coaches.length === 0 && applicants.length === 0 && <EmptyState icon="users" title={tr('Нет аккаунтов с тренерским доступом')} text={tr('Найдите человека по имени или Telegram ID: он должен хотя бы раз открыть приложение из Telegram.')} />}
    </div>
  );
}
