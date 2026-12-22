import { TrialJourney, type Trial } from './TrialJourney';
import { useEffect, useState } from 'react';
import { useNavState } from '../nav';
import { genericKnown, userError } from '../lib/userError';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill, Segmented } from '../ui/components';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

type Status = 'new' | 'contacted' | 'trial' | 'joined' | 'declined';
interface Lead extends Trial { phone: string | null; parent_name: string | null; username: string | null; status: Status; note: string | null; created_at: string; source: string | null; groups?: { name: string } }

const LABEL: Record<Status, string> = { new: tr('Новая'), contacted: tr('Связались'), trial: tr('Пробное'), joined: tr('В клубе'), declined: tr('Отказ') };
const NEXT_STEP: Partial<Record<Status, string>> = {
  new: tr('Свяжитесь с родителем по указанному контакту.'),
  contacted: tr('Согласуйте следующий шаг с семьей.'),
  trial: tr('Уточните, состоялась ли пробная и что решили дальше.'),
};
const fmt = (iso: string) => new Date(iso).toLocaleDateString('ru', { day: '2-digit', month: '2-digit' });

function LeadContacts({ username, phone }: Pick<Lead, 'username' | 'phone'>) {
  const [notice, setNotice] = useState('');
  const handle = username?.trim();
  const number = phone?.trim();
  const tel = number?.replace(/[^+\d]/g, '');
  const values = [handle && '@' + handle, number].filter(Boolean).join('\n');
  if (!values) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(values);
      setNotice(tr('Скопировано.'));
    } catch {
      setNotice(tr('Не удалось скопировать: выделите текст вручную.'));
    }
  };
  return <div className="lead-contacts">
    <div className="lead-contacts-values">
      {handle && <span>@{handle}</span>}
      {number && <span>{number}</span>}
      <button type="button" className="link-btn" aria-label={tr('Скопировать контакты')} onClick={() => void copy()}>{tr('Скопировать')}</button>
    </div>
    {notice && <small role="status">{notice}</small>}
    {(handle || tel) && <div className="lead-contacts-actions">
      {handle && <a className="ks-btn secondary" href={`https://t.me/${encodeURIComponent(handle)}`} target="_blank" rel="noreferrer">Telegram</a>}
      {tel && <a className="ks-btn secondary" href={`tel:${tel}`}>{tr('Позвонить')}</a>}
    </div>}
  </div>;
}

// Заявки новых родителей из бота (кнопка «Хочу в <клуб>») (миграция 0039). Видит только администратор.
export default function Leads() {
  const [filter, setFilter] = useNavState<'open' | 'all'>('ld.filter', 'open', { persist: { kind: 'enum', values: ['open', 'all'] } });
  const [rows, setRows] = useState<Lead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    async function load() {
      const r = await supabase.from('trials').select('id, full_name, phone, parent_name, username, birth_year, status, note, created_at, source, telegram_id, consent_at, stage, revision, club_id, trial_group, starts_at, instructions, applicant_name, applicant_birth, groups(name)').order('updated_at', { ascending: false }).limit(300);
      if (!active) return;
      if (r.error) return setError(r.error.message.includes('birth_year') ? tr('Заявки еще не установлены в базе (миграция 0039).') : userError(r.error, genericKnown));
      setRows((r.data ?? []) as unknown as Lead[]);
    }
    void load().catch(e => { if (active) setError(userError(e, genericKnown)); });
    return () => { active = false; };
  }, [reload]);

  const setStatus = async (l: Lead, st: Status) => {
    setBusy(l.id);
    setMsg(null);
    try {
      const r = await supabase.rpc('lead_set_status', { i: l.id, st, nt: notes[l.id] ?? l.note ?? '' });
      if (r.error) throw r.error;
      setRows(null);
      setReload(n => n + 1);
    } catch (e) {
      setMsg(userError(e, genericKnown));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <Failure title={tr('Не удалось загрузить заявки')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const shown = (rows ?? []).filter(l => filter === 'all' || l.status === 'new' || l.status === 'contacted' || l.status === 'trial');
  return (
    <main className="page">
      <h1>{tr('Заявки')}</h1>
      <button type="button" className="link-btn" disabled={!!busy || !rows} onClick={() => { setRows(null); setReload(n => n + 1); }}>{tr('Обновить')}</button>
      <Segmented mode="filter" label={tr('Фильтр')} value={filter} onChange={setFilter} items={[{ value: 'open', label: tr('В работе') }, { value: 'all', label: tr('Все') }]} />
      {msg && <p role="alert" className="error">{msg}</p>}
      {!rows ? <Loading /> : shown.length === 0 ? (
        <EmptyState icon="users" title={tr('Заявок нет')} text={tr('Здесь появятся родители, которые оставили заявку в боте клуба.')} />
      ) : shown.map(l => {
        const note = notes[l.id] ?? l.note ?? '';
        const changed = note !== (l.note ?? '');
        const initial = l.stage === 'initial';
        const journey = !(initial && ['joined', 'declined'].includes(l.status));
        return <article className="ks-card lead-card" key={l.id}>
          <div className="ks-line pin-end">
            <b>{l.full_name}{l.birth_year ? tr(', {birth_year} г.р.', { birth_year: l.birth_year }) : ''}</b>
            <Pill tone={l.status === 'new' ? 'danger' : l.status === 'joined' ? 'success' : 'neutral'} dot>{LABEL[l.status] ?? l.status}</Pill>
          </div>
          <div className="ks-muted lead-meta">{l.parent_name ?? tr('родитель')} · {fmt(l.created_at)}</div>
          <LeadContacts key={JSON.stringify([l.username, l.phone])} username={l.username} phone={l.phone} />
          {initial && NEXT_STEP[l.status] && (l.status !== 'new' || l.phone?.trim() || l.username?.trim()) &&
            <p className="ks-muted lead-meta">{NEXT_STEP[l.status]}</p>}
          {journey && <TrialJourney key={l.revision} row={{ ...l, group_name: l.groups?.name }} admin compact
            contactAction={l.status === 'new' && initial ? <button type="button" className="ks-btn" disabled={busy === l.id} onClick={() => void setStatus(l, 'contacted')}>{tr('Отметить контакт')}</button> : undefined}
            reload={() => { setRows(null); setReload(n => n + 1); }} />}
          <details>
            <summary className="ks-disclosure">{changed ? tr('Заметка · черновик') : tr('Заметка')}{!changed && note && <span aria-hidden="true"> •</span>}</summary>
            <input className="ks-input" aria-label={tr('Заметка')} placeholder={tr('Заметка')} maxLength={300} value={note}
              onChange={e => { const value = e.target.value; setNotes(previous => ({ ...previous, [l.id]: value })); }} />
            {changed && <button type="button" className="ks-btn secondary" disabled={busy === l.id} onClick={() => void setStatus(l, l.status)}>{tr('Сохранить заметку')}</button>}
          </details>
        </article>;
      })}
    </main>
  );
}
