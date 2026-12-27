import { CampChatButton } from './CampChat';
import { clubDay } from '../lib/clubTime';
import { currencySign } from '../lib/currency';
import { DiaryFamily } from './CampDiary';
import { BackNav } from '../ui/nav';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fmtDate, errMsg } from '../lib/coach';
import { registeredLabel } from '../lib/campRegistered';
import { openCampDoc } from '../lib/campDocs';
import { supabase } from '../lib/supabase';
import { loadMyChildren } from '../lib/myChildren';
import { currentUserId } from '../lib/auth';
import { useNav, useSubEntry } from '../nav';
import { CAMP } from '../lib/clubInfo';
import { ClubLink } from '../ui/ClubLinks';
import { CoverBanner } from '../ui/Cover';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { campErr } from './CampSelfSignup';
import { Failure, Loading } from './Message';
import NoChildEmpty, { loadNoChildLink, type NoChildLink } from './NoChildEmpty';
import { tr } from '../i18n';

// Сборы родителя (Issue #470, docs/CAMP_SELF_SIGNUP_ACCEPTANCE.md, условия 49-56).
// Экран только вызывает функции базы и показывает их ответ: права, сроки, места и суммы решает база.

type CalendarTarget = Readonly<{ camp: string; player: string; day: string }>;
type CampAction = { kind: 'registered' | 'updated' } | { kind: 'cancelled'; currentTerms: string | null };
type CampActionFailure = { ok: false; text: string; recheck?: boolean };
type CampActionResult = CampActionFailure | { ok: true; action: CampAction };
function actionFailure(error: { code?: string; message: string }, status: number | undefined, calendar: boolean): CampActionFailure {
  if (!calendar) return { ok: false, text: campErr(error.message) };
  if (status === 0 || (status !== undefined && status >= 500) || /^PGRST00[0-3]$/.test(error.code ?? '')) {
    return { ok: false, text: tr('Не удалось выполнить действие. Проверьте соединение и повторите.') };
  }
  // Exact SQLSTATEs and domain reasons from 0166; 23505 and 22023 alone
  // can also mean unrelated errors. Do not infer lost access from arbitrary text.
  if (error.code === '42501') return { ok: false, text: tr('Недостаточно прав.'), recheck: true };
  const recheck = (error.code === '23505' && /^already cancelled$/.test(error.message)) ||
    (error.code === '22023' && /^not registered$/.test(error.message));
  return { ok: false, text: campErr(error.message), recheck };
}
function actionLabel(action: CampAction) {
  if (action.kind === 'cancelled') return [
    tr('Запись отменена.'),
    action.currentTerms ? tr('Условия на сегодня: {terms}.', { terms: action.currentTerms }) : null,
    tr('Сумму возврата определяет администратор.'),
  ].filter(Boolean).join(' ');
  return action.kind === 'updated' ? tr('Запись изменена.') : tr('Ребенок записан на сбор.');
}
interface Kid { id: string; name: string; club: string | null; active: boolean }
interface Camp { id: string; club_id: string; slug: string | null; name: string; location: string | null; starts_on: string; ends_on: string; booking_fee: number | null; booking_deadline: string | null; full_payment_deadline: string | null; active: boolean }
interface Pay { id: string; amount: number; paid_on: string | null; kind: string | null }
interface Part { id: string; registered_on?: string | null; camp_id: string; player_id: string | null; guest_name: string | null; owner_user_id: string | null; tariff_id: string | null; amount: number; comment: string | null; status: 'registered' | 'cancelled' | 'declined'; camp_tariffs: { name: string } | null; camp_payments: Pay[] | null }
interface Tariff { id: string; name: string; price: number; active: boolean }
interface Period { from: string | null; to: string | null; text: string }
interface Doc { id: string; title: string; version: number }

const CAMP_COLS = 'id, club_id, slug, name, location, starts_on, ends_on, booking_fee, booking_deadline, full_payment_deadline, active';
const PART_COLS = 'id, registered_on, camp_id, player_id, guest_name, owner_user_id, tariff_id, amount, comment, status, camp_tariffs(name), camp_payments(id, amount, paid_on, kind)';
const STATUS: Record<Part['status'] | 'none', { label: string; tone: 'success' | 'neutral' | 'danger' }> = {
  registered: { label: tr('Записан'), tone: 'success' },
  cancelled: { label: tr('Отменен'), tone: 'neutral' },
  declined: { label: tr('Отказ'), tone: 'danger' },
  none: { label: tr('Не записан'), tone: 'neutral' },
};
// Сбор с презентацией Surami: у него есть рекламные блоки из CAMP; у остальных сборов их нет (условия 92, 96)
const SURAMI = 'surami-2027';
const money = (n: number) => `${Math.round(n * 100) / 100} ${currencySign()}`;
const paidOf = (p: Part) => (p.camp_payments ?? []).reduce((s, x) => s + Number(x.amount), 0);
const tbilisiToday = () => clubDay();
const periodText = (p: Period) => {
  const range = p.from && p.to ? tr('с {x} по {x2}', { x: fmtDate(p.from), x2: fmtDate(p.to) }) : p.from ? tr('с {x}', { x: fmtDate(p.from) }) : p.to ? tr('по {x}', { x: fmtDate(p.to) }) : tr('всегда');
  return `${range}: ${p.text}`;
};

// Состав семьи определяет только my_children(). Поля клуба и статуса читаем
// под прежней RLS только для этих ID: в текущем контракте RPC нет club_id.
// Если запись перестала быть доступна после RPC, не восстанавливаем ее из связей.
async function loadMine(campId?: string, onlyPlayer?: string): Promise<{ me: string; kids: Kid[]; parts: Part[]; linked: boolean } | { error: string }> {
  try {
    const who = await currentUserId();
    if (who.error !== undefined) return { error: who.error };
    const me = who.id;
    const links = await loadMyChildren();
    if (links.error) return { error: errMsg(links.error) };
    const linked = (links.kids ?? []).filter(k => !onlyPlayer || k.player_id === onlyPlayer);
    const playerIds = [...new Set(linked.map(k => k.player_id))];
    const meta = playerIds.length
      ? await supabase.from('players').select('id, club_id, status').in('id', playerIds)
      : { data: [], error: null };
    if (meta.error) return { error: errMsg(meta.error) };
    const byId = new Map(((meta.data ?? []) as { id: string; club_id: string | null; status: string | null }[]).map(row => [row.id, row]));
    const kids: Kid[] = linked.flatMap(k => {
      const row = byId.get(k.player_id);
      return row ? [{ id: k.player_id, name: k.full_name ?? '', club: row.club_id ?? null, active: row.status === 'active' }] : [];
    });
    const ids = kids.map(k => k.id);
    const byKid = ids.length ? supabase.from('camp_participants').select(PART_COLS).in('player_id', ids) : null;
    const byOwner = onlyPlayer ? null : supabase.from('camp_participants').select(PART_COLS).eq('owner_user_id', me);
    const empty = { data: [], error: null };
    const [a, b] = await Promise.all([campId && byKid ? byKid.eq('camp_id', campId) : byKid ?? empty,
      campId && byOwner ? byOwner.eq('camp_id', campId) : byOwner ?? empty]);
    if (a.error) return { error: errMsg(a.error) };
    if (b.error) return { error: errMsg(b.error) };
    const seen = new Set<string>();
    const parts = ([...(a.data ?? []), ...(b.data ?? [])] as unknown as Part[]).filter(p => (seen.has(p.id) ? false : (seen.add(p.id), true)));
    return { me, kids, parts, linked: linked.length > 0 };
  } catch {
    return { error: tr('Нет связи с сервером. Попробуйте еще раз.') };
  }
}

/** linkCta — экран открыт в кабинете родителя (#1265): без привязанного ребенка вместо «Сборов пока нет» показываем, как его подключить. */
export default function ParentCamps({ onBack, openSlug, calendarTarget, linkCta }: { onBack?: () => void; openSlug?: string | null; calendarTarget?: CalendarTarget; linkCta?: boolean } = {}) {
  const nav = useNav();
  const open = useSubEntry('pc.camp');
  const [data, setData] = useState<{ camps: Camp[]; kids: Kid[]; link?: NoChildLink } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const deepLinkDone = useRef(false);

  const targetCamp = calendarTarget?.camp, targetPlayer = calendarTarget?.player, targetDay = calendarTarget?.day;
  useEffect(() => {
    let live = true;
    void (async () => {
      if (targetCamp && targetPlayer && targetDay) {
        // A link from the personal calendar must still be valid for this child, not just their club/sibling.
        try {
          const { data: events, error: eventError } = await supabase.rpc('parent_calendar_additions', { p_player: targetPlayer, p_from: targetDay, p_to: targetDay });
          if (!live) return;
          if (eventError?.code === '42501') return setData({ camps: [], kids: [] });
          if (eventError) return setError(tr('Нет связи с сервером. Попробуйте еще раз.'));
          if (!(events ?? []).some((e: {event_id: string; event_type: string; event_date: string}) => e.event_type === 'camp' && e.event_date === targetDay && e.event_id === 'camp:' + targetCamp + ':' + targetDay)) {
            return setData({ camps: [], kids: [] });
          }
          const exact = await supabase.from('camps').select(CAMP_COLS).eq('id', targetCamp).maybeSingle();
          if (!live) return;
          if (exact.error) return setError(tr('Нет связи с сервером. Попробуйте еще раз.'));
          setData({ camps: exact.data?.id === targetCamp ? [exact.data as Camp] : [], kids: [] });
        } catch {
          if (live) setError(tr('Нет связи с сервером. Попробуйте еще раз.'));
        }
        return;
      }
      const mine = await loadMine();
      if (!live) return;
      if ('error' in mine) return setError(mine.error);
      const c = await supabase.from('camps').select(CAMP_COLS).order('starts_on', { ascending: false }).limit(100);
      if (!live) return;
      if (c.error) return setError(errMsg(c.error));
      const clubs = new Set(mine.kids.filter(k => k.active && k.club).map(k => k.club as string));
      const withMine = new Set(mine.parts.map(p => p.camp_id));
      const camps = ((c.data ?? []) as Camp[]).filter(x => (x.active && clubs.has(x.club_id)) || withMine.has(x.id));
      const link = linkCta && !mine.linked && !camps.length ? await loadNoChildLink() : undefined;
      if (!live) return;
      setData({ camps, kids: mine.kids, link });
    })();
    return () => { live = false; };
  }, [reload, targetCamp, targetPlayer, targetDay, linkCta]);

  // Вход по ссылке (условие 62): один раз открываем карточку сбора с этим именем среди видимых родителю; иначе остается список
  useEffect(() => {
    if (calendarTarget || !data || !openSlug || deepLinkDone.current) return;
    deepLinkDone.current = true;
    if (data.camps.length === 1 && data.camps[0].active) return; // единственный действующий сбор и так открыт сразу (условие 109)
    const c = data.camps.find(x => x.slug === openSlug);
    if (c) nav.push('pc.camp', { id: c.id });
  }, [data, openSlug, nav, calendarTarget]);

  const calendarBack = calendarTarget && onBack ? <BackNav managed onBack={onBack} /> : undefined;
  if (error && calendarTarget) return <Failure title={tr('Не удалось загрузить сборы')} text={error} back={calendarBack} onRetry={() => { setError(null); setData(null); setReload(n => n + 1); }} />;
  if (error) return <Failure title={tr('Не удалось загрузить сборы')} text={error} onRetry={() => { setError(null); setData(null); setReload(n => n + 1); }} />;
  if (!data) return <>{calendarBack}<Loading card rows={2} /></>;
  if (calendarTarget) {
    const exact = data.camps[0];
    if (!exact) return <main className="page">{calendarBack}<h1>{tr('Сбор не найден')}</h1></main>;
    return <CampCard camp={exact} calendarTarget={calendarTarget} onBack={onBack ?? nav.back} />;
  }
  // Единственный сбор открывается сразу, без промежуточного списка (условие 109); «Назад» ведет туда, откуда пришли
  const single = !open && data.camps.length === 1 && data.camps[0].active ? data.camps[0] : undefined;
  const camp = open ? data.camps.find(c => c.id === open.params.id) : single;
  if (camp) return <CampCard camp={camp} onBack={() => (single ? onBack?.() : nav.back())} />;
  return (
    <main className="page">
      {onBack && <BackNav onBack={onBack} managed />}
      <h1>{tr('Сборы')}</h1>
      {data.link ? <NoChildEmpty state={data.link} scope="camps" /> : data.camps.length === 0 ? (
        <EmptyState icon="calendar" title={tr('Сборов пока нет')} text={tr('Когда клуб объявит сбор, он появится здесь.')} />
      ) : (
        data.camps.map(c => (
          <ListRow key={c.id} avatar="С" title={c.name} sub={[`${fmtDate(c.starts_on)} — ${fmtDate(c.ends_on)}`, c.location ?? tr('место не указано')]} end={c.active ? undefined : <Pill>{tr('Прошел')}</Pill>} onClick={() => nav.push('pc.camp', { id: c.id })} />
        ))
      )}
    </main>
  );
}

function CampCard({ camp: sourceCamp, onBack, calendarTarget }: { camp: Camp; onBack: () => void; calendarTarget?: CalendarTarget }) {
  const nav = useNav();
  const [verifiedCamp, setVerifiedCamp] = useState<Camp | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [calendarNotice, setCalendarNotice] = useState<CampAction | null>(null);
  const [calendarActionError, setCalendarActionError] = useState<string | null>(null);
  const targetPlayer = calendarTarget?.player, targetDay = calendarTarget?.day;
  const camp = verifiedCamp ?? sourceCamp;
  const [mine, setMine] = useState<{ kids: Kid[]; parts: Part[] } | null>(null);
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [seats, setSeats] = useState<number | null>(null);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  // Сбой чтения не выдаем за «нет данных» (условия 82-84): отдельные признаки вместо пустых списков
  const [termsFailed, setTermsFailed] = useState(false);
  const [docsFailed, setDocsFailed] = useState(false);
  const [seatsFailed, setSeatsFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => {
    if (targetPlayer) { setMine(null); setUnavailable(false); setDocs(null); setDocsFailed(false); }
    setReload(n => n + 1);
  }, [targetPlayer]);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const details = () => Promise.all([
          supabase.from('camp_tariffs').select('id, name, price, active').eq('camp_id', sourceCamp.id).order('price'),
          supabase.from('camp_cancel_terms').select('version, periods').eq('camp_id', sourceCamp.id).order('version', { ascending: false }).limit(1),
          supabase.rpc('camp_seats', { cid: sourceCamp.id }),
        ]);
        // Ordinary parent cards load as before. For a calendar route, first confirm the
        // exact child's current registration, then fetch the additional camp details.
        const personal = loadMine(sourceCamp.id, targetPlayer);
        const [m, general] = targetPlayer ? [await personal, null] as const : await Promise.all([personal, details()]);
        if (!live) return;
        if ('error' in m) return setError(targetPlayer ? tr('Нет связи с сервером. Попробуйте еще раз.') : m.error);
        if (targetPlayer && targetDay) {
          if (!m.kids.some(k => k.id === targetPlayer && k.club === sourceCamp.club_id) ||
              !m.parts.some(p => p.player_id === targetPlayer && p.camp_id === sourceCamp.id && p.status === 'registered')) {
            return setUnavailable(true);
          }
          const latest = await supabase.from('camps').select(CAMP_COLS).eq('id', sourceCamp.id).maybeSingle();
          if (!live) return;
          if (latest.error) return setError(tr('Нет связи с сервером. Попробуйте еще раз.'));
          const row = latest.data as Camp | null;
          // Mirror 0297 after the fresh registration read, in case the camp moved or closed.
          if (!row || row.id !== sourceCamp.id || row.club_id !== sourceCamp.club_id ||
              !row.starts_on || !row.ends_on || targetDay < row.starts_on || targetDay > row.ends_on ||
              (!row.active && row.ends_on >= tbilisiToday())) return setUnavailable(true);
          setVerifiedCamp(row);
        }
        const [t, k, s] = general ?? await details();
        if (!live) return;
        if (t.error) return setError(errMsg(t.error));
        setTariffs((t.data ?? []) as Tariff[]);
        setTermsFailed(Boolean(k.error));
        setPeriods(k.error ? [] : (((k.data ?? [])[0]?.periods ?? []) as Period[]));
        // места: при отказе базы нейтральная строка, не ноль (условие 82)
        setSeatsFailed(Boolean(s.error) || typeof s.data !== 'number');
        setSeats(s.error || typeof s.data !== 'number' ? null : s.data);
        setMine({ kids: m.kids, parts: m.parts });
        // документы видят только записанные участники: без записи список не запрашиваем
        if (m.parts.some(p => p.status === 'registered')) {
          const d = await supabase.rpc('camp_documents_list', { cid: camp.id });
          if (!live) return;
          setDocsFailed(Boolean(d.error));
          setDocs(d.error ? [] : ((d.data ?? []) as Doc[]));
        } else { setDocsFailed(false); setDocs(null); }
      } catch {
        // запрос отклонен целиком (сбой сети): экран ошибки с «Повторить», а не вечная загрузка (условие 85)
        if (live) setError(tr('Нет связи с сервером. Попробуйте еще раз.'));
      }
    })();
    return () => { live = false; };
  }, [sourceCamp.id, sourceCamp.club_id, reload, targetPlayer, targetDay]);

  // Retain only the action result, including the current cancellation period returned
  // by the server; no child, payment, document or previously loaded terms survive here.
  const notice = calendarTarget && <>
    <div role="status" className={calendarNotice ? 'page muted' : undefined}>{calendarNotice && actionLabel(calendarNotice)}</div>
    <div role="alert" className={calendarActionError ? 'page error' : undefined}>{calendarActionError}</div>
  </>;
  const back = <BackNav managed onBack={onBack} />;
  if (error) return <>{notice}<Failure title={tr('Не удалось загрузить сбор')} text={error}
    onRetry={() => { setError(null); refresh(); }}
    back={calendarTarget ? back : <button type="button" className="ks-btn secondary" onClick={onBack}>{tr('Назад')}</button>} /></>;
  if (unavailable) return <>{notice}<main className="page">{back}<h1>{calendarNotice?.kind === 'cancelled' ? tr('Сбор') : tr('Сбор не найден')}</h1></main></>;
  if (!mine) return <>{notice}{calendarTarget && back}<Loading title={calendarTarget ? undefined : camp.name} /></>;
  const open = camp.active && camp.ends_on >= tbilisiToday();
  const isSurami = camp.slug === SURAMI;
  const activeTariffs = tariffs.filter(t => t.active);
  // Строки: свои дети этого клуба (и те, кто уже был записан), затем свои гостевые записи
  const kidRows = mine.kids
    .filter(k => (k.active && k.club === camp.club_id) || mine.parts.some(p => p.player_id === k.id))
    .map(k => ({ key: k.id, name: k.name, kid: k, part: mine.parts.find(p => p.player_id === k.id) ?? null }));
  const guestRows = mine.parts.filter(p => !p.player_id).map(p => ({ key: p.id, name: p.guest_name ?? tr('Гость'), kid: null, part: p }));
  const registered = mine.parts.filter(p => p.status === 'registered' && (!targetPlayer || p.player_id === targetPlayer));
  const diaryParticipant = targetPlayer ? registered[0]?.id : undefined;
  const canDiary = registered.length > 0 && (!targetPlayer || registered.length === 1);
  if (canDiary && nav.top.screen === 'diary.family' && nav.top.params.id === camp.id &&
      (!targetPlayer || nav.top.params.participant === diaryParticipant)) {
    return <DiaryFamily key={camp.id + ':' + (diaryParticipant ?? '')} cid={camp.id} participant={diaryParticipant} />;
  }

  return (
    <>{notice}<main className="page">
      {back}
      {canDiary && <button type="button" className="ks-btn secondary" onClick={() => nav.push('diary.family', { id: camp.id, ...(diaryParticipant ? { participant: diaryParticipant } : {}) })}>{tr('Дневник сборов')}</button>}
      <CoverBanner id="camp" title={camp.name} sub={`${fmtDate(camp.starts_on)} — ${fmtDate(camp.ends_on)}${camp.location ? ` · ${camp.location}` : ''}`} photo={isSurami ? 'camp-hero' : undefined} />
      <div className="ks-camp-facts">
        {seats !== null && <span className="ks-camp-fact">{tr('Свободно мест: {seats}', { seats })}</span>}
        {seatsFailed && <span className="ks-camp-fact muted">{tr('Не удалось загрузить количество мест')}</span>}
        {camp.booking_deadline && <span className="ks-camp-fact">{tr('Бронь')}{camp.booking_fee ? ` ${money(Number(camp.booking_fee))}` : ''} {tr('до {date}', { date: fmtDate(camp.booking_deadline) })}</span>}
        {camp.full_payment_deadline && <span className="ks-camp-fact">{tr('Полная оплата до {x}', { x: fmtDate(camp.full_payment_deadline) })}</span>}
      </div>
      {isSurami && (
        <section className="ks-card" aria-label={tr('Что входит')}>
          <h2>{tr('Что входит')}</h2>
          <ul className="ks-checks">{[CAMP.program.lead, CAMP.hotel.lead, ...CAMP.hotel.items, CAMP.price.transfer].map(x => <li key={x}>{x}</li>)}</ul>
        </section>
      )}
      {activeTariffs.length > 0 && (
        <section className="ks-card" aria-label={tr('Тарифы')}>
          <h2>{tr('Тарифы')}</h2>
          <ul className="ks-camp-tariffs">
            {activeTariffs.map(t => {
              return (
                <li key={t.id} className="ks-camp-tariff">
                  <span className="nm">{t.name}</span>
                  <b className="pr">{money(Number(t.price))}</b>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {[...kidRows, ...guestRows].map(r => (
        <PartRow key={r.key} name={r.name} kid={r.kid} part={r.part} camp={camp} open={open} tariffs={tariffs} periods={periods} termsFailed={termsFailed} statusOutside={!!calendarTarget}
          onStart={calendarTarget ? () => { setCalendarNotice(null); setCalendarActionError(null); } : undefined}
          onRecheck={calendarTarget ? text => { setCalendarActionError(text); refresh(); } : undefined}
          onChanged={action => { if (calendarTarget) setCalendarNotice(action); refresh(); }} />
      ))}
      {isSurami && (
        <section className="ks-card" aria-label={tr('Рассрочка')}>
          <h2>{CAMP.installment.label}</h2>
          <p className="ks-lead">{CAMP.installment.title}</p>
          <ul className="ks-steps2">
            {CAMP.installment.steps.map(x => <li key={x.amount}><b>{x.amount} · {x.due}</b>{x.text}</li>)}
          </ul>
          <p className="ks-callout"><b>{CAMP.installment.total}</b></p>
          <ClubLink kind="installment" className="ks-btn secondary">{CAMP.installment.contact}</ClubLink>
        </section>
      )}
      {termsFailed && (
        <section className="ks-card" aria-label={tr('Условия отмены')}>
          <h2>{tr('Условия отмены')}</h2>
          <p role="alert" className="error">{tr('Не удалось загрузить условия отмены')}</p>
          <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} onClick={refresh}>{tr('Повторить')}</button>
        </section>
      )}
      {!termsFailed && periods.length > 0 && (
        <section className="ks-card" aria-label={tr('Условия отмены')}>
          <details className="ks-camp-terms">
            <summary>{tr('Условия отмены')}</summary>
            <ul>{periods.map((p, i) => <li key={i}>{periodText(p)}</li>)}</ul>
          </details>
        </section>
      )}
      {docsFailed && (
        <section className="ks-card" aria-label={tr('Документы')}>
          <h2>{tr('Документы')}</h2>
          <p role="alert" className="error">{tr('Не удалось загрузить документы')}</p>
          <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} onClick={refresh}>{tr('Повторить')}</button>
        </section>
      )}
      {!docsFailed && docs && docs.length > 0 && <Docs docs={docs} />}
      {registered.length > 0 && <CampChatButton key={camp.id} campId={camp.id} />}
    </main></>
  );
}

function PartRow(props: { name: string; kid: Kid | null; part: Part | null; camp: Camp; open: boolean; tariffs: Tariff[]; periods: Period[]; termsFailed: boolean; statusOutside: boolean; onStart?: () => void; onRecheck?: (text: string) => void; onChanged: (action: CampAction) => void }) {
  const { name, kid, part, camp, open, tariffs, periods, termsFailed, onChanged } = props;
  const { ask, dialog } = useConfirm();
  const [mode, setMode] = useState<'none' | 'register' | 'edit'>('none');
  const active = tariffs.filter(t => t.active);
  const current = part?.tariff_id ? tariffs.find(t => t.id === part.tariff_id) : undefined;
  const choices = current && !current.active ? [...active, current] : active;
  const [tid, setTid] = useState('');
  const [cmt, setCmt] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const status = part?.status ?? 'none';
  // Parent reads only its existing participant record. Exact event time needs a dedicated server projection.
  const registrationDate = registeredLabel(undefined, part?.registered_on);
  const paid = part ? paidOf(part) : 0;
  const canRegister = open && kid !== null && kid.active && kid.club === camp.club_id && (status === 'none' || status === 'cancelled') && active.length > 0;
  const canChange = open && status === 'registered';

  const run = async (fn: () => Promise<CampActionResult | null>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    props.onStart?.();
    try {
      const r = await fn();
      if (r) {
        if (!r.ok && r.recheck && props.onRecheck) {
          props.onRecheck(r.text);
          return;
        }
        setMsg(r.ok ? (props.statusOutside ? null : { ok: true, text: actionLabel(r.action) }) : r);
        if (r.ok) {
          setMode('none');
          onChanged(r.action);
        }
      }
    } catch {
      // вызов отклонен целиком (сбой сети), а не ответ базы: понятный текст и возможность повторить (условие 85)
      setMsg({ ok: false, text: tr('Не удалось выполнить действие. Проверьте соединение и повторите.') });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const startRegister = () => { setMsg(null); setTid(active[0]?.id ?? ''); setCmt(''); setMode('register'); };
  const startEdit = () => { setMsg(null); setTid(part?.tariff_id ?? ''); setCmt(part?.comment ?? ''); setMode('edit'); };

  const register = () => run(async () => {
    const t = tariffs.find(x => x.id === tid);
    if (!t || !kid) return { ok: false, text: tr('Выберите тариф.') };
    const ok = await ask({ title: tr('Записать на сбор?'), lines: [[tr('Ребенок'), name], [tr('Сбор'), camp.name], [tr('Тариф'), t.name], [tr('Сумма'), money(Number(t.price))]], note: tr('Сумма берется из тарифа.'), confirmLabel: tr('Записать') });
    if (!ok) return null;
    const r = await supabase.rpc('camp_parent_register', { cid: camp.id, p: kid.id, tid: t.id, cmt: cmt.trim() || null });
    return r.error ? { ok: false, text: campErr(r.error.message) } : { ok: true, action: { kind: 'registered' } };
  });

  const save = () => run(async () => {
    if (!part) return null;
    const r = await supabase.rpc('camp_parent_update', { pid: part.id, tid: tid || null, cmt: cmt.trim() || null });
    return r.error ? actionFailure(r.error, r.status, props.statusOutside) : { ok: true, action: { kind: 'updated' } };
  });

  const cancel = () => run(async () => {
    if (!part) return null;
    const ok = await ask({
      title: tr('Отменить запись?'),
      lines: [[tr('Ребенок'), name], [tr('Сбор'), camp.name], [tr('Внесено'), money(paid)]],
      note: termsFailed ? tr('Условия отмены не удалось загрузить, уточните их у администратора. Сумму возврата определяет администратор.') : periods.length ? tr('Условия отмены: {x}. Сумму возврата определяет администратор.', { x: periods.map(periodText).join('; ') }) : tr('Сумму возврата определяет администратор.'),
      confirmLabel: tr('Отменить запись'),
      danger: true,
    });
    if (!ok) return null;
    const r = await supabase.rpc('camp_parent_cancel', { pid: part.id });
    if (r.error) return actionFailure(r.error, r.status, props.statusOutside);
    const terms = (r.data as { terms?: { text?: unknown } | null } | null)?.terms?.text;
    return { ok: true, action: { kind: 'cancelled', currentTerms: typeof terms === 'string' ? terms.trim() || null : null } };
  });

  const form = (submitLabel: string, onSubmit: () => void) => (
    <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
      {mode === 'edit' && camp.full_payment_deadline && <p className="muted">{tr('Сменить тариф можно до {x}.', { x: fmtDate(camp.full_payment_deadline) })}</p>}
      <div className="ks-camp-pick" role="radiogroup" aria-label={tr('Тариф')}>
        {choices.map(t => (
          <button key={t.id} type="button" role="radio" aria-checked={t.id === tid} className="ks-camp-opt" onClick={() => setTid(t.id)}>
            <span>{t.name}</span>
            <b>{money(Number(t.price))}</b>
          </button>
        ))}
      </div>
      <ExpandableTextarea label={tr('Комментарий')} rows={3} maxLength={500} value={cmt} onChange={setCmt} />
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="ks-btn" disabled={busy} onClick={onSubmit}>{submitLabel}</button>
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setMode('none')}>{tr('Закрыть')}</button>
      </div>
    </div>
  );

  return (
    <section className="ks-card" aria-label={name}>
      <h2 style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{name} <Pill tone={STATUS[status].tone}>{STATUS[status].label}</Pill></h2>
      {part && (
        <>
          {registrationDate && <p className="muted">{registrationDate}</p>}
          <p className="muted">{tr('Тариф:')} {part.camp_tariffs?.name ?? '—'}{part.comment ? ` · ${part.comment}` : ''}</p>
          {status === 'registered' && Number(part.amount) > 0 && (
            <div className="ks-camp-bar" role="progressbar" aria-label={tr('Внесено')} aria-valuemin={0} aria-valuemax={Number(part.amount)} aria-valuenow={Math.max(paid, 0)}>
              <span style={{ width: `${Math.min(100, Math.max(0, (paid / Number(part.amount)) * 100))}%` }} />
            </div>
          )}
          <p>{tr('Сумма: {x} · внесено: {x2} · остаток: {x3}', { x: money(Number(part.amount)), x2: money(paid), x3: money(Math.max(Number(part.amount) - paid, 0)) })}</p>
          {(part.camp_payments ?? []).length > 0 && (
            <ul aria-label={tr('Платежи')}>
              {[...(part.camp_payments ?? [])].sort((a, b) => String(a.paid_on).localeCompare(String(b.paid_on))).map(x => (
                <li key={x.id}>{x.paid_on ? fmtDate(x.paid_on) : '—'}: {Number(x.amount) < 0 || x.kind === 'refund' ? tr('возврат {x}', { x: money(Math.abs(Number(x.amount))) }) : money(Number(x.amount))}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? undefined : 'error'}>{msg.text}</p>}
      {mode === 'register' && form(tr('Записать на сбор'), () => void register())}
      {mode === 'edit' && form(tr('Сохранить'), () => void save())}
      {mode === 'none' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          {canRegister && <button type="button" className="ks-btn" onClick={startRegister}>{tr('Записать')}</button>}
          {canChange && <button type="button" className="ks-btn secondary" onClick={startEdit}>{tr('Изменить запись')}</button>}
          {canChange && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void cancel()}>{tr('Отменить запись')}</button>}
        </div>
      )}
      {dialog}
    </section>
  );
}

function Docs({ docs }: { docs: Doc[] }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [fallback, setFallback] = useState<string | null>(null);
  const openDoc = async (d: Doc) => {
    setMsg(null);
    setFallback(null);
    const r = await openCampDoc(d.id);
    if (!r.ok) return setMsg(campErr(r.error));
    setFallback(r.fallbackUrl);
  };
  return (
    <section className="ks-card" aria-label={tr('Документы')}>
      <h2>{tr('Документы')}</h2>
      <ul>
        {docs.map(d => (
          <li key={d.id} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
            <span>{tr('{title} · версия {version}', { title: d.title, version: d.version })}</span>
            <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} onClick={() => void openDoc(d)}>{tr('Открыть')}</button>
          </li>
        ))}
      </ul>
      {msg && <p role="alert" className="error">{msg}</p>}
      {fallback && <p><a href={fallback} target="_blank" rel="noopener">{tr('Открыть файл')}</a></p>}
    </section>
  );
}
