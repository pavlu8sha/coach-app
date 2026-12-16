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
type Trainer = {
  id: string; display_name: string; status: 'active' | 'inactive'; revision: number;
  user_id: string | null; account: Account | null; assignments: Assignment[];
};
type Registry = { groups: { id: string; name: string }[]; trainers: Trainer[] };
const current = (t: Trainer) => t.assignments.filter(a => !a.valid_to).map(a => a.group_id);
const accountName = (a: Account) => [a.name, 'Telegram ID ' + a.telegram].filter(Boolean).join(' · ');
const errorText = (e: unknown) => userError(e, m => {
  if (m.includes('trainer period overlap')) return tr('Группа уже снята сегодня. Повторное назначение возможно завтра.');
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
  const [edit, setEdit] = useState<Trainer | null>(null);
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
        const r = await supabase.rpc('trainer_list', { p_include_inactive: true });
        if (r.error) throw r.error;
        const result = r.data as Registry;
        if (!Array.isArray(result?.trainers) || !Array.isArray(result?.groups)) throw new Error('registry unavailable');
        if (live) setData(result);
      } catch (e) { if (live) setError(errorText(e)); }
    })();
    return () => { live = false; };
  }, [version]);

  if (error) return <Failure embedded title={tr('Не удалось загрузить тренеров')} text={error} onRetry={() => refresh()} />;
  if (!data) return <Loading rows={3} />;
  const groups = sortGroups(data.groups);
  if (edit) return <TrainerForm trainer={edit} groups={groups} close={() => setEdit(null)} refresh={refresh} />;

  const rows = data.trainers.filter(t => t.status === status && t.display_name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <p className="muted">{tr('Создайте карточку без аккаунта. Назначение групп в реестре не меняет права доступа.')}</p>
      {notice && <p role="status" className="ks-ok">{notice}</p>}
      <button className="ks-btn" style={{ marginBottom: 12 }} onClick={() => setEdit({
        id: crypto.randomUUID(), display_name: '', revision: 0, status: 'active', assignments: [], user_id: null, account: null,
      })}>{tr('Добавить тренера')}</button>
      <SearchInput label={tr('Найти тренера')} placeholder={tr('Имя тренера')} value={query} onChange={setQuery} />
      <Segmented label={tr('Статус')} value={status} onChange={setStatus}
        items={[{ value: 'active', label: tr('Активные') }, { value: 'inactive', label: tr('Архив') }]} />
      {rows.length === 0 && <p className="muted">{tr('Нет подходящих карточек.')}</p>}
      {rows.map(t => (
        <ListRow key={t.id} title={t.display_name} avatar={t.display_name} onClick={() => setEdit(t)}
          sub={[groups.filter(g => current(t).includes(g.id)).map(g => g.name).join(', ') || tr('Без групп'),
            (t.user_id ? tr('Аккаунт связан') : tr('Без аккаунта')) + ' · #' + t.id.slice(0, 8)]} />
      ))}
    </>
  );
}

function TrainerForm({ trainer: t, groups, close, refresh }: {
  trainer: Trainer; groups: Registry['groups']; close: () => void; refresh: (msg?: string) => void;
}) {
  const [name, setName] = useState(t.display_name);
  const [selected, setSelected] = useState(() => current(t));
  const [telegram, setTelegram] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { ask, dialog } = useConfirm();
  const active = t.status === 'active';
  const initial = current(t);
  const dirty = name !== t.display_name || initial.length !== selected.length || initial.some(id => !selected.includes(id));
  useDirtyGuard(dirty);
  const base = { p_trainer_id: t.id, p_revision: t.revision };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(errorText(e)); }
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
    await write('trainer_save', { p_display_name: name.trim(), p_groups: selected }, tr('Карточка сохранена.'));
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
      {t.revision > 0 && <>
        {(active || t.user_id) && <section className="ks-card">
          <h3>{tr('Аккаунт')}</h3>
          {t.user_id ? <p>{t.account ? accountName(t.account) : tr('Аккаунт недоступен.')}</p> :
            <label className="field">{tr('Telegram ID пользователя')}
              <input inputMode="numeric" disabled={busy || dirty} value={telegram} onChange={e => setTelegram(e.target.value)} />
            </label>}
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
