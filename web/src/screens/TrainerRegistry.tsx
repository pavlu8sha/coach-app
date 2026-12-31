import { useGroupOrder } from '../lib/groupOrder';
import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { supabase } from '../lib/supabase';
import { genericKnown, userError } from '../lib/userError';
import { dirtyGuard, useDirtyGuard } from '../nav';
import { ListRow, SearchInput, Segmented } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { Failure, Loading } from './Message';

type Account = { name: string | null; telegram: string };
type Assignment = { group_id: string; valid_from: string; valid_to: string | null };
export type Trainer = {
  id: string; display_name: string; status: 'active' | 'inactive'; revision: number;
  user_id: string | null; account: Account | null; assignments: Assignment[];
};
export type Registry = { groups: { id: string; name: string }[]; trainers: Trainer[] };
// Имена учета (0386): под каким именем человек записан в расписании, журнале, матчах и зарплатах.
type LogName = { id: string; log_name: string | null; slots: number };
type Unbound = { name: string; trainings: number; matches: number; slots: number; last_on: string | null };
export type Names = { cards: LogName[]; unbound: Unbound[] };
export const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
export const usage = (u: Unbound) => [tr('Тренировок: {n}', { n: u.trainings }), tr('Матчей: {n}', { n: u.matches }), tr('В расписании: {n}', { n: u.slots }),
  ...(u.last_on ? [tr('последняя дата {d}', { d: fmtDate(u.last_on) })] : [])].join(' · ');
const current = (t: Trainer) => t.assignments.filter(a => !a.valid_to).map(a => a.group_id);
const accountName = (a: Account) => [a.name, 'Telegram ID ' + a.telegram].filter(Boolean).join(' · ');
export const trainerError = (e: unknown) => userError(e, m => {
  if (m.includes('trainer period overlap')) return tr('Группа уже снята сегодня. Повторное назначение возможно завтра.');
  if (m.includes('trainer name taken')) return tr('Это имя в учете уже у другой карточки. Укажите другое, например с первой буквой фамилии.');
  if (m.includes('trainer name in use')) return tr('Под этим именем уже есть записи. Сначала отвяжите его.');
  if (m.includes('bad trainer name')) return tr('Имя в учете: до 80 знаков, без запятой, точки с запятой и черты.');
  if (m.includes('trainer changed')) return tr('Карточка изменилась. Обновите реестр и проверьте данные.');
  if (m.includes('trainer account taken')) return tr('Аккаунт уже связан с другим тренером.');
  if (m.includes('invalid trainer account')) return tr('Аккаунт недоступен.');
  if (m.includes('invalid trainer data')) return tr('Проверьте имя и группы тренера.');
  if (m.includes('club not determined')) return tr('Не удалось определить клуб.');
  return genericKnown(m);
});

export default function TrainerRegistry() {
  const { sortGroups } = useGroupOrder();
  const [data, setData] = useState<Registry | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Trainer['status']>('active');
  const [names, setNames] = useState<Names | null>(null); // null: 0386 не применена
  const [edit, setEdit] = useState<Trainer | null>(null);
  const [bind, setBind] = useState<string | null>(null); // имя учета, из которого создают карточку
  const [notice, setNotice] = useState('');
  const refresh = (message = '') => {
    setEdit(null);
    setNotice(message);
    if (message) setQuery('');
    setData(null);
    setError('');
    setVersion(v => v + 1);
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [r, n] = await Promise.all([supabase.rpc('trainer_list', { p_include_inactive: true }), supabase.rpc('trainer_names')]);
        if (r.error) throw r.error;
        const missing = n.error && (n.error.code === 'PGRST202' || n.error.message.includes('Could not find the function'));
        if (n.error && !missing) throw n.error;
        if (!missing && (!Array.isArray(n.data?.cards) || !Array.isArray(n.data?.unbound))) throw new Error('registry unavailable');
        const result = r.data as Registry;
        if (!Array.isArray(result?.trainers) || !Array.isArray(result?.groups)) throw new Error('registry unavailable');
        if (live) {
          setNames(missing ? null : n.data as Names);
          setData(result);
        }
      } catch (e) { if (live) setError(trainerError(e)); }
    })();
    return () => { live = false; };
  }, [version]);

  if (error) return <Failure embedded title={tr('Не удалось загрузить тренеров')} text={error} onRetry={() => refresh()} />;
  if (!data) return <Loading rows={3} />;
  const groups = sortGroups(data.groups);
  if (edit) return <TrainerForm trainer={edit} groups={groups} names={names} taken={new Set(data.trainers.flatMap(x => x.user_id ?? []))} bind={bind} close={() => setEdit(null)} refresh={refresh} />;
  const create = (from: string | null) => {
    setBind(from);
    setEdit({ id: crypto.randomUUID(), display_name: from ?? '', revision: 0, status: 'active', assignments: [], user_id: null, account: null });
  };
  // строка о связи карточки с учетом: молчим, когда имя совпадает и все в порядке
  const nameNote = (t: Trainer): string[] => {
    const c = names?.cards.find(x => x.id === t.id);
    if (!c) return [];
    if (!c.log_name) return t.status === 'active' ? [tr('Нет имени в учете: в списках выбора не появится')] : [];
    return [...(c.log_name !== t.display_name ? [tr('В учете: {x}', { x: c.log_name })] : []),
      ...(t.status === 'inactive' && c.slots > 0 ? [tr('Имя осталось в расписании: {n}', { n: c.slots })] : [])];
  };

  const rows = data.trainers.filter(t => t.status === status && t.display_name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <p className="muted">{tr('Создайте карточку без аккаунта. Назначение групп в реестре не меняет права доступа.')}</p>
      {notice && <p role="status" className="ks-ok">{notice}</p>}
      <button className="ks-btn" style={{ marginBottom: 12 }} onClick={() => create(null)}>{tr('Добавить тренера')}</button>
      {names && names.unbound.length > 0 && <details className="ks-card">
        <summary>{tr('Имена без карточки')} · {names.unbound.length}</summary>
        <p className="muted">{tr('Эти имена есть в учете, но не связаны с карточкой. Нажмите на имя, чтобы создать карточку. Если карточка уже есть, откройте ее и выберите имя там.')}</p>
        {names.unbound.map(u => <ListRow key={u.name} title={u.name} sub={[usage(u)]} onClick={() => create(u.name)} />)}
      </details>}
      <SearchInput label={tr('Найти тренера')} placeholder={tr('Имя тренера')} value={query} onChange={setQuery} />
      <Segmented mode="filter" label={tr('Статус')} value={status} onChange={setStatus}
        items={[{ value: 'active', label: tr('Активные') }, { value: 'inactive', label: tr('Архив') }]} />
      {rows.length === 0 && <p className="muted">{tr('Нет подходящих карточек.')}</p>}
      {rows.map(t => (
        <ListRow key={t.id} title={t.display_name} avatar={t.display_name} onClick={() => { setBind(null); setEdit(t); }}
          sub={[groups.filter(g => current(t).includes(g.id)).map(g => g.name).join(', ') || tr('Без групп'),
            (t.user_id ? tr('Аккаунт связан') : tr('Без аккаунта')) + ' · #' + t.id.slice(0, 8), ...nameNote(t)]} />
      ))}
    </>
  );
}

function TrainerForm({ trainer: t, groups, names, taken, bind, close, refresh }: {
  trainer: Trainer; taken: Set<string>; groups: Registry['groups']; names: Names | null; bind: string | null; close: () => void; refresh: (msg?: string) => void;
}) {
  const [name, setName] = useState(t.display_name);
  const [selected, setSelected] = useState(() => current(t));
  const [telegram, setTelegram] = useState('');
  const [logName, setLogName] = useState('');
  const known = names?.cards.find(c => c.id === t.id);
  // тренеры и администраторы клуба без карточки; список только помогает выбрать, аккаунт проверяет trainer_account
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => {
    if (!t.revision || t.user_id) return;
    let live = true;
    void (async () => {
      try {
        const [u, g] = await Promise.all([
          supabase.from('users').select('id, telegram_id, display_name, chosen_role, is_admin').order('display_name').limit(1000),
          supabase.from('coach_groups').select('user_id'),
        ]);
        if (!live || u.error || g.error) return;
        const coaches = new Set(((g.data ?? []) as { user_id: string }[]).map(x => x.user_id));
        setAccounts(((u.data ?? []) as { id: string; telegram_id: number | null; display_name: string | null; chosen_role: string | null; is_admin: boolean }[])
          .filter(x => x.telegram_id && !taken.has(x.id) && (x.is_admin || x.chosen_role === 'coach' || coaches.has(x.id)))
          .map(x => ({ name: x.display_name, telegram: String(x.telegram_id) })));
      } catch { /* список не загрузился: остается ввод Telegram ID */ }
    })();
    return () => { live = false; };
  }, [t.id, t.revision, t.user_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { ask, dialog } = useConfirm();
  const active = t.status === 'active';
  const initial = current(t);
  const dirty = bind !== null || name !== t.display_name || initial.length !== selected.length || initial.some(id => !selected.includes(id));
  useDirtyGuard(dirty);
  const base = { p_trainer_id: t.id, p_revision: t.revision };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(trainerError(e)); }
    finally { setBusy(false); }
  };
  const write = async (rpc: string, args: Record<string, unknown>, message: string) => {
    const r = await supabase.rpc(rpc, { ...base, ...args });
    if (r.error) throw r.error;
    refresh(message);
  };
  const changeStatus = async () => {
    const label = active ? tr('В архив') : tr('Восстановить');
    if (await ask({ title: label, lines: [[tr('Тренер'), t.display_name]], danger: active, confirmLabel: label,
      note: active ? tr('Все постоянные назначения завершатся сегодня. Доступ аккаунта останется прежним.') : tr('Назначьте группы заново после восстановления.'),
    })) await write('trainer_set_status', { p_status: active ? 'inactive' : 'active' },
      active ? tr('Тренер перенесен в архив.') : tr('Тренер восстановлен.'));
  };
  const link = async () => {
    let account = t.account;
    let id: string | null = null;
    if (!t.user_id) {
      const r = await supabase.rpc('trainer_account', { p_telegram: telegram.trim() });
      if (r.error) throw r.error;
      if (!r.data) return setError(tr('Аккаунт недоступен.'));
      account = r.data as Account;
      id = r.data.id;
    }
    const label = t.user_id ? tr('Отвязать аккаунт') : tr('Привязать');
    if (await ask({ title: label, confirmLabel: label, lines: [[tr('Тренер'), t.display_name],
      [tr('Аккаунт'), account && accountName(account)]], note: tr('Права доступа не изменятся.'),
    })) await write('trainer_link_user', { p_user_id: id }, tr('Связь с аккаунтом обновлена.'));
  };
  const save = async () => {
    const removed = groups.filter(g => initial.includes(g.id) && !selected.includes(g.id));
    if (removed.length && !(await ask({ title: tr('Завершить назначения?'), lines: [[tr('Группы'), removed.map(g => g.name).join(', ')]],
      note: tr('Сегодня последний день назначения. Вернуть группу можно будет завтра.'), confirmLabel: tr('Сохранить'),
    }))) return;
    let from = bind;
    const used = t.revision === 0 && !bind ? names?.unbound.find(u => norm(u.name) === norm(name)) : undefined;
    if (used) {
      if (!(await ask({ title: tr('Это тот же человек?'), lines: [[tr('Имя в учете'), used.name], [tr('Записи'), usage(used)]],
        note: tr('Карточка будет связана с этими записями, сами записи не изменятся. Если это другой человек, отмените и укажите имя, которое его отличит.'),
        confirmLabel: tr('Да, связать'),
      }))) return;
      from = used.name;
    }
    const args = { p_display_name: name.trim(), p_groups: selected };
    if (!from) return write('trainer_save', args, tr('Карточка сохранена.'));
    const saved = await supabase.rpc('trainer_save', { ...base, ...args });
    if (saved.error) throw saved.error;
    const linked = await supabase.rpc('trainer_set_log_name', { p_trainer_id: t.id, p_revision: 1, p_name: from });
    refresh(linked.error ? tr('Карточка сохранена, но имя «{x}» не связано. Откройте карточку и повторите.', { x: from }) : tr('Карточка сохранена и связана с именем «{x}».', { x: from }));
  };

  const saveLogName = async () => {
    if (known?.log_name) {
      if (await ask({ title: tr('Отвязать имя в учете?'), lines: [[tr('Тренер'), t.display_name], [tr('Имя в учете'), known.log_name]], danger: true,
        note: tr('Записи останутся под этим именем. Карточка пропадет из списков выбора, пока не получит новое имя.'), confirmLabel: tr('Отвязать'),
      })) await write('trainer_set_log_name', { p_name: null }, tr('Имя в учете отвязано.'));
      return;
    }
    const picked = logName.trim();
    const used = names?.unbound.find(u => norm(u.name) === norm(picked));
    if (await ask({ title: tr('Связать с именем в учете?'), confirmLabel: tr('Связать'), lines: [[tr('Тренер'), t.display_name], [tr('Имя в учете'), used?.name ?? picked],
      ...(used ? [[tr('Записи'), usage(used)] as [string, string]] : [])], note: tr('Старые записи не изменятся.'),
    })) await write('trainer_set_log_name', { p_name: used?.name ?? picked }, tr('Имя в учете сохранено.'));
  };

  return (
    <>
      {dialog}
      <h2 style={{ overflowWrap: 'anywhere' }}>{t.revision ? t.display_name : tr('Добавить тренера')}</h2>
      {t.revision > 0 && <p className="muted">#{t.id.slice(0, 8)}</p>}
      {active && <section className="ks-card">
        <label className="field">{tr('Имя тренера')}
          <input maxLength={100} disabled={busy} value={name} onChange={e => setName(e.target.value)} />
        </label>
        <h3>{tr('Постоянные группы')}</h3>
        {groups.map(g => {
          const ended = t.assignments.some(a => a.group_id === g.id && a.valid_to === tbilisiToday());
          return <label className="ks-check" key={g.id}>
            <input type="checkbox" disabled={busy || ended} checked={selected.includes(g.id)}
              onChange={e => setSelected(e.target.checked ? [...selected, g.id] : selected.filter(id => id !== g.id))} />
            <span>{g.name}{ended && ' · ' + tr('Снята сегодня')}</span>
          </label>;
        })}
        <button className="ks-btn" disabled={busy || !dirty || !name.trim()} onClick={() => void run(save)}>{tr('Сохранить')}</button>
      </section>}
      {t.assignments.length > 0 && <details className="ks-card">
        <summary>{tr('История назначений')}</summary>
        {t.assignments.map(a => <p key={a.group_id + a.valid_from}>
          {groups.find(g => g.id === a.group_id)?.name} · {fmtDate(a.valid_from)} — {a.valid_to ? fmtDate(a.valid_to) : tr('по настоящее время')}
        </p>)}
      </details>}
      {t.revision > 0 && known && <section className="ks-card">
        <h3>{tr('Имя в учете')}</h3>
        <p className="muted">{tr('Так тренер записан в расписании, журнале, матчах и зарплатах.')}</p>
        {known.log_name ? <p>{known.log_name}</p> : <>
          {names!.unbound.length > 0 && <label className="field">{tr('Имя из учета')}
            <select disabled={busy || dirty} value={names!.unbound.some(u => u.name === logName) ? logName : ''} onChange={e => setLogName(e.target.value)}>
              <option value="">{tr('Выберите имя')}</option>
              {names!.unbound.map(u => <option key={u.name} value={u.name}>{u.name}</option>)}
            </select>
          </label>}
          <label className="field">{tr('Или новое имя в учете')}
            <input maxLength={80} disabled={busy || dirty} value={names!.unbound.some(u => u.name === logName) ? '' : logName} onChange={e => setLogName(e.target.value)} />
          </label>
        </>}
        <button className="ks-btn secondary" disabled={busy || dirty || (!known.log_name && !logName.trim())} onClick={() => void run(saveLogName)}>
          {known.log_name ? tr('Отвязать') : tr('Связать')}
        </button>
      </section>}
      {t.revision > 0 && <>
        {(active || t.user_id) && <section className="ks-card">
          <h3>{tr('Аккаунт')}</h3>
          {t.user_id ? <p>{t.account ? accountName(t.account) : tr('Аккаунт недоступен.')}</p> :
            <>
              {accounts.length > 0 && <label className="field">{tr('Аккаунт из клуба')}
                <select disabled={busy || dirty} value={accounts.some(a => a.telegram === telegram) ? telegram : ''} onChange={e => setTelegram(e.target.value)}>
                  <option value="">{tr('Выберите аккаунт')}</option>
                  {accounts.map(a => <option key={a.telegram} value={a.telegram}>{a.name ?? `Telegram ${a.telegram}`}</option>)}
                </select>
              </label>}
              <label className="field">{tr('Telegram ID пользователя')}
                <input inputMode="numeric" disabled={busy || dirty} value={telegram} onChange={e => setTelegram(e.target.value)} />
              </label>
            </>}
          <button className="ks-btn secondary" disabled={busy || dirty || (!t.user_id && !/^\d+$/.test(telegram.trim()))}
            onClick={() => void run(link)}>{t.user_id ? tr('Отвязать аккаунт') : tr('Привязать')}</button>
        </section>}
        <button className="ks-btn secondary" disabled={busy || dirty} onClick={() => void run(changeStatus)}>
          {active ? tr('В архив') : tr('Восстановить')}
        </button>
      </>}
      {error && <div role="alert" className="error">{error}
        <button className="ks-btn secondary" disabled={busy} onClick={() => dirtyGuard.leave(() => refresh())}>{tr('Обновить реестр')}</button>
      </div>}
      <button className="ks-btn secondary" style={{ marginTop: 12 }} disabled={busy} onClick={() => dirtyGuard.leave(close)}>{tr('К списку')}</button>
    </>
  );
}
