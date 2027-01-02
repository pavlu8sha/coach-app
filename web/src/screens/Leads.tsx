import { leadStage, readLeadQueue, waitingOverDay } from '../lib/leadQueue';
import LeadHistory, { type HistoryScope } from './LeadHistory';
import { errorText, TrialJourney, type Trial } from './TrialJourney';
import { useEffect, useState } from 'react';
import { useNavState } from '../nav';
import { genericKnown, userError } from '../lib/userError';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill, SearchInput, Segmented } from '../ui/components';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

type Status = 'new' | 'contacted' | 'trial' | 'joined' | 'declined';
interface Lead extends Trial { phone: string | null; parent_name: string | null; username: string | null; status: Status; note: string | null; created_at: string; source: string | null; enrolled_player?: string | null; groups?: { name: string; location?: string | null } }

const LABEL: Record<Status, string> = { new: tr('Новая'), contacted: tr('Связались'), trial: tr('Пробное'), joined: tr('В клубе'), declined: tr('Отказ') };
const NEXT_STEP: Partial<Record<Status, string>> = {
  new: tr('Свяжитесь с родителем по указанному контакту.'),
  contacted: tr('Согласуйте следующий шаг с семьей.'),
  trial: tr('Уточните, состоялась ли пробная и что решили дальше.'),
};
const DISPLAY = 30;
const STAGES: Record<string, string> = {
  new: LABEL.new, contacted: LABEL.contacted, trial: LABEL.trial,
  offered: tr('Пробное предложено'), confirmed: tr('Пробное подтверждено'),
  reschedule: tr('Нужно новое время'), present: tr('После пробной ждут решения'),
  absent: tr('Пропустили пробную'), accepted: tr('Ждут ответа семьи'),
  ready: tr('Анкета на проверке'), joined: LABEL.joined, declined: LABEL.declined,
};
const sourceOf = (l: Lead) => l.source?.trim() || tr('Без данных');
const branchOf = (l: Lead) => l.groups?.location?.trim() || tr('Без данных');
const options = (rows: Lead[], key: (l: Lead) => string, selected: string) =>
  [...new Set([...rows.map(key), selected].filter(Boolean))].sort().map(v => <option key={v} value={v}>{v}</option>);
const STATUSES = Object.keys(LABEL) as Status[];
// 0319/0481 record enrolment and the player FK together. A legacy joined status alone
// proves neither the link to a player nor payment or the family's access.
const recordedEnrollment = (l: Lead) => l.status === 'joined' && l.stage === 'enrolled' &&
  typeof l.enrolled_player === 'string' && l.enrolled_player.length === 36 && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(l.enrolled_player);
const digits = (v: string | null) => (v ?? '').replace(/\D/g, '');
const matches = (l: Lead, q: string) => {
  const text = q.trim().toLowerCase().replace(/^@/, '');
  const number = digits(q);
  return !text || [l.full_name, l.parent_name, l.username].some(v => v?.toLowerCase().includes(text))
    || (number.length >= 3 && !/[^\d\s()+-]/.test(q) && digits(l.phone).includes(number));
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
export default function Leads({ historyScope }: { historyScope?: HistoryScope } = {}) {
  const [filter, setFilter] = useNavState<'open' | 'all'>('ld.filter', 'open', { persist: { kind: 'enum', values: ['open', 'all'] } });
  const [status, setStatusFilter] = useNavState<Status | 'any'>('ld.status', 'any', { persist: { kind: 'enum', values: ['any', ...STATUSES] } });
  // Transient on this section entry, initialized by Attention; never stored on disk.
  const [stage, setStage] = useNavState('ld.stage', '');
  const [source, setSource] = useState('');
  const [branch, setBranch] = useState('');
  const [visible, setVisible] = useState(DISPLAY);
  const [asOf, setAsOf] = useState(Date.now);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Lead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [cardError, setCardError] = useState<{ id: string; text: string } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    async function load() {
      const data = await readLeadQueue((start, end) => supabase.from('trials')
        .select('id, full_name, phone, parent_name, username, birth_year, status, note, created_at, source, telegram_id, consent_at, stage, revision, club_id, trial_group, starts_at, instructions, applicant_name, applicant_birth, enrolled_player, groups(name, location)', { count: 'exact' })
        .order('updated_at', { ascending: false }).order('id').range(start, end), () => active);
      if (!active || !data) return;
      setAsOf(Date.now());
      setRows(data as unknown as Lead[]);
    }
    void load().catch(e => {
      if (active) setError(e && /birth_year/.test(e.message)
        ? tr('Заявки еще не установлены в базе (миграция 0039).') : userError(e, genericKnown));
    });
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

  const reopen = async (l: Lead) => {
    setBusy(l.id);
    setMsg(null);
    try {
      const r = await supabase.rpc('trial_move', { i: l.id, rev: l.revision, action: 'reopen', details: {} });
      if (r.error) throw r.error;
      setRows(null);
      setReload(n => n + 1);
    } catch (e) {
      setCardError({ id: l.id, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  if (error) return <Failure title={tr('Не удалось загрузить заявки')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const scope = (rows ?? []).filter(l => matches(l, q) && (filter === 'all'
    ? status === 'any' || l.status === status : ['new', 'contacted', 'trial'].includes(l.status)));
  const pool = scope.filter(l => (!source || sourceOf(l) === source) && (!branch || branchOf(l) === branch));
  const counts = new Map<string, number>();
  for (const l of pool) {
    const key = leadStage(l);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const overdue = pool.filter(l => waitingOverDay(l, asOf));
  const shown = stage === 'overdue' ? overdue : stage ? pool.filter(l => leadStage(l) === stage) : pool;
  const narrowed = !!(q.trim() || source || branch || stage || (filter === 'all' && status !== 'any'));
  const reset = () => {
    setSource(''); setBranch(''); setStage(''); setQ(''); setStatusFilter('any'); setVisible(DISPLAY);
  };
  return (
    <main className="page">
      <h1>{tr('Заявки')}</h1>
      <button type="button" className="link-btn" disabled={!!busy || !rows} onClick={() => { setRows(null); setReload(n => n + 1); }}>{tr('Обновить')}</button>
      <Segmented mode="filter" label={tr('Фильтр')} value={filter} onChange={v => { setFilter(v); setStage(''); setVisible(DISPLAY); }} items={[{ value: 'open', label: tr('В работе') }, { value: 'all', label: tr('Все') }]} />
      {filter === 'all' && <label className="field lead-status">{tr('Статус')}<select value={status} onChange={e => { setStatusFilter(e.target.value as Status | 'any'); setStage(''); setVisible(DISPLAY); }}>
        <option value="any">{tr('Любой')}</option>
        {STATUSES.map(s => <option key={s} value={s}>{LABEL[s]}</option>)}
      </select></label>}
      <SearchInput label={tr('Найти заявку')} placeholder={tr('Имя, телефон или ник')} value={q} onChange={v => { setQ(v); setVisible(DISPLAY); }} />
      {rows && rows.length > 0 && <section className="ks-card" style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 1fr)', padding: 12 }}>
        <label className="field">{tr('Этап заявки')}
          <select value={stage} onChange={e => { setStage(e.target.value); setVisible(DISPLAY); }}>
            <option value="">{tr('Любой')} · {pool.length}</option>
            <option value="overdue">{tr('Новые старше суток')} · {overdue.length}</option>
            {Object.entries(STAGES).filter(([key]) => counts.has(key) || key === stage).map(([key, label]) =>
              <option key={key} value={key}>{key === 'present' ? tr('После пробной ждут решения') : label} · {counts.get(key) ?? 0}</option>)}
          </select>
        </label>
        <label className="field">{tr('Источник заявки')}
          <select value={source} onChange={e => { setSource(e.target.value); setVisible(DISPLAY); }}>
            <option value="">{tr('Любой')}</option>
            {options(rows, sourceOf, source)}
          </select>
        </label>
        <label className="field">{tr('Филиал предложенной группы')}
          <select value={branch} onChange={e => { setBranch(e.target.value); setVisible(DISPLAY); }}>
            <option value="">{tr('Любой')}</option>
            {options(rows, branchOf, branch)}
          </select>
        </label>
        <div role="status" className="ks-muted">{tr('Найдено заявок: {n}', { n: shown.length })}</div>
        {narrowed && <button type="button" className="link-btn" onClick={reset}>{tr('Сбросить отбор заявок')}</button>}
      </section>}
      {msg && <p role="alert" className="error">{msg}</p>}
      {!rows ? <Loading /> : shown.length === 0 ? narrowed ? (
        <EmptyState icon="users" title={tr('Ничего не найдено')} text={filter === 'open' ? tr('Проверьте написание или откройте «Все»: там есть принятые и отказы.') : tr('Проверьте написание или выберите другой статус.')} />
      ) : (
        <EmptyState icon="users" title={tr('Заявок нет')} text={tr('Здесь появятся родители, которые оставили заявку в боте клуба.')} />
      ) : shown.slice(0, visible).map(l => {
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
          {l.status === 'joined' && <p className="ks-muted lead-meta">
            {recordedEnrollment(l) ? tr('Зачисление связано с карточкой игрока.') : tr('Связь зачисления с карточкой игрока не подтверждена.')}
            {' '}{tr('Это не подтверждает оплату или доступ семьи.')}
          </p>}
          <LeadContacts key={JSON.stringify([l.username, l.phone])} username={l.username} phone={l.phone} />
          {initial && NEXT_STEP[l.status] && (l.status !== 'new' || l.phone?.trim() || l.username?.trim()) &&
            <p className="ks-muted lead-meta">{NEXT_STEP[l.status]}</p>}
          {journey && <TrialJourney key={l.revision} row={{ ...l, group_name: l.groups?.name }} admin compact
            contactAction={l.status === 'new' && initial ? <button type="button" className="ks-btn" disabled={busy === l.id} onClick={() => void setStatus(l, 'contacted')}>{tr('Отметить контакт')}</button> : undefined}
            reload={() => { setRows(null); setReload(n => n + 1); }} />}
          {l.status === 'declined' && <button type="button" className="ks-btn secondary" disabled={busy === l.id} onClick={() => void reopen(l)}>{tr('Открыть заявку снова')}</button>}
          {cardError?.id === l.id && <p role="alert" className="error">{cardError.text}</p>}
          <LeadHistory id={l.id} trialClubId={l.club_id} scope={historyScope} />
          <details>
            <summary className="ks-disclosure">{changed ? tr('Заметка · черновик') : tr('Заметка')}{!changed && note && <span aria-hidden="true"> •</span>}</summary>
            <input className="ks-input" aria-label={tr('Заметка')} placeholder={tr('Заметка')} maxLength={300} value={note}
              onChange={e => { const value = e.target.value; setNotes(previous => ({ ...previous, [l.id]: value })); }} />
            {changed && <button type="button" className="ks-btn secondary" disabled={busy === l.id} onClick={() => void setStatus(l, l.status)}>{tr('Сохранить заметку')}</button>}
          </details>
        </article>;
      })}
      {shown.length > visible && <button type="button" className="ks-btn secondary"
        onClick={() => setVisible(n => n + DISPLAY)}>{tr('Показать еще заявки')}</button>}
    </main>
  );
}
