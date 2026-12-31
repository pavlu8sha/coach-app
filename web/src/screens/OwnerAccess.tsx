import { useEffect, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { tr } from '../i18n';
import { currencySign } from '../lib/currency';
import { supabase } from '../lib/supabase';
import { genericKnown, userError } from '../lib/userError';
import { useConfirm } from '../ui/ConfirmSheet';
import { EmptyState, Pill, SearchInput, SwitchRow } from '../ui/components';
import { Failure, Loading } from './Message';

// «Доступ» (0421): владелец клуба выдает права администратора и кассу филиала. Условия: docs/CLUB_OWNER_SETUP_ACCEPTANCE.md.
// Кто владелец и чьи права можно менять, решает сервер.
export interface AccessPerson { user_id: string; name: string | null; username: string | null; is_admin: boolean; is_owner: boolean; is_me: boolean; locations: string[] }
interface Answer { people: AccessPerson[]; locations: string[] }

const errText = (e: unknown) => userError(e, m =>
  m.includes('own access') ? tr('Свои права изменить нельзя.')
  : m.includes('owner access') ? tr('Права другого владельца изменить нельзя.')
  : m.includes('child account') ? tr('Это аккаунт ребенка: права ему не выдаются.')
  : m.includes('unknown location') ? tr('Такой площадки в клубе больше нет. Обновите экран.')
  : genericKnown(m));

const call = async (fn: string, args: Record<string, unknown>) => {
  try {
    return await supabase.rpc(fn, args);
  } catch (error) {
    return { data: null, error };
  }
};
const label = (p: AccessPerson) => p.name || (p.username ? `@${p.username}` : tr('Без имени'));

function AccessForm({ person, locations, onSaved, onCancel }: { person: AccessPerson; locations: string[]; onSaved: () => void; onCancel: () => void }) {
  const { ask, dialog } = useConfirm();
  const [admin, setAdmin] = useState(person.is_admin);
  const [locs, setLocs] = useState<string[]>(person.locations);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = admin !== person.is_admin || [...locs].sort().join('\n') !== [...person.locations].sort().join('\n');
  useDirtyGuard(changed);
  const all = [...new Set([...locations, ...person.locations])];
  const save = async () => {
    if (!changed) return onCancel();
    const removed = (person.is_admin || person.locations.length > 0) && !admin && locs.length === 0;
    let cash = 0;
    if (removed) {
      // Д10 (0425): без прав человек не сможет передать наличные, которые уже принял
      setBusy(true);
      setError(null);
      const c = await call('club_access_cash', { p_user: person.user_id });
      setBusy(false);
      if (c.error && (c.error as { code?: unknown }).code !== 'PGRST202') return setError(errText(c.error));
      cash = c.error ? 0 : Number(c.data) || 0;
    }
    const lines: [string, string][] = [[tr('Кто'), label(person)]];
    if (cash > 0) lines.push([tr('Не сдано наличных'), `${cash} ${currencySign()}`]);
    const cashNote = cash > 0 ? ` ${tr('Без прав передать наличные в приложении не получится: лучше сначала принять их.')}` : '';
    if ((admin !== person.is_admin || cash > 0) && !(await ask(admin
      ? { title: tr('Сделать администратором?'), lines, note: tr('Администратор видит всех игроков, родителей и оплаты клуба и может их менять.'), confirmLabel: tr('Выдать права') }
      : { title: person.is_admin ? tr('Снять права администратора?') : tr('Снять кассу филиала?'), lines, note: (person.is_admin ? tr('Человек сразу потеряет доступ к разделам администратора.') : tr('Человек больше не сможет принимать оплаты.')) + cashNote, confirmLabel: tr('Снять права'), danger: true }))) return;
    setBusy(true);
    setError(null);
    const r = await call('club_access_set', { p_user: person.user_id, p_admin: admin, p_locations: locs });
    setBusy(false);
    if (r.error) return setError(errText(r.error));
    onSaved();
  };
  return (
    <div style={{ marginTop: 10 }}>
      <SwitchRow id={`acc-${person.user_id}`} label={tr('Администратор клуба')} checked={admin} disabled={busy} onChange={setAdmin} />
      {all.length > 0 && (
        <div role="group" aria-label={tr('Касса филиала')} style={{ margin: '10px 0' }}>
          <p className="ks-label">{tr('Касса филиала')}</p>
          <p className="muted">{tr('Человек принимает оплаты только по выбранным филиалам. Администратору выбирать филиалы не нужно.')}</p>
          <div className="ks-actions" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            {all.map(l => {
              const on = locs.includes(l);
              return <button type="button" key={l} className={on ? 'ks-btn sm' : 'ks-btn secondary sm'} aria-pressed={on} disabled={busy} onClick={() => setLocs(on ? locs.filter(x => x !== l) : [...locs, l])}>{l}</button>;
            })}
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ks-btns">
        <button type="button" className="ks-btn" disabled={busy} onClick={() => void save()}>{tr('Сохранить')}</button>
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={onCancel}>{tr('Отмена')}</button>
      </div>
      {dialog}
    </div>
  );
}

export default function OwnerAccess() {
  const [q, setQ] = useState('');
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [edit, setEdit] = useState<string | null>(null);
  const needle = q.trim().replace(/^@/, '');
  const query = needle.length >= 2 ? needle : null;

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      void call('club_access_list', { p_q: query }).then(r => {
        if (!live) return;
        const a = r.data as Answer | null;
        if (r.error || !Array.isArray(a?.people) || !Array.isArray(a?.locations)) return setError(errText(r.error ?? 'bad answer'));
        setData(a);
      });
    }, query ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [query, reload]);

  if (error) return <Failure title={tr('Не удалось загрузить доступ')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!data) return <Loading title={tr('Доступ')} card />;
  return (
    <main className="page">
      <h1>{tr('Доступ')}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>{tr('Кто управляет клубом и принимает оплаты. Чтобы выдать права, человек сначала сам входит в приложение, затем вы находите его здесь по имени.')}</p>
      <SearchInput label={tr('Найти человека')} placeholder={tr('Имя или ник в Telegram')} value={q} onChange={v => { setQ(v); setEdit(null); }} />
      <div style={{ height: 12 }} />
      {data.people.length === 0 && <EmptyState icon="users" title={tr('Никого не нашли')} text={tr('Проверьте имя или попросите человека войти в приложение.')} />}
      {data.people.map(p => (
        <article className="ks-card" key={p.user_id}>
          <div className="ks-line pin-end">
            <b style={{ overflowWrap: 'anywhere' }}>{label(p)}</b>
            {p.is_owner ? <Pill tone="primary">{tr('Владелец')}</Pill> : p.is_admin ? <Pill tone="primary">{tr('Администратор')}</Pill> : p.locations.length > 0 ? <Pill>{tr('Касса')}</Pill> : null}
          </div>
          {(p.username || p.locations.length > 0) && <div className="ks-muted">{[p.username && p.name ? `@${p.username}` : null, p.locations.join(', ') || null].filter(Boolean).join(' · ')}</div>}
          {!p.is_owner && !p.is_me && (edit === p.user_id
            ? <AccessForm person={p} locations={data.locations} onSaved={() => { setEdit(null); setReload(n => n + 1); }} onCancel={() => setEdit(null)} />
            : <button type="button" className="ks-btn secondary sm" style={{ marginTop: 10 }} disabled={edit !== null} aria-label={tr('Изменить доступ: {x}', { x: label(p) })} onClick={() => setEdit(p.user_id)}>{tr('Изменить доступ')}</button>)}
        </article>
      ))}
    </main>
  );
}
