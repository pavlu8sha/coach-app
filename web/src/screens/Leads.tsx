import { useEffect, useState } from 'react';
import { useNavState } from '../nav';
import { coachError } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill, Segmented } from '../ui/components';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

type Status = 'new' | 'contacted' | 'trial' | 'joined' | 'declined';
interface Lead { id: string; full_name: string; phone: string | null; parent_name: string | null; username: string | null; birth_year: number | null; status: Status; note: string | null; created_at: string; source: string | null }

const LABEL: Record<Status, string> = { new: tr('Новая'), contacted: tr('Связались'), trial: tr('Пробное'), joined: tr('В клубе'), declined: tr('Отказ') };
const ACTIONS = [
  { status: 'contacted', label: tr('Отметить контакт') },
  { status: 'trial', label: tr('Отметить «Пробное»') },
  { status: 'joined', label: tr('Отметить «В клубе»') },
  { status: 'declined', label: tr('Отклонить заявку') },
] as const;
const PRIMARY: Partial<Record<Status, Status>> = { new: 'contacted', contacted: 'trial', trial: 'joined' };
const disclosure = { minHeight: 44, display: 'flex', alignItems: 'center', gap: 6 } as const;
const contacts = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, marginTop: 4 } as const;
const contactStyle = { width: '100%', minWidth: 0, minHeight: 44 } as const;
const fmt = (iso: string) => new Date(iso).toLocaleDateString('ru', { day: '2-digit', month: '2-digit' });

// Заявки новых родителей из бота «Хочу в KickStart» (миграция 0039). Видит только администратор.
export default function Leads() {
  const [filter, setFilter] = useNavState<'open' | 'all'>('ld.filter', 'open', { persist: { kind: 'enum', values: ['open', 'all'] } });
  const [rows, setRows] = useState<Lead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    void supabase.from('trials').select('id, full_name, phone, parent_name, username, birth_year, status, note, created_at, source').order('created_at', { ascending: false }).limit(300).then(r => {
      if (r.error) return setError(r.error.message.includes('birth_year') ? tr('Заявки еще не установлены в базе (миграция 0039).') : coachError(r.error.message));
      setRows((r.data ?? []) as Lead[]);
    });
  }, [reload]);

  const setStatus = async (l: Lead, st: Status) => {
    setBusy(l.id);
    setMsg(null);
    const r = await supabase.rpc('lead_set_status', { i: l.id, st, nt: notes[l.id] ?? l.note ?? '' });
    setBusy(null);
    if (r.error) return setMsg(coachError(r.error.message));
    setRows(null);
    setReload(n => n + 1);
  };

  if (error) return <Failure title={tr('Не удалось загрузить заявки')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const shown = (rows ?? []).filter(l => filter === 'all' || l.status === 'new' || l.status === 'contacted' || l.status === 'trial');
  return (
    <main className="page">
      <h1>{tr('Заявки')}</h1>
      <Segmented label={tr('Фильтр')} value={filter} onChange={setFilter} items={[{ value: 'open', label: tr('В работе') }, { value: 'all', label: tr('Все') }]} />
      {msg && <p role="alert" className="error">{msg}</p>}
      {!rows ? <Loading /> : shown.length === 0 ? (
        <EmptyState icon="users" title={tr('Заявок нет')} text={tr('Здесь появятся родители, которые нажали «Хочу в KickStart» в боте.')} />
      ) : shown.map(l => {
        const primary = ACTIONS.find(a => a.status === PRIMARY[l.status]);
        const remaining = ACTIONS.filter(a => a.status !== l.status && a.status !== primary?.status);
        const note = notes[l.id] ?? l.note ?? '';
        const changed = note !== (l.note ?? '');
        const tel = l.phone?.replace(/[^+\d]/g, '');
        const username = l.username?.trim() ? l.username : null;
        const contactLinks = username || tel ? (
          <div style={contacts}>
            {username && <a className="ks-btn secondary" style={contactStyle} href={`https://t.me/${encodeURIComponent(username)}`} target="_blank" rel="noreferrer">Telegram</a>}
            {tel && <a className="ks-btn secondary" style={contactStyle} href={`tel:${tel}`}>{tr('Позвонить')}</a>}
          </div>
        ) : null;
        const noteEditor = (
          <>
            <input className="ks-input" aria-label={tr('Заметка')} placeholder={tr('Заметка')} maxLength={300} value={note}
              onChange={e => { const value = e.target.value; setNotes(previous => ({ ...previous, [l.id]: value })); }} />
            {changed && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy === l.id} onClick={() => void setStatus(l, l.status)}>{tr('Сохранить заметку')}</button>}
          </>
        );
        const noteTitle = changed ? tr('Заметка · черновик') : tr('Заметка');
        const otherActions = <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
          {remaining.map(a => <button key={a.status} type="button" className="ks-btn secondary" disabled={busy === l.id} onClick={() => void setStatus(l, a.status)}>{a.label}</button>)}
        </div>;
        return (
          <article className="ks-card" key={l.id}>
            <div className="ks-line pin-end" style={{ alignItems: 'flex-start' }}>
              <b style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{l.full_name}{l.birth_year ? tr(', {birth_year} г.р.', { birth_year: l.birth_year }) : ''}</b>
              <Pill tone={l.status === 'new' ? 'danger' : l.status === 'joined' ? 'success' : 'neutral'} dot>{LABEL[l.status] ?? l.status}</Pill>
            </div>
            <div className="ks-muted" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{l.parent_name ?? tr('родитель')} · {fmt(l.created_at)}</div>
            {primary ? <>
              {contactLinks}
              <details>
                <summary className="ks-disclosure" style={disclosure}>{noteTitle}{!changed && note && <span aria-hidden="true">•</span>}</summary>
                {noteEditor}
              </details>
              <button type="button" className="ks-btn" style={{ marginTop: 6 }} disabled={busy === l.id} onClick={() => void setStatus(l, primary.status)}>{primary.label}</button>
              <details>
                <summary className="ks-disclosure" style={disclosure}>{tr('Другие действия')}</summary>
                {otherActions}
              </details>
            </> : (
              <details>
                <summary className="ks-disclosure" style={disclosure}>{tr('Подробнее')}{changed && <span className="ks-muted">· {noteTitle}</span>}</summary>
                {contactLinks}
                <details>
                  <summary className="ks-disclosure" style={disclosure}>{noteTitle}{!changed && note && <span aria-hidden="true">•</span>}</summary>
                  {noteEditor}
                </details>
                {otherActions}
              </details>
            )}
          </article>
        );
      })}
    </main>
  );
}
