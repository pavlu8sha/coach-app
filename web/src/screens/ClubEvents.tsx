import { useEffect, useRef, useState } from 'react';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { useDirtySignature, useNav, useNavState } from '../nav';
import { fmtDate } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { EXEMPT_REASON, UNEXEMPT_REASON, isExempt, missingPlayers, namesByGroupText, recordPill, STATUS_LABEL, STATUS_TONE, clubEventErr, deadlineText, gel, moneyOk, num, parseMoney, seatsText, whenText, type ClubEvent, type EventStatus, type Participant, type RosterPlayer } from '../lib/clubEvents';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, Segmented, SkeletonRows } from '../ui/components';
import { MoreMenu, type MoreItem } from '../ui/MoreMenu';
import { useConfirm } from '../ui/ConfirmSheet';
import { BackNav } from '../ui/nav';
import { useIsOwner } from '../lib/ownerAccess';
import { Failure, Loading } from './Message';
import EventRefund, { type EventOperation } from './EventRefund';
import OwnerBudget from './OwnerBudget';

const METHODS = ['Наличные', 'Перевод']; // значения из базы, подпись через tr()
const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
type Group = { id: string; name: string };

// «Мероприятия» (Issue #677, этап 4): платные мероприятия клуба. Отдельный раздел, с разделом «События» (матчи, взносы) ничего общего нет.
// Деньги, статусы и ограничения считает и проверяет база; экран показывает ответ и не доверяет собственным расчетам при записи платежа.
// Данные открытых экранов хранятся здесь: при переходе вперед и назад экран сразу показывает прежние данные и тихо обновляет их (без мигания «Загрузка»).
interface Cache { rows: ClubEvent[] | null; ev: Map<string, { ev: ClubEvent; parts: Participant[] }> }
// Кэш на уровне модуля: повторный вход в раздел (например, из «Еще») сразу показывает прежние данные, без заглушки и прыжка верстки. Тесты сбрасывают его в src/test/setup.ts.
const cache: Cache = { rows: null, ev: new Map() };
// Группы формы тоже запоминаются: иначе список групп догружается после открытия и сдвигает вниз «Черновик / Активное» и кнопку
let groupsCache: Group[] | null = null;
export function resetClubEventsCache() { cache.rows = null; cache.ev.clear(); groupsCache = null; }

export default function ClubEvents() {
  const nav = useNav();
  const [ver, setVer] = useState(0);
  const bump = () => setVer(v => v + 1);
  if (nav.top.screen === 'ce.missing') return <MissingList preset={nav.top.params.id ?? null} onBack={() => nav.back()} />;
  if (nav.top.screen === 'ce.form') return <EventForm id={nav.top.params.id ?? null} onBack={() => nav.back()} onDone={() => { nav.back(); bump(); }} />;
  const index = nav.entries.findIndex(e => e.screen === 'ce.event');
  if (index >= 0) return <EventView key={nav.entries[index].params.id} id={nav.entries[index].params.id} index={index} ver={ver} onBack={() => { nav.back(); bump(); }} />;
  return <EventList ver={ver} />;
}

function EventList({ ver }: { ver: number }) {
  const nav = useNav();
  const [rows, setRows] = useState<ClubEvent[] | null>(cache.rows);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    void supabase.rpc('club_event_list').then((r: { data: unknown; error: { message: string } | null }) => {
      if (r.error) return setError(clubEventErr(r.error.message));
      cache.rows = (r.data ?? []) as ClubEvent[];
      setRows(cache.rows);
    });
  }, [ver, reload]);
  if (error) return <Failure title={tr('Не удалось загрузить мероприятия')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  return (
    <main className="page ks-still">
      <div className="ks-head ks-head-wrap">
        <h1>{tr('Мероприятия')}</h1>
        <div className="ks-head-actions">
          <button type="button" className="ks-btn sm secondary" onClick={() => nav.push('ce.missing')}>{tr('Не записались')}</button>
          <button type="button" className="ks-btn sm" aria-label={tr('Новое мероприятие')} onClick={() => nav.push('ce.form')}>{tr('+ Мероприятие')}</button>
        </div>
      </div>
      {!rows ? <div role="status" aria-label={tr('Загрузка')}><SkeletonRows count={4} /></div> : rows.length === 0 ? <EmptyState icon="trophy" title={tr('Мероприятий пока нет')} text={tr('Создайте мероприятие кнопкой «+» вверху.')} /> : rows.map(e => (
        <ListRow
          key={e.id}
          avatar={tr('Мероприятие')}
          title={e.name}
          sub={[
            [whenText(e.starts_on, e.starts_time), e.place].filter(Boolean).join(' · '),
            tr('Участников: {x} · {x2}', { x: e.active_count ?? 0, x2: seatsText(e) }),
            ...(e.over_limit ? [<Pill key="o" tone="warning">{tr('Превышение лимита')}</Pill>] : []),
          ]}
          end={<Pill tone={STATUS_TONE[e.status]}>{STATUS_LABEL[e.status]}</Pill>}
          onClick={() => nav.push('ce.event', { id: e.id })}
        />
      ))}
    </main>
  );
}

interface FormState { name: string; description: string; date: string; time: string; place: string; price: string; deadline: string; capacity: string; groups: string[]; status: 'draft' | 'active'; reason: string }

function EventForm({ id, onBack, onDone }: { id: string | null; onBack: () => void; onDone: () => void }) {
  const [ev, setEv] = useState<ClubEvent | null>(id ? cache.ev.get(id)?.ev ?? null : null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    void supabase.rpc('club_event_get', { p_id: id }).then((r: { data: unknown; error: { message: string } | null }) => {
      if (r.error) return setError(clubEventErr(r.error.message));
      setEv(r.data as ClubEvent);
    });
  }, [id]);
  if (error) return <Failure title={tr('Не удалось открыть мероприятие')} text={error} onRetry={onBack} />;
  if (id && !ev) return <Loading />;
  return <EventFormBody ev={ev} onBack={onBack} onDone={onDone} />;
}

function EventFormBody({ ev, onBack, onDone }: { ev: ClubEvent | null; onBack: () => void; onDone: () => void }) {
  const [f, setF] = useState<FormState>({
    name: ev?.name ?? '', description: ev?.description ?? '', date: ev?.starts_on ?? '', time: ev?.starts_time?.slice(0, 5) ?? '', place: ev?.place ?? '',
    price: ev ? String(num(ev.base_price)) : '0', deadline: ev?.signup_deadline?.slice(0, 16) ?? '', capacity: ev?.capacity != null ? String(ev.capacity) : '',
    groups: ev?.group_ids ?? [], status: 'draft', reason: '',
  });
  const [groups, setGroups] = useState<Group[] | null>(groupsCache);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  useDirtySignature(JSON.stringify(f));
  useEffect(() => {
    void supabase.from('groups').select('id, name').order('name').then((r: { data: Group[] | null }) => { groupsCache = r.data ?? []; setGroups(groupsCache); });
  }, []);

  const price = parseMoney(f.price);
  const cap = f.capacity.trim() === '' ? null : Number(f.capacity);
  const priceChanged = Boolean(ev) && moneyOk(price) && price !== num(ev?.base_price);
  const valid = f.name.trim().length > 0 && Boolean(f.date) && moneyOk(price) && f.price.trim() !== '' && (cap === null || (Number.isInteger(cap) && cap >= 1))
    && (!priceChanged || f.reason.trim().length >= 3);

  const save = async () => {
    setBusy(true);
    setErr(null);
    const common = { name: f.name, description: f.description.trim() || null, place: f.place.trim() || null, base_price: price, signup_deadline: f.deadline || null, capacity: cap, group_ids: f.groups, starts_time: f.time || null };
    if (!ev) {
      const r = await supabase.rpc('club_event_create', { p_name: common.name, p_description: common.description, p_date: f.date, p_time: common.starts_time, p_place: common.place, p_price: price, p_deadline: common.signup_deadline, p_capacity: cap, p_group_ids: f.groups, p_status: f.status });
      setBusy(false);
      if (r.error) return setErr(clubEventErr(r.error.message));
      return onDone();
    }
    const patch = { ...common, starts_on: f.date };
    const call = (confirm: boolean) => supabase.rpc('club_event_update', { p_id: ev.id, p_patch: patch, p_reason: priceChanged ? f.reason.trim() : null, p_confirm: confirm });
    let r = await call(false);
    if (!r.error && r.data && r.data.applied === false) {
      const w = (r.data.warnings ?? []) as { code: string; affected?: number; active?: number; capacity?: number }[];
      const notes = w.map(x => x.code === 'date_change' ? tr('Дата или время изменятся у активных записей: {affected}. Записи не отменяются.', { affected: x.affected }) : tr('Лимит {capacity} меньше числа активных записей ({active}). Записи не отменяются.', { capacity: x.capacity, active: x.active }));
      setBusy(false);
      if (!(await ask({ title: tr('Подтвердить изменения?'), lines: [[tr('Мероприятие'), ev.name]], note: notes.join(' '), confirmLabel: tr('Подтвердить') }))) return;
      setBusy(true);
      r = await call(true);
    }
    setBusy(false);
    if (r.error) return setErr(clubEventErr(r.error.message));
    onDone();
  };

  const toggle = (gid: string) => setF(s => ({ ...s, groups: s.groups.includes(gid) ? s.groups.filter(x => x !== gid) : [...s.groups, gid] }));
  return (
    <main className="page ks-still">
      <BackNav onBack={onBack} managed />
      <h1>{ev ? tr('Правка мероприятия') : tr('Новое мероприятие')}</h1>
      <label className="field">{tr('Название')}<input value={f.name} maxLength={200} onChange={e => setF({ ...f, name: e.target.value })} /></label>
      <ExpandableTextarea label={tr('Описание')} value={f.description} maxLength={2000} rows={3} onChange={v => setF({ ...f, description: v })} />
      <div className="two">
        <label className="field">{tr('Дата')}<input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></label>
        <label className="field">{tr('Время')}<input type="time" value={f.time} onChange={e => setF({ ...f, time: e.target.value })} /></label>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>{tr('Время можно не указывать.')}</p>
      <label className="field">{tr('Место')}<input value={f.place} maxLength={200} onChange={e => setF({ ...f, place: e.target.value })} /></label>
      <div className="two">
        <label className="field">{tr('Цена, ₾')}<input inputMode="decimal" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} /></label>
        <label className="field">{tr('Лимит мест')}<input inputMode="numeric" value={f.capacity} placeholder={tr('без лимита')} onChange={e => setF({ ...f, capacity: e.target.value })} /></label>
      </div>
      {priceChanged && <label className="field">{tr('Причина изменения цены (обязательно)')}<input value={f.reason} maxLength={200} onChange={e => setF({ ...f, reason: e.target.value })} /></label>}
      <label className="field">{tr('Запись до')}<input type="datetime-local" value={f.deadline} onChange={e => setF({ ...f, deadline: e.target.value })} /></label>
      <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
        <legend className="muted" style={{ fontSize: 13 }}>{tr('Для каких групп (пусто — весь клуб)')}</legend>
        <p className="muted" style={{ fontSize: 13, margin: '0 0 6px' }}>{tr('Только для кого мероприятие. Никого не записывает: игроков добавляют в самом мероприятии.')}</p>
        {!groups && <div className="ks-skel" role="status" aria-label={tr('Загрузка групп')} style={{ height: 44 }} />}
        {(groups ?? []).map(g => (
          <label key={g.id} className="ks-check">
            <input type="checkbox" checked={f.groups.includes(g.id)} onChange={() => toggle(g.id)} />
            <span>{g.name}</span>
          </label>
        ))}
      </fieldset>
      {!ev && <Segmented label={tr('Статус при создании')} value={f.status} onChange={v => setF({ ...f, status: v })} items={[{ value: 'draft', label: tr('Черновик') }, { value: 'active', label: tr('Активное') }]} />}
      {dialog}
      {err && <p className="error">{err}</p>}
      <button type="button" className="ks-btn" disabled={busy || !valid} onClick={() => void save()}>{ev ? tr('Сохранить') : tr('Создать')}</button>
    </main>
  );
}

type Tab = 'people' | 'finance' | 'list';

// Длинное описание сворачивается до двух строк; ссылка есть только у длинного текста
function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 90 || text.includes('\n');
  return (
    <>
      <p className={long && !open ? 'ks-ce-clamp' : undefined} style={{ whiteSpace: 'pre-line' }}>{text}</p>
      {long && <button type="button" className="ks-link" onClick={() => setOpen(o => !o)}>{open ? tr('Свернуть') : tr('Показать полностью')}</button>}
    </>
  );
}

// Текст списка по образцу «Сборов»: группы (U9-A и U9-B вместе), «1 — Фамилия Имя»; без сумм
function ListText({ parts }: { parts: Participant[] }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const text = namesByGroupText(parts);
  const copy = () => {
    setFailed(false);
    const w = navigator.clipboard?.writeText;
    if (!w) return setFailed(true);
    void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setFailed(true));
  };
  return (
    <>
      <p className="muted" style={{ margin: '10px 0' }}>{tr('Активные записи по группам (U9-A и U9-B объединены). Скопируйте и отправьте.')}</p>
      <div style={{ marginBottom: 10 }}><ExpandableTextarea label={tr('Список')} readOnly hideLabel rows={Math.min(20, text.split('\n').length + 1)} value={text || tr('Пока никого')} /></div>
      {failed && <p className="error" role="alert">{tr('Не удалось скопировать. Выделите текст и скопируйте вручную.')}</p>}
      <button type="button" className="ks-btn" disabled={!text} onClick={copy}>{copied && !failed ? tr('Скопировано') : tr('Скопировать')}</button>
    </>
  );
}

function EventView({ id, index, ver, onBack }: { id: string; index: number; ver: number; onBack: () => void }) {
  const nav = useNav();
  const owner = useIsOwner(); // блок «Бюджет» (#269, шаг 4а): только если сервер подтвердил роль владельца
  const [tab, setTab] = useNavState<Tab>('ce.tab', 'people', { entry: index, persist: { kind: 'enum', values: ['people', 'finance', 'list'] } });
  const [rec, setRec] = useState<'active' | 'cancelled'>('active');
  const [addOpen, setAddOpen] = useState(false);
  const [ev, setEv] = useState<ClubEvent | null>(cache.ev.get(id)?.ev ?? null);
  const [parts, setParts] = useState<Participant[] | null>(cache.ev.get(id)?.parts ?? null);
  const [error, setError] = useState<string | null>(null);
  const [actErr, setActErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    void Promise.all([supabase.rpc('club_event_get', { p_id: id }), supabase.rpc('club_event_participants_list', { p_event: id })]).then(([e, p]: { data: unknown; error: { message: string } | null }[]) => {
      if (e.error || p.error) return setError(clubEventErr((e.error ?? p.error)!.message));
      const entry = { ev: e.data as ClubEvent, parts: (p.data ?? []) as Participant[] };
      cache.ev.set(id, entry);
      setEv(entry.ev);
      setParts(entry.parts);
    });
  }, [id, ver, reload]);
  const refresh = () => setReload(n => n + 1);

  if (error) return <Failure title={tr('Не удалось загрузить мероприятие')} text={error} onRetry={() => { setError(null); refresh(); }} back={<BackNav onBack={onBack} managed />} />;
  if (!ev || !parts) return <main className="page ks-still"><BackNav onBack={onBack} managed /><Loading /></main>;

  if (nav.top.screen === 'ce.person') {
    const p = parts.find(x => x.id === nav.top.params.id);
    if (p) return <PersonCard key={p.id} ev={ev} p={p} onBack={() => nav.back()} onChanged={refresh} />;
  }
  if (nav.top.screen === 'ce.add') return <AddPeople ev={ev} parts={parts} mode={nav.top.params.mode === 'group' ? 'group' : 'player'} onBack={() => nav.back()} onDone={() => { nav.back(); refresh(); }} />;

  const setStatus = async (to: EventStatus) => {
    const copy: Partial<Record<EventStatus, { title: string; note: string; label: string; danger?: boolean }>> = {
      cancelled: { title: tr('Отменить мероприятие?'), note: tr('Записи и платежи сохранятся. При отмене деньги не возвращаются автоматически.'), label: tr('Отменить мероприятие'), danger: true },
      finished: { title: tr('Завершить мероприятие?'), note: tr('Записи и платежи сохранятся. Оплаты по-прежнему принимаются.'), label: tr('Завершить') },
    };
    const c = copy[to];
    if (c && !(await ask({ title: c.title, lines: [[tr('Мероприятие'), ev.name]], note: c.note, confirmLabel: c.label, danger: c.danger }))) return;
    setActErr(null);
    const r = await supabase.rpc('club_event_set_status', { p_id: ev.id, p_to: to });
    if (r.error) return setActErr(clubEventErr(r.error.message));
    refresh();
  };

  // Черновик без участников можно скрыть (миграция 0211, UI20): строка и журнал в базе остаются
  const canDelete = ev.status === 'draft' && parts.length === 0;
  const deleteDraft = async () => {
    if (!(await ask({ title: tr('Удалить черновик?'), lines: [[tr('Мероприятие'), ev.name]], note: tr('Мероприятие исчезнет из списка. История изменений сохранится.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    setActErr(null);
    const r = await supabase.rpc('club_event_delete_draft', { p_id: ev.id });
    if (r.error) return setActErr(clubEventErr(r.error.message));
    cache.rows = cache.rows?.filter(x => x.id !== ev.id) ?? null;
    cache.ev.delete(ev.id);
    onBack();
  };

  const menu: MoreItem[] = [
    ...(ev.status === 'draft' ? [{ label: tr('Сделать активным'), onSelect: () => void setStatus('active') }] : []),
    ...(ev.status === 'cancelled' ? [{ label: tr('Активировать снова'), onSelect: () => void setStatus('active') }] : []),
    { label: tr('Редактировать'), onSelect: () => nav.push('ce.form', { id: ev.id }) },
    ...(ev.status === 'active' ? [{ label: tr('Завершить мероприятие'), onSelect: () => void setStatus('finished') }, { label: tr('Отменить мероприятие'), onSelect: () => void setStatus('cancelled') }] : []),
    ...(canDelete ? [{ label: tr('Удалить черновик'), onSelect: () => void deleteDraft() }] : []),
  ];
  const cancelledCount = parts.filter(p => p.status === 'cancelled').length;
  const shown = parts.filter(p => p.status === rec);
  const debtors = parts.filter(p => num(p.debt) > 0);
  const exemptCount = parts.filter(p => p.status === 'active' && isExempt(p)).length;
  const fin = ev.finance;
  return (
    <main className="page ks-still">
      <BackNav onBack={onBack} managed />
      <div className="ks-head">
        <h1>{ev.name}</h1>
        <div className="ks-head-actions"><MoreMenu label={tr('Действия с мероприятием')} items={menu} /></div>
      </div>
      <p><Pill tone={STATUS_TONE[ev.status]}>{STATUS_LABEL[ev.status]}</Pill></p>
      <p>{[whenText(ev.starts_on, ev.starts_time), ev.place, gel(ev.base_price), ev.signup_deadline ? tr('запись до {x}', { x: deadlineText(ev.signup_deadline) }) : ''].filter(Boolean).join(' · ')}</p>
      <p className="muted">{ev.club_wide ? tr('Весь клуб') : (ev.group_names ?? []).join(', ')} · {seatsText(ev)}{ev.over_limit ? tr(' · превышение лимита') : ''}</p>
      {ev.description && <Description text={ev.description} />}
      {fin && (
        <div className="ks-ce-tiles">
          <div className="ks-tile"><b>{tr('Записано')}</b>{parts.filter(p => p.status === 'active').length}</div>
          <div className="ks-tile"><b>{tr('Принято')}</b>{gel(fin.counted)}</div>
          <div className="ks-tile"><b>{tr('Долг')}</b>{gel(fin.debt)}</div>
        </div>
      )}
      {actErr && <p className="error">{actErr}</p>}
      {dialog}
      <Segmented label={tr('Раздел')} value={tab} onChange={setTab} items={[{ value: 'people', label: tr('Участники') }, { value: 'finance', label: tr('Финансы') }, { value: 'list', label: tr('Список') }]} />
      {tab === 'people' && (
        <>
          {rec === 'active' && (
            <>
              <button type="button" className="ks-btn" disabled={ev.status !== 'active'} aria-expanded={addOpen} onClick={() => setAddOpen(o => !o)}>{tr('+ Добавить участников')}</button>
              {addOpen && (
                <div className="ks-btns">
                  <button type="button" className="ks-btn secondary" onClick={() => nav.push('ce.add', { mode: 'player' })}>{tr('Игрока (поиск)')}</button>
                  <button type="button" className="ks-btn secondary" onClick={() => nav.push('ce.add', { mode: 'group' })}>{tr('Всю группу')}</button>
                </div>
              )}
              {ev.status !== 'active' && <p className="muted" style={{ fontSize: 13 }}>{tr('Записывать игроков можно только в активное мероприятие.')}</p>}
            </>
          )}
          {rec === 'cancelled' && <h2>{tr('Отмененные записи')}</h2>}
          {shown.length === 0 ? <EmptyState icon="users" title={rec === 'active' ? tr('Участников пока нет') : tr('Отмененных записей нет')} text={rec === 'active' ? tr('Добавьте игроков или целую группу.') : undefined} /> : shown.map(p => (
            <ListRow
              key={p.id}
              avatar={p.full_name}
              title={p.full_name}
              sub={[
                tr('{x} · {x2}', { x: p.group_name ?? tr('Без группы'), x2: gel(p.price) }),
                ...(isExempt(p) ? [tr('Освобожден от оплаты')] : []),
                ...(num(p.debt) > 0 ? [tr('Долг {x}', { x: gel(p.debt) })] : num(p.overpay) > 0 ? [tr('Переплата {x}', { x: gel(p.overpay) })] : []),
                ...(p.not_in_group ? [<Pill key="g" tone="warning">{tr('Не из группы мероприятия')}</Pill>] : []),
              ]}
              end={<Pill tone={recordPill(p).tone} dot>{recordPill(p).label}</Pill>}
              onClick={() => nav.push('ce.person', { id: p.id })}
            />
          ))}
          {rec === 'active' && <button type="button" className="ks-btn secondary" onClick={() => nav.push('ce.missing', { id: ev.id })}>{tr('Кто не записался')}</button>}
          {rec === 'active' && cancelledCount > 0 && <button type="button" className="ks-btn secondary" onClick={() => setRec('cancelled')}>{tr('Отмененные записи ({n})', { n: cancelledCount })}</button>}
          {rec === 'cancelled' && <button type="button" className="ks-btn secondary" onClick={() => setRec('active')}>{tr('К активным записям')}</button>}
        </>
      )}
      {tab === 'list' && <ListText parts={parts.filter(p => p.status === 'active')} />}
      {tab === 'finance' && fin && (
        <section className="ks-card">
          <p><b>{tr('Принято: {x}', { x: gel(fin.counted) })}</b></p>
          <p>{tr('Долг: {x}', { x: gel(fin.debt) })}</p>
          <p>{tr('Переплата: {x}', { x: gel(fin.overpay) })}</p>
          {exemptCount > 0 && <p>{tr('Освобождены от оплаты: {n}', { n: exemptCount })}</p>}
          <p className="muted" style={{ fontSize: 13 }}>{tr('Переплата не вычитается из долга других игроков.')}</p>
          {debtors.length > 0 && <h2>{tr('Долги по игрокам')}</h2>}
          {debtors.map(p => <ListRow key={p.id} title={p.full_name} sub={[tr('Долг {x}', { x: gel(p.debt) })]} end={p.status === 'cancelled' ? <Pill>{tr('Отмена')}</Pill> : undefined} onClick={() => nav.push('ce.person', { id: p.id })} />)}
        </section>
      )}
      {tab === 'finance' && owner && <OwnerBudget kind="event" id={ev.id} />}
    </main>
  );
}

function AddPeople({ ev, parts, mode, onBack, onDone }: { ev: ClubEvent; parts: Participant[]; mode: 'player' | 'group'; onBack: () => void; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; full_name: string; groups?: { name: string } | null }[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [gid, setGid] = useState('');
  const seq = useRef(0);
  const [pre, setPre] = useState<{ group: string; add_count: number; over_limit: boolean; to_add: { player_id: string; full_name: string }[]; skipped: { player_id: string; full_name: string; reason: string }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    if (mode !== 'player' || q.trim().length < 2) return setFound([]);
    void supabase.from('players').select('id, full_name, groups(name)').eq('status', 'active').ilike('full_name', `%${q.trim()}%`).order('full_name').limit(8).then((r: { data: unknown }) => setFound((r.data ?? []) as typeof found));
  }, [q, mode]);
  useEffect(() => {
    if (mode === 'group') void supabase.from('groups').select('id, name').order('name').then((r: { data: Group[] | null }) => setGroups(r.data ?? []));
  }, [mode]);

  const pick = async (p: { id: string; full_name: string }) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    let r = await supabase.rpc('club_event_participant_add', { p_event: ev.id, p_player: p.id, p_confirm: false });
    if (!r.error && r.data?.applied === false) {
      setBusy(false);
      if (!(await ask({ title: tr('Игрок не из групп мероприятия'), lines: [[tr('Игрок'), p.full_name], [tr('Мероприятие'), ev.name]], note: tr('Его можно добавить: в списке останется отметка.'), confirmLabel: tr('Добавить') }))) return;
      setBusy(true);
      r = await supabase.rpc('club_event_participant_add', { p_event: ev.id, p_player: p.id, p_confirm: true });
    }
    setBusy(false);
    if (r.error) return setErr(clubEventErr(r.error.message));
    onDone();
  };

  const choose = async (v: string) => {
    const mine = ++seq.current; // устаревший ответ предпросмотра другой группы игнорируется
    setGid(v);
    setPre(null);
    setErr(null);
    if (!v) return;
    const r = await supabase.rpc('club_event_group_preview', { p_event: ev.id, p_group: v });
    if (mine !== seq.current) return;
    if (r.error) return setErr(clubEventErr(r.error.message));
    setPre({ ...r.data, group: v });
  };
  const addGroup = async () => {
    if (busy || !pre || pre.group !== gid) return;
    setBusy(true);
    const r = await supabase.rpc('club_event_group_add', { p_event: ev.id, p_group: gid });
    setBusy(false);
    if (r.error) return setErr(clubEventErr(r.error.message));
    onDone();
  };

  const own = new Set(ev.group_ids ?? []);
  const ownGroups = groups.filter(g => own.has(g.id));
  const otherGroups = groups.filter(g => !own.has(g.id));
  const have = new Set(parts.map(p => p.player_id));
  return (
    <main className="page ks-still">
      <BackNav onBack={onBack} managed />
      <h1>{mode === 'group' ? tr('Добавить группу') : tr('Добавить игрока')}</h1>
      <p className="muted">{ev.name}</p>
      {dialog}
      {mode === 'player' && (
        <>
          <label className="field">{tr('Поиск игрока')}<input value={q} placeholder={tr('Фамилия или имя')} onChange={e => setQ(e.target.value)} /></label>
          {found.filter(p => !have.has(p.id)).map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} sub={[p.groups?.name ?? tr('Без группы')]} onClick={() => void pick(p)} />)}
        </>
      )}
      {mode === 'group' && (
        <>
          <label className="field">{tr('Группа')}
            <select value={gid} onChange={e => void choose(e.target.value)}>
              <option value="">{tr('— выберите —')}</option>
              {ownGroups.length > 0 && <optgroup label={tr('Группы мероприятия')}>{ownGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</optgroup>}
              {ownGroups.length > 0 ? <optgroup label={tr('Остальные группы')}>{otherGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</optgroup> : otherGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          {pre && pre.group === gid && (
            <section className="ks-card">
              <h2>{tr('Будет добавлено: {add_count}', { add_count: pre.add_count })}</h2>
              {pre.to_add.map(x => <p key={x.player_id}>{x.full_name}</p>)}
              {pre.skipped.length > 0 && <h2>{tr('Пропущены')}</h2>}
              {pre.skipped.map(x => <p key={x.player_id}>{x.full_name} <Pill>{x.reason === 'already' ? tr('Уже участвует') : tr('Не занимается')}</Pill></p>)}
              {pre.over_limit && <p className="error">{tr('Лимит будет превышен: группу целиком добавить нельзя. Ничего не будет добавлено.')}</p>}
              <button type="button" className="ks-btn" disabled={busy || pre.over_limit || pre.add_count === 0} onClick={() => void addGroup()}>{tr('Добавить {add_count}', { add_count: pre.add_count })}</button>
            </section>
          )}
        </>
      )}
      {err && <p className="error">{err}</p>}
    </main>
  );
}

type PayRow = EventOperation;
interface Bal { counted: number; debt: number; overpay: number }

function PersonCard({ ev, p, onBack, onChanged }: { ev: ClubEvent; p: Participant; onBack: () => void; onChanged: () => void }) {
  const [pays, setPays] = useState<PayRow[] | null>(null);
  const [paysErr, setPaysErr] = useState<string | null>(null);
  const [cashReady, setCashReady] = useState<boolean | null>(null);
  const [refundCheckFailed, setRefundCheckFailed] = useState(false);
  const [payVer, setPayVer] = useState(0);
  const [last, setLast] = useState<Bal | null>(null);
  const [priceOpen, setPriceOpen] = useState(false);
  const [np, setNp] = useState(p.individual_price != null ? String(num(p.individual_price)) : '');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [date, setDate] = useState(tbilisiToday());
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const req = useRef<{ sig: string; key: string } | null>(null);
  const { ask, dialog } = useConfirm();
  useDirtySignature(JSON.stringify([np, reason, amount, method, date]));

  useEffect(() => {
    let live = true;
    setCashReady(null);
    setRefundCheckFailed(false);
    const failed = () => { if (live) setRefundCheckFailed(true); };
    void Promise.resolve(supabase.rpc('club_event_refund_cash_ready')).then(r => {
      if (!live) return;
      if (r.error || typeof r.data !== 'boolean') return failed();
      setCashReady(r.data);
    }).catch(failed);
    void Promise.resolve(supabase.from('service_payments').select('id, amount, paid_on, method, op, cancels').eq('kind', 'event').eq('ref_id', ev.id).eq('player_id', p.player_id).in('op', ['payment','refund']).order('paid_on', { ascending: true }))
      .then(r => {
        if (!live) return;
        if (r.error) return setPaysErr(clubEventErr(r.error.message));
        setPaysErr(null);
        setPays(r.data ?? []);
      }).catch(() => { if (live) setPaysErr(tr('Проверьте подключение к сети.')); });
    return ()=>{live=false;};
  }, [ev.id, p.player_id, payVer]);

  const bal: Bal = last ?? { counted: num(p.counted), debt: num(p.debt), overpay: num(p.overpay) };
  const cancelled = p.status === 'cancelled';
  const payable = !cancelled && (ev.status === 'active' || ev.status === 'finished');

  // Цена
  const priceTxt = np.trim();
  const newEff = priceTxt === '' ? num(p.base_price) : parseMoney(priceTxt);
  const priceOk = (priceTxt === '' || moneyOk(newEff)) && reason.trim().length >= 3 && newEff !== num(p.price) && !(cancelled && newEff < bal.counted);
  const savePrice = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErr(null); setMsg(null);
    const r = await supabase.rpc('club_event_participant_set_price', { p_participant: p.id, p_price: priceTxt === '' ? null : newEff, p_reason: reason.trim() });
    busyRef.current = false; setBusy(false);
    if (r.error) return setErr(clubEventErr(r.error.message));
    setLast(null); setPriceOpen(false); setReason(''); setMsg(tr('Цена сохранена.'));
    onChanged();
  };

  // Освобождение от оплаты (О1–О6): индивидуальная цена 0 с причиной; снятие — цена мероприятия (null)
  const exempt = isExempt(p);
  const [exOpen, setExOpen] = useState(false);
  const [exReason, setExReason] = useState(tr(EXEMPT_REASON));
  const exBlocked = cancelled && bal.counted > 0;
  const exemptOk = !exBlocked && exReason.trim().length >= 3;
  const setPrice = async (price: number | null, why: string, done: string) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErr(null); setMsg(null);
    const r = await supabase.rpc('club_event_participant_set_price', { p_participant: p.id, p_price: price, p_reason: why });
    busyRef.current = false; setBusy(false);
    if (r.error) return setErr(clubEventErr(r.error.message));
    setLast(null); setExOpen(false); setPriceOpen(false); setMsg(done);
    onChanged();
  };
  const doExempt = () => { if (exemptOk) void setPrice(0, exReason.trim(), tr('Игрок освобожден от оплаты.')); };
  const undoExempt = async () => {
    const ok = await ask({
      title: tr('Вернуть оплату?'),
      lines: [[tr('Игрок'), p.full_name], [tr('Мероприятие'), ev.name]],
      note: tr('Цена записи снова станет ценой мероприятия: {price}.', { price: gel(p.base_price) }),
      confirmLabel: tr('Вернуть оплату'),
    });
    if (ok) await setPrice(null, tr(UNEXEMPT_REASON), tr('Освобождение снято.'));
  };

  // Запись
  const cancelRec = async () => {
    if (!(await ask({ title: tr('Отменить запись?'), lines: [[tr('Игрок'), p.full_name], [tr('Мероприятие'), ev.name]], note: tr('Платежи сохранятся. При отмене деньги не возвращаются автоматически.'), confirmLabel: tr('Отменить запись'), danger: true }))) return;
    setErr(null);
    const r = await supabase.rpc('club_event_participant_cancel', { p_participant: p.id });
    if (r.error) return setErr(clubEventErr(r.error.message));
    onChanged();
  };
  const restoreRec = async () => {
    setErr(null);
    const r = await supabase.rpc('club_event_participant_restore', { p_participant: p.id });
    if (r.error) return setErr(clubEventErr(r.error.message));
    onChanged();
  };

  // Оплата в два шага: форма, затем окно подтверждения. Один request_id на одно действие: повтор после сбоя с теми же данными его не меняет.
  const amt = parseMoney(amount);
  const payOk = payable && amount.trim() !== '' && Number.isFinite(amt) && amt > 0 && moneyOk(amt) && METHODS.includes(method) && Boolean(date) && date <= tbilisiToday();
  const pay = async () => {
    if (busyRef.current || !payOk) return;
    const ok = await ask({
      title: tr('Записать платеж?'),
      lines: [[tr('Игрок'), p.full_name], [tr('Мероприятие'), ev.name], [tr('Сумма'), gel(amt)], [tr('Способ'), tr(method)], [tr('Дата платежа'), fmtDate(date)]],
      note: tr('Запись нельзя изменить или удалить.'),
      confirmLabel: tr('Записать'),
    });
    if (!ok || busyRef.current) return;
    const sig = `${amt}|${method}|${date}`;
    if (!req.current || req.current.sig !== sig) req.current = { sig, key: newKey() };
    busyRef.current = true; setBusy(true); setErr(null); setMsg(null);
    const r = await supabase.rpc('club_event_pay', { p_event: ev.id, p_player: p.player_id, p_amount: amt, p_method: method, p_paid_on: date, p_request: req.current.key });
    busyRef.current = false; setBusy(false);
    if (r.error) return setErr(clubEventErr(r.error.message));
    req.current = null;
    const d = r.data as { counted: number; debt: number; overpay: number };
    setLast({ counted: num(d.counted), debt: num(d.debt), overpay: num(d.overpay) });
    setAmount(''); setMethod(''); setMsg(tr('Платеж записан.'));
    setPayVer(n => n + 1);
    onChanged();
  };

  return (
    <main className="page ks-still">
      <BackNav onBack={onBack} managed />
      <h1>{p.full_name}</h1>
      <p><Pill tone={recordPill(p).tone} dot>{recordPill(p).label}</Pill> {p.not_in_group && <Pill tone="warning">{tr('Не из группы мероприятия')}</Pill>}</p>
      <p className="muted">{ev.name} · {p.group_name ?? tr('Без группы')}</p>
      <section className="ks-card">
        <p>{tr('Цена:')} <b>{gel(p.price)}</b>{p.individual_price != null ? tr(' (индивидуальная)') : ''}</p>
        {p.gross!=null && <p>{tr('Внесено: {x}',{x:gel(p.gross)})}</p>}
        {num(p.refunded)>0 && <p>{tr('Возвращено: {x}',{x:gel(num(p.refunded))})}</p>}
        <p>{num(p.refunded) > 0 ? tr('Остаток после возвратов: {x}', { x: gel(bal.counted) }) : tr('Засчитано: {x}', { x: gel(bal.counted) })}</p>
        <p>{bal.debt > 0 ? tr('Долг {x}', { x: gel(bal.debt) }) : bal.overpay > 0 ? tr('Переплата {x}', { x: gel(bal.overpay) }) : cancelled ? tr('Запись отменена') : exempt ? tr('Освобожден от оплаты') : tr('Оплачено')}</p>
      </section>
      {msg && <p>{msg}</p>}
      {err && <p className="error">{err}</p>}
      {dialog}
      <div className="ks-btns">
        {cancelled ? <button type="button" className="ks-btn secondary" onClick={() => void restoreRec()}>{tr('Восстановить запись')}</button> : <button type="button" className="ks-btn secondary" onClick={() => void cancelRec()}>{tr('Отменить запись')}</button>}
        <button type="button" className="ks-btn secondary" onClick={() => setPriceOpen(o => !o)}>{tr('Изменить цену')}</button>
        {exempt
          ? <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void undoExempt()}>{tr('Вернуть оплату')}</button>
          : num(p.price) > 0 && <button type="button" className="ks-btn secondary" aria-expanded={exOpen} onClick={() => setExOpen(o => !o)}>{tr('Освободить от оплаты')}</button>}
      </div>
      {exOpen && !exempt && (
        <section className="ks-card">
          {!cancelled && bal.counted > 0 && <p className="muted">{tr('Уже внесено {sum}: после освобождения эта сумма станет переплатой.', { sum: gel(bal.counted) })}</p>}
          {exBlocked && <p className="muted">{tr('У отмененной записи уже есть оплата: освободить ее нельзя.')}</p>}
          <label className="field">{tr('Причина освобождения (обязательно)')}<input value={exReason} maxLength={200} onChange={e => setExReason(e.target.value)} /></label>
          <button type="button" className="ks-btn" disabled={busy || !exemptOk} onClick={doExempt}>{tr('Освободить')}</button>
        </section>
      )}
      {priceOpen && (
        <section className="ks-card">
          <label className="field">{tr('Новая цена, ₾')}<input inputMode="decimal" value={np} placeholder={tr('пусто — цена мероприятия, {x}', { x: gel(p.base_price) })} onChange={e => setNp(e.target.value)} /></label>
          {cancelled && <p className="muted">{tr('Не ниже засчитанного: {x}', { x: gel(bal.counted) })}</p>}
          {!cancelled && priceTxt !== '' && moneyOk(newEff) && newEff < bal.counted && <p className="muted">{tr('Возникнет переплата {x}', { x: gel(bal.counted - newEff) })}</p>}
          <label className="field">{tr('Причина (обязательно)')}<input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
          <button type="button" className="ks-btn" disabled={busy || !priceOk} onClick={() => void savePrice()}>{tr('Сохранить цену')}</button>
        </section>
      )}
      <h2>{tr('Принять оплату')}</h2>
      <section className="ks-card">
        <label className="field">{tr('Сумма, ₾')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label className="field">{tr('Способ')}
          <select value={method} onChange={e => setMethod(e.target.value)}>
            <option value="">{tr('— выберите —')}</option>
            {METHODS.map(m => <option key={m} value={m}>{tr(m)}</option>)}
          </select>
        </label>
        <label className="field">{tr('Дата платежа')}<input type="date" value={date} max={tbilisiToday()} onChange={e => setDate(e.target.value)} /></label>
        {!payable && <p className="muted">{cancelled ? tr('У отмененной записи оплата не принимается.') : tr('Оплаты принимаются в активном и завершенном мероприятии.')}</p>}
        <button type="button" className="ks-btn" disabled={busy || !payOk} onClick={() => void pay()}>{tr('Проверить и записать')}</button>
      </section>
      <h2>{tr('Платежи')}</h2>
      {pays && pays.length > 0 && <button type="button" className="ks-btn secondary" onClick={() => { setPays(null); setLast(null); setPayVer(v => v + 1); onChanged(); }}>{tr('Обновить журнал')}</button>}
      {refundCheckFailed && pays?.some(x => x.op === 'payment') && <p role="alert">{tr('Не удалось проверить доступность возвратов. Обновите журнал.')}</p>}
      {paysErr ? <><p className="error">{tr('Не удалось загрузить платежи: {paysErr}', { paysErr })}</p><button type="button" className="ks-btn secondary" onClick={() => { setPaysErr(null); setPayVer(n => n + 1); }}>{tr('Повторить')}</button></> : !pays ? <Loading rows={1} /> : pays.length === 0 ? <p className="muted">{tr('Платежей пока нет.')}</p> : pays.map(x => <div key={x.id}>
        <p>{x.op==='refund' && <b>{tr('Возврат')} · </b>}{tr('{x} · {x2} · {x3}', { x: fmtDate(x.paid_on), x2: x.method ? tr(x.method) : tr('не указан'), x3: gel(x.amount) })}</p>
        {x.op==='payment' && <EventRefund event={ev.id} player={p.player_id} name={p.full_name} eventName={ev.name} source={x} cashReady={cashReady}
          limit={Math.round((num(x.amount)+pays.filter(r=>r.op==='refund' && r.cancels===x.id).reduce((a,r)=>a+num(r.amount),0))*100)/100}
          onDone={note=>{setPays(null);setLast(null);setMsg(note);setPayVer(v=>v+1);onChanged();}}/>}
      </div>)}
    </main>
  );
}

// «Не записались» (docs/CLUB_EVENTS_MISSING_EXEMPT_ACCEPTANCE.md, Н1–Н10): игроки «Занимается» из охвата выбранных мероприятий без активной записи ни в одном из них.
// Считается на экране из данных, которые администратор и так читает: список мероприятий, игроки, активные записи каждого выбранного мероприятия.
function MissingList({ preset, onBack }: { preset: string | null; onBack: () => void }) {
  const [events, setEvents] = useState<ClubEvent[] | null>(cache.rows);
  const [players, setPlayers] = useState<RosterPlayer[] | null>(null);
  const [groups, setGroups] = useState<Group[] | null>(groupsCache);
  const [sel, setSel] = useState<string[]>(preset ? [preset] : []);
  const [regs, setRegs] = useState<Map<string, string[]>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    void Promise.all([
      supabase.rpc('club_event_list'),
      supabase.from('players').select('id, full_name, group_id').eq('status', 'active').order('full_name'),
      supabase.from('groups').select('id, name').order('name'),
    ]).then(([e, pl, g]: { data: unknown; error: { message: string } | null }[]) => {
      const bad = e.error ?? pl.error ?? g.error;
      if (bad) return setError(clubEventErr(bad.message));
      cache.rows = (e.data ?? []) as ClubEvent[];
      groupsCache = (g.data ?? []) as Group[];
      setEvents(cache.rows);
      setPlayers((pl.data ?? []) as RosterPlayer[]);
      setGroups(groupsCache);
    });
  }, [reload]);

  // Активные записи выбранных мероприятий; ответ устаревшего выбора не подменяет текущий (Н9)
  useEffect(() => {
    const mine = ++seq.current;
    if (sel.length === 0) return setRegs(new Map());
    void Promise.all(sel.map(id => supabase.rpc('club_event_participants_list', { p_event: id, p_status: 'active' }))).then((rs: { data: unknown; error: { message: string } | null }[]) => {
      if (mine !== seq.current) return;
      const bad = rs.find(r => r.error);
      if (bad?.error) return setError(clubEventErr(bad.error.message));
      setRegs(new Map(sel.map((id, i) => [id, ((rs[i].data ?? []) as Participant[]).filter(p => p.status === 'active').map(p => p.player_id)])));
    });
  }, [sel, reload]);

  const back = <BackNav onBack={onBack} managed />;
  if (error) return <Failure title={tr('Не удалось загрузить список')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={back} />;

  const choices = (events ?? []).filter(e => e.status !== 'cancelled');
  const chosen = choices.filter(e => sel.includes(e.id));
  const ready = Boolean(players && groups) && chosen.length > 0 && chosen.every(e => regs.has(e.id));
  const registered = new Set(chosen.flatMap(e => regs.get(e.id) ?? []));
  const res = ready ? missingPlayers(chosen, players!, registered) : null;
  const gname = new Map((groups ?? []).map(g => [g.id, g.name]));
  const rows = (res?.missing ?? []).map(p => ({ ...p, group_name: p.group_id ? gname.get(p.group_id) ?? null : null }));
  const byGroup = new Map<string, typeof rows>();
  rows.forEach(r => { const k = r.group_name ?? tr('Без группы'); byGroup.set(k, [...(byGroup.get(k) ?? []), r]); });
  const blocks = [...byGroup.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ru'));
  const text = namesByGroupText(rows);
  const toggle = (id: string) => { setCopied(false); setSel(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id])); };
  const copy = () => {
    setCopyFailed(false);
    if (!navigator.clipboard?.writeText) return setCopyFailed(true);
    void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopyFailed(true));
  };
  const scope = res ? (res.clubWide ? tr('Весь клуб') : res.groupIds.map(id => gname.get(id) ?? '').filter(Boolean).sort((a, b) => a.localeCompare(b, 'ru')).join(', ')) : '';

  return (
    <main className="page ks-still">
      {back}
      <h1>{tr('Не записались')}</h1>
      <p className="muted">{tr('Игроки «Занимается», у которых нет записи ни на одно из выбранных мероприятий.')}</p>
      <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
        <legend className="muted" style={{ fontSize: 13 }}>{tr('Мероприятия')}</legend>
        {!events && <div className="ks-skel" role="status" aria-label={tr('Загрузка')} style={{ height: 44 }} />}
        {events && choices.length === 0 && <p className="muted">{tr('Мероприятий пока нет')}</p>}
        {choices.map(e => (
          <label key={e.id} className="ks-check">
            <input type="checkbox" checked={sel.includes(e.id)} onChange={() => toggle(e.id)} />
            <span>{`${e.name} · ${whenText(e.starts_on, e.starts_time)}`}</span>
          </label>
        ))}
      </fieldset>
      {chosen.length === 0 ? <p className="muted">{tr('Выберите одно или несколько мероприятий.')}</p> : !res ? <div role="status" aria-label={tr('Загрузка')}><SkeletonRows count={3} /></div> : (
        <>
          <p className="muted">{tr('Кого проверяем: {scope}', { scope: scope || tr('группы не найдены') })}</p>
          <h2>{tr('Не записаны: {n} из {total}', { n: res.missing.length, total: res.inScope.length })}</h2>
          {res.missing.length === 0 ? <EmptyState icon="users" title={tr('Записались все')} /> : blocks.map(([g, list]) => (
            <section key={g}>
              <h3>{`${g} · ${list.length}`}</h3>
              {list.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} />)}
            </section>
          ))}
          {copyFailed && <p className="error" role="alert">{tr('Не удалось скопировать. Выделите текст и скопируйте вручную.')}</p>}
          {res.missing.length > 0 && (
            <>
              <div style={{ margin: '10px 0' }}><ExpandableTextarea label={tr('Список')} readOnly hideLabel rows={Math.min(20, text.split('\n').length + 1)} value={text} /></div>
              <button type="button" className="ks-btn" onClick={copy}>{copied && !copyFailed ? tr('Скопировано') : tr('Скопировать')}</button>
            </>
          )}
        </>
      )}
    </main>
  );
}
