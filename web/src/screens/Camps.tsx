import { currencySign } from '../lib/currency';
import { CampDiary, DiaryLinks } from './CampDiary';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { SectionTabs } from '../ui/SectionTabs';
import { useGroupOrder } from '../lib/groupOrder';
import { retryUnavailable } from '../lib/paymentRetry';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { useEffect, useState } from 'react';
import { useDirtyGuard, useDirtySignature } from '../nav';
import { coachError, fmtDate, playerTeam, today } from '../lib/coach';
import { seasonStart } from '../lib/seasonStats';
import { campAttention, netPaid } from '../lib/campAttention';
import { firstRegistered, registeredLabel, registeredMs, sortByRegistered, type RegEvent, type RegOrder } from '../lib/campRegistered';
import { supabase } from '../lib/supabase';
import { campPay, campPaymentDuplicateNote, campPaymentError } from '../lib/campPay';
import { DUPLICATE_REFUND_NOTE, REUSED_REFUND_NOTE, refundAmountError, validRefundAmount, refundCamp } from '../lib/campRefund';
import { EmptyState, ListRow, Pill, SearchInput, Segmented, SwitchRow } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { BackNav } from '../ui/nav';
import { useNav, useNavState } from '../nav';
import { CampApplications, CampBroadcasts, CampDocuments, CampSettings, campErr } from './CampSelfSignup';
import { useIsOwner } from '../lib/ownerAccess';
import { Failure, Loading } from './Message';
import OwnerBudget from './OwnerBudget';
import { tr } from '../i18n';

interface Camp { id: string; club_id?: string; name: string; location: string | null; starts_on: string; ends_on: string; booking_fee: number; booking_deadline: string | null; full_payment_deadline: string | null; active: boolean; capacity: number | null; slug: string | null }
interface Tariff { id: string; name: string; price: number; active: boolean }
interface Pay { id: string; amount: number; paid_on: string; kind: 'booking' | 'payment' | 'refund'; method: string | null; comment: string | null; legacy_ref?: string | null }
interface JerseyRow { jersey_number: number | null; jersey_team: string | null; jersey_season_start: string | null }
interface Part {
  id: string; registered_on?: string | null; regAt?: string; player_id: string | null; guest_name: string | null; guest_contact: string | null; tariff_id: string | null; amount: number; tshirt_size: string | null; comment: string | null; status: 'registered' | 'declined' | 'cancelled';
  players: { full_name: string; groups: { name: string } | null; player_profiles?: JerseyRow | JerseyRow[] | null } | null; camp_tariffs: { name: string } | null; camp_payments: Pay[];
}

const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
const num = (s: string) => Number(s.replace(',', '.'));
const KIND: Record<Pay['kind'], string> = { booking: tr('Бронь'), payment: tr('Оплата'), refund: tr('Возврат') };
const errText = (m: string) =>
  m.includes('camp full') ? tr('На сборе нет свободных мест.') : m.includes('capacity below registered') ? tr('Лимит не может быть меньше числа подтвержденных участников.') : m.includes('already registered') ? tr('Уже записан на этот сбор.') : m.includes('not a guest') ? tr('Имя и контакт правятся только у гостя.') : m.includes('already cancelled') ? tr('Этот платеж уже отменен.') : m.includes('not cancellable') ? tr('Этот платеж отменить нельзя.') : m.includes('paid below zero') ? tr('Отмена увела бы оплату ниже нуля.') :
  m.includes('bad dates') ? tr('Дата конца раньше даты начала.') : m.includes('bad amount') ? tr('Сумма указана неверно.') : m.includes('amount below paid') ? tr('Сумма участника не может быть меньше уже оплаченного.') : m.includes('name required') ? tr('Введите название.') : m.includes('tariff not found') ? tr('Выберите действующий тариф.') :
  m.includes('not registered') ? tr('Запись не активна: платеж не принимается.') : m.includes('duplicate payment') ? tr('Такой платеж только что внесен.') : m.includes('cancelled by parent') ? tr('Участник отменил запись. Откройте список заново.') :
  m === retryUnavailable ? retryUnavailable :
  m.includes('bad method') ? tr('Выберите способ возврата: наличные или перевод.') :
  m.includes('request id reused') ? REUSED_REFUND_NOTE :
  m.includes('Could not find the function') || m.includes('camp_') ? tr('Модуль еще не установлен в базе (миграция 0037).') : campErr(m);
// Действующий номер: команда текущей группы и текущий сезон (как в карточке игрока); иначе номера нет.
function jerseyOf(p: Part): number | null {
  const raw = p.players?.player_profiles;
  const j = Array.isArray(raw) ? raw[0] : raw;
  if (!j || j.jersey_number === null || j.jersey_number === undefined) return null;
  return j.jersey_team === playerTeam(p.players?.groups?.name) && j.jersey_season_start === seasonStart(today()) ? j.jersey_number : null;
}
// Колонки участника; профиль с номером футболки отдельно: если его чтение не удалось, список все равно грузится без номеров (Н1.6).
const partCols = (withProfile: boolean) => `id, player_id, guest_name, guest_contact, tariff_id, amount, tshirt_size, comment, status, registered_on, players(full_name, groups(name)${withProfile ? ', player_profiles(jersey_number, jersey_team, jersey_season_start)' : ''}), camp_tariffs(name), camp_payments(id, amount, paid_on, kind, method, comment, legacy_ref)`;
const nameOf = (p: Pick<Part, 'players' | 'guest_name'>) => p.players?.full_name ?? p.guest_name ?? tr('Участник');
const participantTitle = (p: Part) => {
  const jersey = p.player_id ? jerseyOf(p) : null;
  return jersey === null ? nameOf(p) : `${nameOf(p)} · №${jersey}`;
};
const groupOf = (p: Pick<Part, 'players' | 'player_id'>) => (p.player_id ? p.players?.groups?.name ?? tr('Без группы') : tr('Гости'));
const regText = (p: Pick<Part, 'regAt' | 'registered_on'>) => registeredLabel(p.regAt, p.registered_on);
const regMs = (p: Pick<Part, 'regAt' | 'registered_on'>) => registeredMs(p.regAt, p.registered_on);
const paidOf = (p: Part) => p.camp_payments.reduce((s, x) => s + Number(x.amount), 0);

// Сборы для администратора (миграция 0037): сборы, тарифы, участники, платежи, список для отправки.
export default function Camps() {
  const [camps, setCamps] = useState<Camp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // Сбор, форма сбора, запись участника и участник — записи стека раздела; список остается под ними
  const nav = useNav();

  useEffect(() => {
    void supabase.from('camps').select('id, club_id, name, location, starts_on, ends_on, booking_fee, booking_deadline, full_payment_deadline, active, capacity, slug').order('starts_on', { ascending: false }).limit(60).then(r => {
      if (r.error) return setError(errText(r.error.message));
      setCamps(((r.data ?? []) as Camp[]).map(c => ({ ...c, booking_fee: Number(c.booking_fee) })));
    });
  }, [reload]);

  const done = () => { setCamps(null); setReload(n => n + 1); };
  if (nav.top.screen === 'diary.staff' && nav.top.params.id) return <CampDiary key={nav.top.params.id} cid={nav.top.params.id} />;
  if (error) return <Failure title={tr('Не удалось загрузить сборы')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (nav.top.screen === 'camp.form') {
    const editing = camps?.find(c => c.id === nav.top.params.id);
    if (!nav.top.params.id || editing) return <CampForm camp={editing ?? null} onBack={() => nav.back()} onDone={() => { nav.back(); done(); }} />;
  }
  const campIndex = nav.entries.findIndex(e => e.screen === 'camp');
  const open = campIndex >= 0 ? camps?.find(c => c.id === nav.entries[campIndex].params.id) : undefined;
  if (open) return <CampView camp={open} campIndex={campIndex} onBack={() => { nav.back(); done(); }} onEdit={() => nav.push('camp.form', { id: open.id })} onPatched={p => setCamps(cs => (cs ? cs.map(c => (c.id === open.id ? { ...c, ...p } : c)) : cs))} />;
  return (
    <main className="page">
      <h1>{tr('Сборы')}</h1>
      <DiaryLinks reserve />
      <button type="button" className="ks-btn" onClick={() => nav.push('camp.form')}>{tr('Новый сбор')}</button>
      {!camps ? <Loading /> : camps.length === 0 ? <EmptyState icon="users" title={tr('Сборов нет')} text={tr('Создайте сбор кнопкой выше.')} /> : camps.map(c => (
        <ListRow key={c.id} avatar={tr('Сбор')} title={c.name} sub={[`${fmtDate(c.starts_on)} — ${fmtDate(c.ends_on)}`, c.location ?? tr('место не указано')]} end={c.active ? undefined : <Pill>{tr('Архив')}</Pill>} onClick={() => nav.push('camp', { id: c.id })} />
      ))}
    </main>
  );
}

function CampForm({ camp, onBack, onDone }: { camp: Camp | null; onBack: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: camp?.name ?? '', loc: camp?.location ?? '', d1: camp?.starts_on ?? today(), d2: camp?.ends_on ?? today(), fee: String(camp?.booking_fee ?? 0), feeBy: camp?.booking_deadline ?? '', payBy: camp?.full_payment_deadline ?? '', act: camp?.active ?? true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useDirtySignature(JSON.stringify(f)); // правки считаются от открытого значения
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await supabase.rpc('camp_save', { cid: camp?.id ?? null, nm: f.name, loc: f.loc, d1: f.d1, d2: f.d2, fee: num(f.fee), fee_by: f.feeBy || null, pay_by: f.payBy || null, act: f.act });
    setBusy(false);
    if (r.error) return setErr(errText(r.error.message));
    onDone();
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{camp ? tr('Данные сбора') : tr('Новый сбор')}</h1>
      <label className="field">{tr('Название')}<input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} /></label>
      <label className="field">{tr('Место')}<input value={f.loc} maxLength={80} onChange={e => setF({ ...f, loc: e.target.value })} /></label>
      <div className="two">
        <label className="field">{tr('С')}<input type="date" value={f.d1} onChange={e => setF({ ...f, d1: e.target.value })} /></label>
        <label className="field">{tr('По')}<input type="date" value={f.d2} min={f.d1} onChange={e => setF({ ...f, d2: e.target.value })} /></label>
      </div>
      <label className="field">{tr('Бронь, ₾')}<input inputMode="decimal" value={f.fee} onChange={e => setF({ ...f, fee: e.target.value })} /></label>
      <div className="two">
        <label className="field">{tr('Бронь до')}<input type="date" value={f.feeBy} onChange={e => setF({ ...f, feeBy: e.target.value })} /></label>
        <label className="field">{tr('Оплата до')}<input type="date" value={f.payBy} onChange={e => setF({ ...f, payBy: e.target.value })} /></label>
      </div>
      <div style={{ marginTop: 12 }}><SwitchRow id="act" label={tr('Сбор активен')} checked={f.act} onChange={v => setF({ ...f, act: v })} /></div>
      {err && <p className="error">{err}</p>}
      <button type="button" className="ks-btn" disabled={busy || !f.name.trim() || Number.isNaN(num(f.fee))} onClick={() => void save()}>{tr('Сохранить')}</button>
    </main>
  );
}

type Tab = 'people' | 'apps' | 'tariffs' | 'settings' | 'docs' | 'broadcasts' | 'list' | 'budget';

function CampView({ camp, campIndex, onBack, onEdit, onPatched }: { camp: Camp; campIndex: number; onBack: () => void; onEdit: () => void; onPatched: (p: Partial<Camp>) => void }) {
  const { groupByGroupName } = useGroupOrder();
  const nav = useNav();
  const owner = useIsOwner(); // вкладка «Бюджет» (#269, шаг 4а): только если сервер подтвердил роль владельца
  const [tab, setTab] = useNavState<Tab>('camp.tab', 'people', { entry: campIndex, persist: { kind: 'enum', values: ['people', 'apps', 'tariffs', 'settings', 'docs', 'broadcasts', 'list', 'budget'] } });
  const [parts, setParts] = useState<Part[] | null>(null);
  const [order, setOrder] = useState<RegOrder>('group');
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    void (async () => {
      const t = await supabase.from('camp_tariffs').select('id, name, price, active').eq('camp_id', camp.id).order('name');
      if (t.error) return setError(errText(t.error.message));
      setTariffs(((t.data ?? []) as Tariff[]).map(x => ({ ...x, price: Number(x.price) })));
      const load = (withProfile: boolean) => supabase.from('camp_participants').select(partCols(withProfile)).eq('camp_id', camp.id).limit(500);
      let r = await load(true);
      if (r.error) r = await load(false);
      if (r.error) return setError(errText(r.error.message));
      // Момент записи из журнала (#989, Д1/Д3/Д5): только события создания; ошибка журнала оставляет даты registered_on
      // Журнал читается только по загруженным участникам, частями по 100 id (длина адреса), чтобы история сбора не вытесняла их события
      const ids = ((r.data ?? []) as unknown as { id: string }[]).map(p => p.id);
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
      const evs = await Promise.all(chunks.map(c => supabase.from('camp_participant_events').select('participant_id, at').eq('camp_id', camp.id).is('from_status', null).in('participant_id', c).order('at').limit(1000)));
      const regAt = firstRegistered(evs.flatMap(ev => (ev.error ? [] : ((ev.data ?? []) as RegEvent[]))));
      setParts(((r.data ?? []) as unknown as Part[]).map(p => ({ ...p, amount: Number(p.amount), regAt: regAt.get(p.id) })).sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'ru')));
    })();
  }, [camp.id, reload]);

  const refresh = () => { setParts(null); setReload(n => n + 1); };
  if (error) return <Failure title={tr('Не удалось загрузить сбор')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (nav.top.screen === 'camp.add') return <AddPart camp={camp} tariffs={tariffs.filter(t => t.active)} taken={new Set((parts ?? []).filter(p => p.status === 'registered' && p.player_id).map(p => p.player_id as string))} onBack={() => nav.back()} onDone={() => { nav.back(); refresh(); }} />;
  const open = nav.top.screen === 'camp.part' ? parts?.find(p => p.id === nav.top.params.id) : undefined;
  if (open) return <PartView part={open} camp={camp} tariffs={tariffs} others={(parts ?? []).filter(x => x.status === 'registered' && x.id !== open.id).map(x => ({ id: x.id, name: nameOf(x) }))} onBack={() => { nav.back(); refresh(); }} />;

  const reg = (parts ?? []).filter(p => p.status === 'registered');
  const owed = reg.reduce((s, p) => s + p.amount, 0);
  const paid = reg.reduce((s, p) => s + paidOf(p), 0);
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{camp.name}</h1>
      <p className="muted">{fmtDate(camp.starts_on)} — {fmtDate(camp.ends_on)}{camp.location ? ` · ${camp.location}` : ''}{camp.booking_fee ? tr(' · бронь {x}', { x: gel(camp.booking_fee) }) : ''}</p>
      <button type="button" className="ks-btn secondary" onClick={onEdit}>{tr('Данные сбора')}</button>
      <div style={{ height: 10 }} />
      <SectionTabs label={tr('Раздел')} value={tab} onChange={setTab} items={[{ value: 'people', label: tr('Участники') }, { value: 'apps', label: tr('Заявки') }, { value: 'tariffs', label: tr('Тарифы') }, { value: 'settings', label: tr('Настройки') }, { value: 'docs', label: tr('Документы') }, { value: 'broadcasts', label: tr('Рассылки') }, { value: 'list', label: tr('Список') }, ...(owner ? [{ value: 'budget' as Tab, label: tr('Бюджет') }] : [])]}>
      {tab === 'budget' && owner ? <OwnerBudget kind="camp" id={camp.id} /> : tab === 'apps' ? <CampApplications camp={camp} /> : tab === 'settings' ? <CampSettings camp={camp} onPatched={onPatched} /> : tab === 'docs' ? <CampDocuments camp={camp} /> : tab === 'broadcasts' ? <CampBroadcasts camp={camp} /> : tab === 'tariffs' ? <Tariffs camp={camp} tariffs={tariffs} onChanged={refresh} /> : !parts ? <Loading /> : tab === 'list' ? <ListText parts={reg} /> : (
        <>
          <p className="muted" style={{ margin: '10px 0' }}>{tr('Записано: {regN} · оплачено {x} из {x2}', { regN: reg.length, x: gel(paid), x2: gel(owed) })}</p>
          <button type="button" className="ks-btn" onClick={() => nav.push('camp.add')} disabled={tariffs.filter(t => t.active).length === 0}>{tariffs.some(t => t.active) ? tr('Записать игрока') : tr('Сначала добавьте тариф')}</button>
          <Attention camp={camp} parts={parts} onOpen={id => nav.push('camp.part', { id })} />
          {parts.length > 1 && <Segmented mode="filter" label={tr('Порядок')} value={order} wrap onChange={setOrder} items={[{ value: 'group', label: tr('По группам') }, { value: 'new', label: tr('Сначала новые') }, { value: 'old', label: tr('Сначала старые') }]} />}
          {parts.length === 0 ? <EmptyState icon="users" title={tr('Пока никого')} /> : order !== 'group' ? (
            <div className="ks-group ks-group-spaced">
              {sortByRegistered(parts, order, regMs, nameOf).map(p => (
                <ListRow key={p.id} endInline avatar={nameOf(p)} title={participantTitle(p)} sub={[p.camp_tariffs?.name ?? tr('без тарифа'), p.status === 'declined' ? tr('отказ') : p.status === 'cancelled' ? tr('отменил родитель') : p.player_id ? p.players?.groups?.name ?? tr('без группы') : tr('гость'), ...(regText(p) ? [regText(p) as string] : [])]}
                  end={p.status !== 'registered' && netPaid(p) > 0 ? <Pill tone="danger" dot>{tr('Возврат {x}', { x: gel(netPaid(p)) })}</Pill> : p.status === 'declined' ? <Pill>{tr('Отказ')}</Pill> : p.status === 'cancelled' ? <Pill>{tr('Отмена')}</Pill> : <Pill tone={paidOf(p) >= p.amount ? 'success' : 'danger'} dot>{paidOf(p) >= p.amount ? tr('Оплачен') : tr('{x} из {x2}', { x: gel(paidOf(p)), x2: gel(p.amount) })}</Pill>} onClick={() => nav.push('camp.part', { id: p.id })} />
              ))}
            </div>
          ) : groupByGroupName(parts, groupOf).map(([group, items]) => (
            <details className="ks-group ks-group-spaced" key={group}>
              <summary><div className="ks-line"><b>{group}</b><span className="muted">{tr('{itemsN} уч.', { itemsN: items.length })}</span></div></summary>
              {items.map(p => (
                <ListRow key={p.id} endInline avatar={nameOf(p)} title={participantTitle(p)} sub={[p.camp_tariffs?.name ?? tr('без тарифа'), p.status === 'declined' ? tr('отказ') : p.status === 'cancelled' ? tr('отменил родитель') : p.player_id ? p.players?.groups?.name ?? tr('без группы') : tr('гость'), ...(regText(p) ? [regText(p) as string] : [])]}
                  end={p.status !== 'registered' && netPaid(p) > 0 ? <Pill tone="danger" dot>{tr('Возврат {x}', { x: gel(netPaid(p)) })}</Pill> : p.status === 'declined' ? <Pill>{tr('Отказ')}</Pill> : p.status === 'cancelled' ? <Pill>{tr('Отмена')}</Pill> : <Pill tone={paidOf(p) >= p.amount ? 'success' : 'danger'} dot>{paidOf(p) >= p.amount ? tr('Оплачен') : tr('{x} из {x2}', { x: gel(paidOf(p)), x2: gel(p.amount) })}</Pill>} onClick={() => nav.push('camp.part', { id: p.id })} />
              ))}
            </details>
          ))}
        </>
      )}
      </SectionTabs>
    </main>
  );
}

interface RepriceResult { old_price: number; new_price: number; updated: number; overpaid: number; manual: number }

// Что требует действия администратора (условия 66-67): только показ, ничего не меняет и не уведомляет
function Attention({ camp, parts, onOpen }: { camp: Camp; parts: Part[]; onOpen: (id: string) => void }) {
  const { refunds, noBooking, fee } = campAttention(camp, parts);
  if (refunds.length === 0 && noBooking.length === 0) return null;
  return (
    <section aria-label={tr('Требует внимания')} className="ks-card" style={{ margin: '10px 0' }}>
      <b>{tr('Требует внимания')}</b>
      {refunds.length > 0 && (
        <>
          <p className="muted" style={{ margin: '8px 0 0' }}>{tr('Возврат не оформлен')}</p>
          {refunds.map(p => <ListRow key={p.id} title={nameOf(p)} sub={[tr('{x} · внесено {x2}', { x: p.status === 'cancelled' ? tr('отменил родитель') : tr('отказ'), x2: gel(p.paid) })]} onClick={() => onOpen(p.id)} />)}
        </>
      )}
      {noBooking.length > 0 && (
        <>
          <p className="muted" style={{ margin: '8px 0 0' }}>{tr('Нет брони после срока')}</p>
          {noBooking.map(p => <ListRow key={p.id} title={nameOf(p)} sub={[tr('внесено {x} из {x2} · срок брони {x3}', { x: gel(p.paid), x2: gel(fee), x3: fmtDate(camp.booking_deadline as string) })]} onClick={() => onOpen(p.id)} />)}
        </>
      )}
    </section>
  );
}

function Tariffs({ camp, tariffs, onChanged }: { camp: Camp; tariffs: Tariff[]; onChanged: () => void }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { ask, dialog } = useConfirm();
  const save = async (nm: string, pr: number, act: boolean) => {
    if (busy) return;
    setMsg(null);
    setInfo(null);
    setBusy(true);
    try {
      // Смена цены существующего тарифа пересчитывает записанных (условия 15-19, docs/CAMP_TARIFF_REPRICE_ACCEPTANCE.md): сначала предпросмотр.
      const existing = tariffs.find(t => t.name === nm.trim());
      if (existing && Number(existing.price) !== pr) {
        const pv = await supabase.rpc('camp_tariff_reprice_preview', { cid: camp.id, nm, pr });
        if (pv.error) return setMsg(errText(pv.error.message));
        const c = pv.data as RepriceResult | null;
        if (c && c.updated + c.overpaid + c.manual > 0) {
          const ok = await ask({
            title: tr('Изменить цену тарифа?'),
            lines: [[tr('Тариф'), nm.trim()], [tr('Цена'), `${gel(Number(existing.price))} → ${gel(pr)}`], [tr('Получат новую сумму'), String(c.updated)], [tr('Внесено больше новой цены (нужен возврат)'), String(c.overpaid)], [tr('Ручная сумма, не изменится'), String(c.manual)]],
            note: tr('Платежи не меняются. Суммы записанных, равные старой цене, станут новой ценой.'),
            confirmLabel: tr('Сохранить'),
          });
          if (!ok) return;
        }
      }
      const r = await supabase.rpc('camp_tariff_save', { cid: camp.id, nm, pr, act });
      if (r.error) return setMsg(errText(r.error.message));
      const c = r.data as RepriceResult | null;
      if (c && Number(c.old_price) !== Number(c.new_price)) setInfo(tr('Пересчитано записей: {updated}; нужен возврат: {overpaid}; ручные суммы не менялись: {manual}.', { updated: c.updated, overpaid: c.overpaid, manual: c.manual }));
      setName('');
      setPrice('');
      onChanged();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p className="muted" style={{ margin: '10px 0' }}>{tr('Тариф не удаляется: его можно снять с «активен».')}</p>
      {tariffs.map(t => (
        <ListRow key={t.id} title={t.name} sub={[t.active ? tr('активен') : tr('не активен')]} end={<span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><b>{gel(t.price)}</b><button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} onClick={() => void save(t.name, t.price, !t.active)}>{t.active ? tr('Снять') : tr('Вернуть')}</button></span>} onClick={() => { setName(t.name); setPrice(String(t.price)); }} />
      ))}
      <h3>{tr('Тариф и цена')}</h3>
      <label className="field">{tr('Название')}<input value={name} maxLength={60} onChange={e => setName(e.target.value)} /></label>
      <label className="field">{tr('Цена, ₾')}<input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></label>
      {msg && <p className="error">{msg}</p>}
      {info && <p className="muted" role="status">{info}</p>}
      <button type="button" className="ks-btn" disabled={busy || !name.trim() || price.trim() === '' || Number.isNaN(num(price))} onClick={() => void save(name, num(price), true)}>{tr('Сохранить тариф')}</button>
      {dialog}
    </>
  );
}

function ListText({ parts }: { parts: Part[] }) {
  const [copied, setCopied] = useState(false);
  const key = (g: string | undefined) => (g ?? tr('Без группы')).replace(/-[A-Za-zА-Яа-я]$/, '');
  const gk = (p: Part) => (p.player_id ? key(p.players?.groups?.name) : tr('Гости'));
  const groups = new Map<string, string[]>();
  parts.forEach(p => groups.set(gk(p), [...(groups.get(gk(p)) ?? []), `${nameOf(p)} — ${jerseyOf(p) !== null ? `№${jerseyOf(p)}` : '№ —'}`]));
  const text = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ru')).map(([g, names]) => `${g}\n${names.sort((a, b) => a.localeCompare(b, 'ru')).map((n, i) => `${i + 1} — ${n}`).join('\n')}`).join('\n\n');
  return (
    <>
      <p className="muted" style={{ margin: '10px 0' }}>{tr('Записавшиеся по группам (U7-A и U7-B объединены). Скопируйте и отправьте.')}</p>
      <div style={{ marginBottom: 10 }}><ExpandableTextarea label={tr('Список')} readOnly hideLabel rows={Math.min(20, text.split('\n').length + 1)} value={text || tr('Пока никого')} /></div>
      <button type="button" className="ks-btn" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}>{copied ? tr('Скопировано') : tr('Скопировать')}</button>
    </>
  );
}

function AddPart({ camp, tariffs, taken, onBack, onDone }: { camp: Camp; tariffs: Tariff[]; taken: Set<string>; onBack: () => void; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; full_name: string }[]>([]);
  const [player, setPlayer] = useState<{ id: string; full_name: string } | null>(null);
  const [who, setWho] = useState<'player' | 'guest'>('player');
  const [guestName, setGuestName] = useState('');
  const [guestContact, setGuestContact] = useState('');
  const [tid, setTid] = useState(tariffs[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [size, setSize] = useState('');
  const [cmt, setCmt] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useDirtyGuard(player !== null || guestName.trim() !== '' || guestContact.trim() !== '' || amount.trim() !== '' || size.trim() !== '' || cmt.trim() !== '');
  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    let live = true; // ответ на прежний запрос не показываем
    const t = setTimeout(() => {
      void supabase.from('players').select('id, full_name').ilike('full_name', `%${q.trim()}%`).order('full_name').limit(8).then(r => {
        if (live && !r.error) setFound(((r.data ?? []) as { id: string; full_name: string }[]).filter(p => !taken.has(p.id)));
      });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, taken]);
  const save = async () => {
    if (who === 'player' && !player) return;
    setBusy(true);
    setErr(null);
    const amt = amount.trim() === '' ? null : num(amount);
    const r = who === 'guest'
      ? await supabase.rpc('camp_register_guest', { cid: camp.id, nm: guestName, contact: guestContact, tid, amt, tshirt: size, cmt })
      : await supabase.rpc('camp_register', { cid: camp.id, p: (player as { id: string }).id, tid, amt, tshirt: size, cmt });
    setBusy(false);
    if (r.error) return setErr(errText(r.error.message));
    onDone();
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Записать на сбор')}</h1>
      <Segmented mode="filter" label={tr('Кого записать')} value={who} onChange={setWho} items={[{ value: 'player', label: tr('Игрок клуба') }, { value: 'guest', label: tr('Гость') }]} />
      {who === 'guest' ? (
        <>
          <p className="muted" style={{ margin: '10px 0' }}>{tr('Гость не заводится как игрок клуба: достаточно имени и контакта.')}</p>
          <label className="field">{tr('Имя гостя')}<input value={guestName} maxLength={80} onChange={e => setGuestName(e.target.value)} /></label>
          <label className="field">{tr('Контакт (телефон или Telegram)')}<input value={guestContact} maxLength={80} onChange={e => setGuestContact(e.target.value)} /></label>
        </>
      ) : player ? <ListRow avatar={player.full_name} title={player.full_name} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} onClick={() => setPlayer(null)}>{tr('Сменить')}</button>} /> : (
        <>
          <SearchInput label={tr('Найти игрока')} placeholder={tr('Фамилия или имя (от 2 букв)')} value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
          {found.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} onClick={() => setPlayer(p)} />)}
        </>
      )}
      <label className="field">{tr('Тариф')}<select value={tid} onChange={e => setTid(e.target.value)}>{tariffs.map(t => <option key={t.id} value={t.id}>{t.name} — {gel(t.price)}</option>)}</select></label>
      <label className="field">{tr('Сумма, ₾ (если не по тарифу; иначе пусто)')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field">{tr('Размер футболки')}<input value={size} maxLength={20} onChange={e => setSize(e.target.value)} /></label>
      <label className="field">{tr('Комментарий')}<input value={cmt} maxLength={120} onChange={e => setCmt(e.target.value)} /></label>
      {err && <p className="error">{err}</p>}
      <button type="button" className="ks-btn" disabled={busy || (who === 'player' ? !player : !guestName.trim()) || !tid || (amount.trim() !== '' && Number.isNaN(num(amount)))} onClick={() => void save()}>{tr('Записать')}</button>
    </main>
  );
}

function PartView({ part, camp, tariffs, others, onBack }: { part: Part; camp: Camp; tariffs: Tariff[]; others: { id: string; name: string }[]; onBack: () => void }) {
  const [p, setP] = useState(part);
  const [tid, setTid] = useState(part.tariff_id ?? '');
  const [amount, setAmount] = useState(String(part.amount));
  const [size, setSize] = useState(part.tshirt_size ?? '');
  const [cmt, setCmt] = useState(part.comment ?? '');
  const [gName, setGName] = useState(part.guest_name ?? '');
  const [gContact, setGContact] = useState(part.guest_contact ?? '');
  const [payAmount, setPayAmount] = useState('');
  const [kind, setKind] = useState<'booking' | 'payment'>(camp.booking_fee > 0 && part.camp_payments.length === 0 ? 'booking' : 'payment');
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundDate, setRefundDate] = useState(today());
  const [refundNote, setRefundNote] = useState('');
  const [refundMethod, setRefundMethod] = useState('');
  const [newPid, setNewPid] = useState('');
  const [replaceNote, setReplaceNote] = useState('');

  const { ask, dialog } = useConfirm();

  const recordPay = async () => {
    const ok = await ask({
      title: tr('Записать платеж?'),
      lines: [[p.player_id ? tr('Игрок') : tr('Гость'), nameOf(p)], [tr('Кемп'), camp.name], [tr('Сумма'), gel(num(payAmount))], [tr('Вид'), KIND[kind]], [tr('Способ'), tr(method)], [tr('Дата'), fmtDate(date)]],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: tr('Записать'),
    });
    if (!ok) return;
    const saved = await run('pay', () => campPay({ pid: p.id, amt: num(payAmount), k: kind, d: date, mth: method, cmt: null }), tr('Платеж записан.'));
    if (saved) setPayAmount('');
  };

  const refund = async () => {
    const amt = num(refundAmount);
    if (!validRefundAmount(amt)) return setMsg({ ok: false, text: refundAmountError() });
    const ok = await ask({
      title: tr('Оформить возврат?'),
      lines: [[p.player_id ? tr('Игрок') : tr('Гость'), nameOf(p)], [tr('Сбор'), camp.name], [tr('Сумма'), gel(amt)], [tr('Способ'), tr(refundMethod)], [tr('Дата'), fmtDate(refundDate)]],
      note: tr('Возврат записывается суммой с минусом и не удаляется. Деньги возвращаются вручную.'),
      confirmLabel: tr('Вернуть деньги'),
      danger: true,
    });
    if (!ok) return;
    const saved = await run('refund', () => refundCamp({ pid: p.id, amt, d: refundDate, cmt: refundNote.trim() || null, mth: refundMethod }), tr('Возврат записан.'));
    if (saved) { setRefundAmount(''); setRefundNote(''); setRefundMethod(''); }
  };
  const replace = async () => {
    const who = others.find(o => o.id === newPid);
    const ok = await ask({
      title: tr('Оформить замену?'),
      lines: [[tr('Отменил'), nameOf(p)], [tr('Занял место'), who?.name]],
      note: tr('Деньги переносятся вручную: платежи участников не меняются. Замена записывается в историю и не удаляется.'),
      confirmLabel: tr('Оформить замену'),
    });
    if (!ok) return;
    const saved = await run('replace', () => supabase.rpc('camp_replace_participant', { old_pid: p.id, new_pid: newPid, nt: replaceNote.trim() || null }), tr('Замена оформлена.'));
    if (saved) { setNewPid(''); setReplaceNote(''); }
  };

  const cancelPay = async (x: Pay) => {
    const ok = await ask({
      title: tr('Отменить платеж?'),
      lines: [[p.player_id ? tr('Игрок') : tr('Гость'), nameOf(p)], [tr('Сумма'), gel(Number(x.amount))], [tr('Вид'), KIND[x.kind]], [tr('Дата'), fmtDate(x.paid_on)]],
      note: tr('Будет записана запись с минусом на ту же сумму. Сам платеж удалить нельзя.'),
      confirmLabel: tr('Отменить платеж'),
      danger: true,
    });
    if (ok) await run(x.id, () => supabase.rpc('camp_cancel_payment', { payid: x.id }), tr('Платеж отменен записью с минусом.'));
  };

  const refresh = async () => {
    const load = (withProfile: boolean) => supabase.from('camp_participants').select(partCols(withProfile)).eq('id', part.id).maybeSingle();
    let r = await load(true);
    if (r.error) r = await load(false);
    if (!r.error && r.data) setP({ ...(r.data as unknown as Part), amount: Number((r.data as unknown as { amount: number }).amount), regAt: part.regAt });
  };
  const run = async (key: string, f: () => PromiseLike<{ error: { message: string } | null; duplicate?: boolean; warning?: string }>, ok?: string) => {
    setBusy(key);
    setMsg(null);
    const r = await f();
    setBusy(null);
    if (r.error) { setMsg({ ok: false, text: key === 'pay' ? campPaymentError(r.error.message, errText) : errText(r.error.message) }); return false; }
    if (r.warning) setMsg({ ok: true, text: r.warning });
    else if (r.duplicate) setMsg({ ok: true, text: key === 'pay' ? campPaymentDuplicateNote() : DUPLICATE_REFUND_NOTE });
    else if (ok) setMsg({ ok: true, text: ok });
    await refresh();
    return true;
  };
  const pays = [...p.camp_payments].sort((a, b) => b.paid_on.localeCompare(a.paid_on));
  const cancelled = new Set(p.camp_payments.map(x => x.legacy_ref).filter((r): r is string => !!r && r.startsWith('cancel:')).map(r => r.slice(7)));
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1 style={{ overflowWrap: 'anywhere' }}>{nameOf(p)}</h1>
      <p className="muted">{camp.name}{regText(p) ? ` · ${regText(p)}` : ''}{p.player_id ? '' : tr(' · гость')}{p.guest_contact ? ` · ${p.guest_contact}` : ''} · {tr('оплачено {x} из {x2}', { x: gel(paidOf(p)), x2: gel(p.amount) })}{p.status === 'declined' ? tr(' · отказ') : p.status === 'cancelled' ? tr(' · отменил родитель') : ''}</p>
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}

      {dialog}
      <h3>{tr('Платежи')}</h3>
      {pays.length === 0 ? <p className="muted">{tr('Платежей нет.')}</p> : pays.map(x => (
        <div className="ks-card" key={x.id}>
          <div className="ks-line"><span>{KIND[x.kind]} · {fmtDate(x.paid_on)}{x.method ? ` · ${tr(x.method)}` : ''}</span><b>{gel(Number(x.amount))}</b></div>
          {cancelled.has(x.id) && <div className="ks-muted" style={{ fontSize: 13 }}>{tr('Отменен')}</div>}
          {x.kind !== 'refund' && Number(x.amount) > 0 && !cancelled.has(x.id) && (
            <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy === x.id} onClick={() => void cancelPay(x)}>{tr('Отменить платеж')}</button>
          )}
        </div>
      ))}
      {paidOf(p) > 0 && (
        <>
          <h3>{tr('Возврат')}</h3>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Внесено {x}. Сумму возврата определяете вы по условиям отмены.', { x: gel(paidOf(p)) })}</p>
          <div className="two">
            <label className="field">{tr('Сумма возврата, ₾')}<input inputMode="decimal" value={refundAmount} onChange={e => setRefundAmount(e.target.value)} /></label>
            <label className="field">{tr('Дата возврата')}<input type="date" value={refundDate} max={today()} onChange={e => setRefundDate(e.target.value)} /></label>
          </div>
          <label className="field">{tr('Способ возврата')}<select value={refundMethod} onChange={e => setRefundMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label>
          <label className="field">{tr('Комментарий к возврату')}<input value={refundNote} maxLength={120} onChange={e => setRefundNote(e.target.value)} /></label>
          <button type="button" className="ks-btn secondary" disabled={busy === 'refund' || !refundMethod || refundAmount.trim() === '' || Number.isNaN(num(refundAmount)) || num(refundAmount) <= 0 || !refundDate} onClick={() => void refund()}>{tr('Оформить возврат')}</button>
        </>
      )}
      {p.status !== 'registered' && others.length > 0 && (
        <>
          <h3>{tr('Замена')}</h3>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Если место заняли другим игроком, отметьте это. Деньги переносятся вручную.')}</p>
          <label className="field">{tr('Кто занял место')}<select value={newPid} onChange={e => setNewPid(e.target.value)}><option value="">{tr('Выберите участника')}</option>{others.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <label className="field">{tr('Комментарий к замене')}<input value={replaceNote} maxLength={500} onChange={e => setReplaceNote(e.target.value)} /></label>
          <button type="button" className="ks-btn secondary" disabled={busy === 'replace' || !newPid} onClick={() => void replace()}>{tr('Оформить замену')}</button>
        </>
      )}
      <h3>{tr('Внести платеж')}</h3>
      <Segmented mode="filter" label={tr('Вид')} value={kind} onChange={setKind} items={[{ value: 'booking', label: tr('Бронь') }, { value: 'payment', label: tr('Оплата') }]} />
      <label className="field">{tr('Сумма, ₾')}<input inputMode="decimal" value={payAmount} onChange={e => setPayAmount(e.target.value)} /></label>
      <div className="two">
        <label className="field">{tr('Дата')}<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></label>
        <label className="field">{tr('Способ')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label>
      </div>
      <button type="button" className="ks-btn" disabled={busy === 'pay' || !method || payAmount.trim() === '' || Number.isNaN(num(payAmount)) || num(payAmount) <= 0} onClick={() => void recordPay()}>{tr('Записать платеж')}</button>

      {!p.player_id && (
        <>
          <h3>{tr('Гость')}</h3>
          <label className="field">{tr('Имя гостя')}<input value={gName} maxLength={80} onChange={e => setGName(e.target.value)} /></label>
          <label className="field">{tr('Контакт (телефон или Telegram)')}<input value={gContact} maxLength={80} onChange={e => setGContact(e.target.value)} /></label>
          <button type="button" className="ks-btn" disabled={busy === 'guest' || !gName.trim()} onClick={() => void run('guest', () => supabase.rpc('camp_update_guest', { pid: p.id, nm: gName, contact: gContact }), tr('Данные гостя сохранены.'))}>{tr('Сохранить имя и контакт')}</button>
        </>
      )}
      <h3>{tr('Данные участника')}</h3>
      <label className="field">{tr('Тариф')}<select value={tid} onChange={e => setTid(e.target.value)}>{tariffs.map(t => <option key={t.id} value={t.id}>{t.name} — {gel(t.price)}{t.active ? '' : tr(' (не активен)')}</option>)}</select></label>
      <label className="field">{tr('Сумма, ₾')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field">{tr('Размер футболки')}<input value={size} maxLength={20} onChange={e => setSize(e.target.value)} /></label>
      <label className="field">{tr('Комментарий')}<input value={cmt} maxLength={120} onChange={e => setCmt(e.target.value)} /></label>
      <button type="button" className="ks-btn" disabled={busy === 'save' || Number.isNaN(num(amount))} onClick={() => void run('save', () => supabase.rpc('camp_update_participant', { pid: p.id, tid: tid || null, amt: num(amount), tshirt: size, cmt, st: p.status }), tr('Сохранено.'))}>{tr('Сохранить')}</button>
      <div style={{ height: 8 }} />
      {p.status !== 'cancelled' && <button type="button" className="ks-btn secondary" disabled={busy === 'st'} onClick={() => void run('st', () => supabase.rpc('camp_update_participant', { pid: p.id, tid: tid || null, amt: num(amount), tshirt: size, cmt, st: p.status === 'declined' ? 'registered' : 'declined' }), p.status === 'declined' ? tr('Снова записан.') : tr('Отказ отмечен.'))}>{p.status === 'declined' ? tr('Вернуть в список') : tr('Отметить отказ')}</button>}
    </main>
  );
}
