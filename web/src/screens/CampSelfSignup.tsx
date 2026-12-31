import { CampChatSettings } from './CampChat';
import { intlZone } from '../lib/clubTime';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { useCallback, useEffect, useRef, useState } from 'react';
import { coachError, fmtDate } from '../lib/coach';
import { campSignupNotifyOn, useClubSettings } from '../lib/clubSettings';
import { checkPdfFile, openCampDoc, uploadCampDoc } from '../lib/campDocs';
import { supabase } from '../lib/supabase';
import { telegramLink } from '../camp/publicCamp';
import { useClub } from '../lib/clubProfile';
import { EmptyState, ListRow, Pill, Segmented } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { Loading } from './Message';
import { tr } from '../i18n';

// Админский экран сборов: самозапись родителей, документы, рассылки (Issue #470, docs/CAMP_SELF_SIGNUP_ACCEPTANCE.md, условия 43-48).
// Экран только вызывает функции базы и показывает их ответ: права и правила проверяет база.

export interface CampLite { id: string; club_id?: string; name: string; capacity: number | null; slug: string | null }

const MESSAGES: [string, string][] = [
  ['camp full', tr('На сборе нет свободных мест.')],
  ['capacity below registered', tr('Лимит не может быть меньше числа подтвержденных участников.')],
  ['bad capacity', tr('Лимит указан неверно.')],
  ['bad slug', tr('Адрес ссылки: от 3 до 60 латинских букв, цифр и дефисов.')],
  ['bad terms', tr('Условия указаны неверно: у каждого периода нужен текст, дата конца не раньше даты начала.')],
  ['already decided', tr('Заявка уже решена.')],
  ['already registered', tr('Этот ребенок уже записан на сбор.')],
  ['application not found', tr('Заявка не найдена.')],
  ['too many documents', tr('На сборе уже слишком много документов.')],
  ['bad document', tr('Документ указан неверно: название до 120 знаков, файл PDF до 10 МБ.')],
  ['not_pdf', tr('Файл не похож на PDF.')],
  ['too_large', tr('Файл больше 10 МБ.')],
  ['empty', tr('Файл пустой.')],
  ['bad_title', tr('Название нужно, до 120 знаков.')],
  ['not_published', tr('Документ не опубликован. Загрузите файл еще раз.')],
  ['unknown_state', tr('Не удалось узнать, опубликован ли документ. Обновите список.')],
  ['storage', tr('Хранилище недоступно. Попробуйте позже.')],
  ['network', tr('Нет связи с сервером. Попробуйте еще раз.')],
  ['forbidden', tr('Недостаточно прав.')],
  ['unauthorized', tr('Нужно войти заново.')],
  ['recipients changed', tr('Список получателей изменился. Сделайте предпросмотр заново.')],
  ['duplicate broadcast', tr('Такая рассылка уже отправлена. Повторить можно позже.')],
  ['too many broadcasts', tr('По сбору уже пять рассылок за сутки.')],
  ['notifications off', tr('Уведомления по сборам выключены.')],
  ['no recipients', tr('Получателей нет.')],
  ['confirmation required', tr('Сначала сделайте предпросмотр.')],
  ['bad text', tr('Текст нужен, до 1000 знаков.')],
  ['refund above paid', tr('Возврат больше внесенной суммы.')],
  ['bad amount', tr('Сумма указана неверно.')],
  ['bad date', tr('Дата возврата не может быть в будущем.')],
  ['already replaced', tr('За этого участника уже оформлена замена.')],
  ['bad replacement', tr('Замена невозможна: заменяемый должен быть отменившим или отказавшимся, заменяющий записанным.')],
  ['bad note', tr('Комментарий слишком длинный.')],
  // родительские сценарии (условия 52-54)
  ['registration declined', tr('Администратор отказал в записи на этот сбор.')],
  ['camp closed', tr('Запись на сбор закрыта.')],
  ['not eligible', tr('Этого ребенка нельзя записать на этот сбор.')],
  ['tariff change closed', tr('Срок смены тарифа прошел.')],
  ['custom amount', tr('У записи особая сумма, тариф меняет администратор.')],
  ['amount below paid', tr('Тариф дешевле уже внесенной суммы.')],
  ['already cancelled', tr('Запись уже отменена.')],
  ['not registered', tr('Запись не активна.')],
  ['tariff not found', tr('Тариф недоступен.')],
  ['bad comment', tr('Комментарий до 500 знаков.')],
  ['camp not found', tr('Сбор не найден.')],
  // гостевая веб-заявка (0480)
  ['booking closed', tr('Срок брони прошел. Продлите срок в настройках сбора или отклоните заявку.')],
  ['intake blocked', tr('Прием пока нельзя открыть: проверьте, что мешает.')],
];
export const campErr = (m: string): string => MESSAGES.find(([k]) => m.includes(k))?.[1] ?? coachError(m);

const num = (s: string) => Number(s.replace(',', '.'));
const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('ru-RU', { timeZone: intlZone(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

// ===== Заявки (43) =====
interface App { id: string; child_name: string; child_birth: string; parent_name: string; parent_phone: string; comment: string | null; status: 'new' | 'approved' | 'rejected'; created_at: string; decision_note: string | null; camp_tariffs: { name: string } | null }
const APP_STATUS: Record<App['status'], string> = { new: tr('Новая'), approved: tr('Принята'), rejected: tr('Отклонена') };

export function CampApplications({ camp }: { camp: CampLite }) {
  const [apps, setApps] = useState<App[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    void supabase.from('camp_applications').select('id, child_name, child_birth, parent_name, parent_phone, comment, status, created_at, decision_note, camp_tariffs(name)').eq('camp_id', camp.id).order('created_at', { ascending: false }).then(r => {
      if (r.error) return setMsg(campErr(r.error.message));
      const rows = (r.data ?? []) as unknown as App[];
      setApps([...rows].sort((a, b) => Number(b.status === 'new') - Number(a.status === 'new') || b.created_at.localeCompare(a.created_at)));
    });
  }, [camp.id, reload]);

  const decide = async (a: App, approve: boolean) => {
    const ok = await ask({
      title: approve ? tr('Принять заявку?') : tr('Отклонить заявку?'),
      lines: [[tr('Ребенок'), a.child_name], [tr('Родитель'), a.parent_name], [tr('Тариф'), a.camp_tariffs?.name]],
      note: approve ? tr('Ребенок будет записан на сбор, родитель получит уведомление (если они включены).') : tr('Родитель получит уведомление о решении (если они включены).'),
      confirmLabel: approve ? tr('Принять заявку') : tr('Отклонить заявку'),
      danger: !approve,
    });
    if (!ok) return;
    setBusy(a.id);
    setMsg(null);
    const r = await supabase.rpc('camp_application_decide', { aid: a.id, approve, note: (notes[a.id] ?? '').trim() || null });
    setBusy(null);
    if (r.error) return setMsg(campErr(r.error.message));
    setApps(null);
    setReload(n => n + 1);
  };

  if (!apps) return msg ? <p className="error">{msg}</p> : <Loading />;
  return (
    <>
      {dialog}
      {msg && <p className="error">{msg}</p>}
      {apps.length === 0 ? <EmptyState icon="users" title={tr('Заявок нет')} text={tr('Гостевые заявки появятся здесь.')} /> : apps.map(a => (
        <div className="ks-card" key={a.id} data-testid="application">
          <div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{a.child_name}</b><Pill tone={a.status === 'new' ? 'warning' : a.status === 'approved' ? 'success' : 'neutral'}>{APP_STATUS[a.status]}</Pill></div>
          <p className="muted" style={{ margin: '4px 0', overflowWrap: 'anywhere' }}>
            {tr('Родился {x}', { x: fmtDate(a.child_birth) })} · {a.parent_name} · {a.parent_phone} · {a.camp_tariffs?.name ?? tr('без тарифа')} · {when(a.created_at)}
          </p>
          {a.comment && <p style={{ margin: '4px 0', overflowWrap: 'anywhere' }}>{tr('Комментарий: {comment}', { comment: a.comment })}</p>}
          {a.decision_note && <p className="muted" style={{ margin: '4px 0', overflowWrap: 'anywhere' }}>{tr('Решение: {decision_note}', { decision_note: a.decision_note })}</p>}
          {a.status === 'new' && (
            <>
              <label className="field">{tr('Комментарий к решению')}<input value={notes[a.id] ?? ''} maxLength={500} onChange={e => setNotes({ ...notes, [a.id]: e.target.value })} /></label>
              <div className="two">
                <button type="button" className="ks-btn" disabled={busy === a.id} onClick={() => void decide(a, true)}>{tr('Принять')}</button>
                <button type="button" className="ks-btn secondary" disabled={busy === a.id} onClick={() => void decide(a, false)}>{tr('Отклонить')}</button>
              </div>
            </>
          )}
        </div>
      ))}
    </>
  );
}

// ===== Настройки: лимит, ссылка, условия отмены (44-45) =====
interface Period { from: string; to: string; text: string }

// Публичная ссылка: текст можно выделить, кнопка копирует; без доступа к буферу ссылка выделяется для ручного копирования (условие 99)
function CopyLink({ url, label = tr('Публичная ссылка:'), copyLabel = tr('Скопировать ссылку') }: { url: string; label?: string; copyLabel?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'error'>('idle');
  const ref = useRef<HTMLSpanElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setState('done');
      setTimeout(() => setState('idle'), 1800);
    } catch {
      const el = ref.current;
      const sel = window.getSelection();
      if (el && sel) { const r = document.createRange(); r.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(r); }
      setState('error');
    }
  };
  return (
    <div style={{ margin: '4px 0 8px' }}>
      <p className="muted" style={{ margin: '0 0 6px' }}>{label}</p>
      <span ref={ref} style={{ display: 'block', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{url}</span>
      <button type="button" className="ks-btn secondary sm" style={{ width: 'auto', marginTop: 8 }} aria-label={state === 'done' ? undefined : copyLabel} onClick={() => void copy()}>
        {state === 'done' ? tr('Скопировано') : tr('Скопировать')}
      </button>
      {state === 'error' && <p role="alert" className="muted" style={{ margin: '6px 0 0' }}>{tr('Не удалось скопировать, ссылка выделена')}</p>}
    </div>
  );
}

// Прием гостевых заявок со страницы сбора (#1223, 0480; docs/acceptance/camp-guest-web-ui.md, Э8–Э9). Включает владелец клуба сбора, право проверяет база.
interface Intake { open: boolean; can_change: boolean; blockers: string[]; accepting: boolean; waiting: number }
const BLOCKERS: Record<string, string> = {
  not_active: tr('сбор выключен'),
  no_link: tr('не указан адрес публичной ссылки'),
  started: tr('сбор уже начался'),
  deadline_passed: tr('прошел срок брони'),
  no_tariff: tr('нет действующего тарифа'),
  no_bot: tr('в паспорте клуба не указан бот Telegram'),
};
const isIntake = (v: unknown): v is Intake => {
  const s = v as Intake | null;
  return Boolean(s && typeof s === 'object' && typeof s.open === 'boolean' && typeof s.can_change === 'boolean' && Array.isArray(s.blockers));
};

export function CampGuestIntake({ camp }: { camp: CampLite }) {
  const [state, setState] = useState<Intake | 'loading' | 'hidden' | 'error'>('loading');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const { ask, dialog } = useConfirm();

  const load = useCallback(async () => {
    let next: Intake | 'hidden' | 'error' = 'error';
    try {
      const r = await supabase.rpc('camp_guest_intake_get', { p_camp: camp.id });
      if (r.error) next = r.error.code === '42501' || r.error.code === 'PGRST202' ? 'hidden' : 'error';
      else if (isIntake(r.data)) next = r.data;
    } catch { /* сбой сети: 'error' */ }
    if (live.current) setState(next);
  }, [camp.id]);
  useEffect(() => {
    live.current = true;
    void load();
    return () => { live.current = false; };
  }, [load]);

  if (state === 'hidden') return null;
  const s = typeof state === 'string' ? null : state;

  const change = async () => {
    if (!s || busy) return;
    const ok = await ask(s.open
      ? { title: tr('Закрыть прием гостевых заявок?'), lines: [[tr('Сбор'), camp.name], [tr('Ждут подтверждения в боте'), String(s.waiting)]], note: tr('Форма пропадет со страницы сбора, неподтвержденные заявки удалятся. Уже отправленные останутся в «Заявках».'), confirmLabel: tr('Закрыть прием'), danger: true }
      : { title: tr('Открыть прием гостевых заявок?'), lines: [[tr('Сбор'), camp.name]], note: tr('На странице сбора появится форма для детей, которые не занимаются в клубе. Место появляется только после вашего одобрения.'), confirmLabel: tr('Открыть прием') });
    if (!ok) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await supabase.rpc('camp_guest_intake_set', { p_camp: camp.id, p_open: !s.open });
      if (!r.error && isIntake(r.data)) { if (live.current) setState(r.data); }
      else {
        if (live.current) setMsg(r.error ? campErr(r.error.message) : campErr('network'));
        await load(); // показываем то, что на самом деле в базе
      }
    } catch {
      if (live.current) setMsg(campErr('network')); // ответ потерян: прием мог и переключиться
      await load();
    } finally {
      if (live.current) setBusy(false);
    }
  };

  return (
    <section aria-label={tr('Гостевые заявки')} data-testid="guest-intake">
      {dialog}
      <h3>{tr('Гостевые заявки')}</h3>
      {state === 'loading' ? <Loading card rows={1} /> : !s ? (
        <p role="alert" className="error">{tr('Не удалось загрузить состояние приема.')} <button type="button" className="link-btn" onClick={() => { setState('loading'); void load(); }}>{tr('Повторить')}</button></p>
      ) : (
        <>
          <div className="ks-line"><span>{tr('Прием со страницы сбора')}</span><Pill tone={s.accepting ? 'success' : s.open ? 'warning' : 'neutral'}>{s.accepting ? tr('Открыт') : s.open ? tr('Приостановлен') : tr('Закрыт')}</Pill></div>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Форма для детей, которые не занимаются в клубе. Семья подтверждает заявку в боте, решение принимаете вы в «Заявках».')}</p>
          {s.blockers.length > 0 && <p className="muted" style={{ margin: '4px 0' }}>{tr('Мешает приему: {list}.', { list: s.blockers.map(b => BLOCKERS[b] ?? tr('настройки сбора')).join(', ') })}</p>}
          {s.open && !s.accepting && s.blockers.length === 0 && <p className="muted" style={{ margin: '4px 0' }}>{tr('Мест нет, форма скрыта. Она вернется, когда место освободится.')}</p>}
          {s.open && <p className="muted" style={{ margin: '4px 0' }}>{tr('Ждут подтверждения в боте: {n}', { n: s.waiting })}</p>}
          {s.open && camp.slug && <CopyLink url={`${window.location.origin}/camp/${camp.slug}`} label={tr('Страница с формой:')} copyLabel={tr('Скопировать адрес страницы с формой')} />}
          {msg && <p role="alert" className="error">{msg}</p>}
          <button type="button" className="ks-btn secondary" disabled={busy || !s.can_change || (!s.open && s.blockers.length > 0)} onClick={() => void change()}>{s.open ? tr('Закрыть прием') : tr('Открыть прием')}</button>
          {!s.can_change && <p className="muted" style={{ margin: '4px 0' }}>{tr('Включает владелец')}</p>}
        </>
      )}
    </section>
  );
}

export function CampSettings({ camp, onPatched }: { camp: CampLite; onPatched: (p: Partial<CampLite>) => void }) {
  const club = useClub();
  const [cap, setCap] = useState(camp.capacity === null ? '' : String(camp.capacity));
  const [slug, setSlug] = useState(camp.slug ?? '');
  const [seats, setSeats] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState<number | null>(null);
  const [rows, setRows] = useState<Period[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [termsMsg, setTermsMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const notify = useClubSettings(camp.club_id, true);
  const notifyEnabled = campSignupNotifyOn(notify.values);

  const loadSeats = useCallback(() => {
    void supabase.rpc('camp_seats', { cid: camp.id }).then(r => setSeats(r.error || r.data === null || r.data === undefined ? null : Number(r.data)));
  }, [camp.id]);
  useEffect(() => { loadSeats(); }, [loadSeats]);
  useEffect(() => {
    void supabase.from('camp_cancel_terms').select('version, periods').eq('camp_id', camp.id).order('version', { ascending: false }).limit(1).then(r => {
      const t = ((r.data ?? []) as { version: number; periods: { from: string | null; to: string | null; text: string }[] }[])[0];
      if (t) {
        setVersion(t.version);
        setRows(t.periods.map(p => ({ from: p.from ?? '', to: p.to ?? '', text: p.text })));
      }
      setLoaded(true);
    });
  }, [camp.id]);

  const capNum = cap.trim() === '' ? null : Number(cap);
  const capOk = capNum === null || (Number.isInteger(capNum) && capNum >= 1);
  const slugClean = slug.trim().toLowerCase();
  const campLink = telegramLink(slugClean, club?.botUsername);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('camp_set_public', { cid: camp.id, sl: slugClean, cap: capNum });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: campErr(r.error.message) });
    setMsg({ ok: true, text: tr('Настройки сохранены.') });
    onPatched({ capacity: capNum, slug: slugClean || null });
    loadSeats();
  };

  const saveTerms = async () => {
    setBusy(true);
    setTermsMsg(null);
    const r = await supabase.rpc('camp_terms_save', { cid: camp.id, periods: rows.map(p => ({ from: p.from || null, to: p.to || null, text: p.text.trim() })) });
    setBusy(false);
    if (r.error) return setTermsMsg({ ok: false, text: campErr(r.error.message) });
    setVersion(Number(r.data));
    setTermsMsg({ ok: true, text: tr('Условия сохранены, версия {x}.', { x: String(r.data) }) });
  };
  const setRow = (i: number, patch: Partial<Period>) => setRows(rows.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const termsOk = rows.length > 0 && rows.every(p => p.text.trim() !== '' && !(p.from && p.to && p.to < p.from));

  return (
    <>
      {notify.loaded && (notify.clubId || notify.error) && (
        <p data-testid="camp-notify-status" className={notify.error || !notifyEnabled ? 'error' : 'muted'} role={notify.error || !notifyEnabled ? 'alert' : undefined} style={{ margin: '4px 0' }}>
          {notify.error
            ? tr('Не удалось проверить настройки уведомлений.')
            : notifyEnabled
              ? tr('Уведомления о новых записях на кэмпы включены.')
              : tr('Уведомления о новых записях на кэмпы выключены. Включите их в «Настройки клуба» → «Уведомления» → «Кэмпы».')}
        </p>
      )}
      <h3>{tr('Места и ссылка')}</h3>
      <label className="field">{tr('Лимит мест')}<input type="number" inputMode="numeric" min={1} step={1} value={cap} onChange={e => setCap(e.target.value)} /></label>
      <p className="muted" style={{ margin: '4px 0' }}>{tr('Пусто: без лимита.')}</p>
      {seats !== null && capNum !== null && <p className="muted" style={{ margin: '4px 0' }}>{tr('Свободно мест: {seats}', { seats })}</p>}
      <label className="field">{tr('Адрес публичной ссылки')}<input value={slug} maxLength={60} placeholder={tr('например, zima-2027')} onChange={e => setSlug(e.target.value)} /></label>
      <p className="muted" style={{ margin: '4px 0' }}>{tr('Короткое имя латиницей: оно становится концом ссылки ниже. Пусто: публичной ссылки нет.')}</p>
      {slugClean && (campLink
        ? <CopyLink url={campLink} />
        : <p className="muted" style={{ margin: '4px 0' }}>{tr('Ссылка появится, когда в «Настройки клуба» → «Паспорт клуба» указан бот Telegram.')}</p>)}
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
      <button type="button" className="ks-btn" disabled={busy || !capOk} onClick={() => void save()}>{tr('Сохранить настройки')}</button>

      <CampGuestIntake key={`${camp.id}:${camp.slug ?? ''}:${camp.capacity ?? ''}`} camp={camp} />

      <CampChatSettings key={camp.id} campId={camp.id} />

      <h3>{tr('Условия отмены')}</h3>
      <p className="muted" style={{ margin: '4px 0' }}>{version === null ? (loaded ? tr('Условия еще не заданы.') : '') : tr('Версия условий: {version}', { version })}</p>
      {rows.map((p, i) => (
        <div className="ks-card" key={i}>
          <div className="two">
            <label className="field">{tr('С')}<input type="date" aria-label={tr('Период с')} value={p.from} onChange={e => setRow(i, { from: e.target.value })} /></label>
            <label className="field">{tr('По')}<input type="date" aria-label={tr('Период по')} value={p.to} min={p.from || undefined} onChange={e => setRow(i, { to: e.target.value })} /></label>
          </div>
          <ExpandableTextarea label={tr('Текст периода')} rows={2} maxLength={500} value={p.text} onChange={v => setRow(i, { text: v })} />
          <button type="button" className="ks-btn secondary" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{tr('Убрать период')}</button>
        </div>
      ))}
      <button type="button" className="ks-btn secondary" disabled={rows.length >= 10} onClick={() => setRows([...rows, { from: '', to: '', text: '' }])}>{tr('Добавить период')}</button>
      {termsMsg && <p className={termsMsg.ok ? 'muted' : 'error'}>{termsMsg.text}</p>}
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn" disabled={busy || !termsOk} onClick={() => void saveTerms()}>{tr('Сохранить условия')}</button>
    </>
  );
}

// ===== Документы (46) =====
interface Doc { id: string; doc_id: string; title: string; version: number; status: 'pending' | 'ready' | 'failed'; size_bytes: number; created_at: string; ready_at: string | null; removed_at: string | null }
const DOC_STATUS: Record<Doc['status'], string> = { ready: tr('опубликован'), pending: tr('загружается'), failed: tr('не загружен') };
const kb = (n: number) => (n >= 1024 * 1024 ? tr('{toFixed} МБ', { toFixed: (n / 1024 / 1024).toFixed(1) }) : tr('{x} КБ', { x: Math.max(1, Math.round(n / 1024)) }));

export function CampDocuments({ camp }: { camp: CampLite }) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<Doc | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [inputKey, setInputKey] = useState(0);
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    void supabase.rpc('camp_document_admin_list', { cid: camp.id }).then(r => {
      if (r.error) return setMsg({ ok: false, text: campErr(r.error.message) });
      setDocs((r.data ?? []) as Doc[]);
    });
  }, [camp.id, reload]);

  // «Последняя» версия цепочки: ей доступны замена и снятие
  const latest = (d: Doc) => !d.removed_at && d.status === 'ready' && !(docs ?? []).some(x => x.doc_id === d.doc_id && x.status === 'ready' && x.version > d.version);

  const pick = (f: File | undefined) => {
    setFile(f ?? null);
    setFileErr(f ? checkPdfFile(f) : null);
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    const r = await uploadCampDoc({ camp: camp.id, title: replacing ? replacing.title : title, replaces: replacing?.id, file });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: campErr(r.error) });
    setMsg({ ok: true, text: tr('Документ загружен.') });
    setTitle('');
    setFile(null);
    setReplacing(null);
    setInputKey(k => k + 1);
    setDocs(null);
    setReload(n => n + 1);
  };
  const [fallback, setFallback] = useState<string | null>(null);
  const remove = async (d: Doc) => {
    const ok = await ask({ title: tr('Снять документ?'), lines: [[tr('Документ'), d.title], [tr('Версия'), String(d.version)]], note: tr('Документ исчезнет у участников вместе со всеми версиями. В истории он останется.'), confirmLabel: tr('Снять документ'), danger: true });
    if (!ok) return;
    const r = await supabase.rpc('camp_document_remove', { did: d.id });
    if (r.error) return setMsg({ ok: false, text: campErr(r.error.message) });
    setDocs(null);
    setReload(n => n + 1);
  };
  const open = async (d: Doc) => {
    setMsg(null);
    setFallback(null);
    const r = await openCampDoc(d.id);
    if (!r.ok) return setMsg({ ok: false, text: campErr(r.error) });
    setFallback(r.fallbackUrl);
  };

  return (
    <>
      {dialog}
      <p className="muted" style={{ margin: '10px 0' }}>{tr('PDF до 10 МБ. Участники видят только последнюю версию и только пока они подтверждены на сборе.')}</p>
      {!docs ? <Loading /> : docs.length === 0 ? <EmptyState icon="users" title={tr('Документов нет')} text={tr('Загрузите первый документ ниже.')} /> : docs.map(d => (
        <div className="ks-card" key={d.id}>
          <ListRow title={d.title} sub={[tr('версия {version}', { version: d.version }), d.removed_at ? tr('снят') : DOC_STATUS[d.status], kb(d.size_bytes), when(d.created_at)]} />
          <div className="two">
            {d.status === 'ready' && <button type="button" className="ks-btn secondary" onClick={() => void open(d)}>{tr('Открыть')}</button>}
            {latest(d) && <button type="button" className="ks-btn secondary" onClick={() => { setReplacing(d); setMsg(null); }}>{tr('Заменить')}</button>}
            {latest(d) && <button type="button" className="ks-btn secondary" onClick={() => void remove(d)}>{tr('Снять')}</button>}
          </div>
        </div>
      ))}
      <h3>{replacing ? tr('Новая версия: {title}', { title: replacing.title }) : tr('Новый документ')}</h3>
      {replacing ? <button type="button" className="ks-btn secondary" onClick={() => setReplacing(null)}>{tr('Отменить замену')}</button> : (
        <label className="field">{tr('Название документа')}<input value={title} maxLength={120} onChange={e => setTitle(e.target.value)} /></label>
      )}
      <label className="field">{tr('Файл PDF')}<input key={inputKey} type="file" accept="application/pdf,.pdf" onChange={e => pick(e.target.files?.[0])} /></label>
      {fileErr && <p className="error">{fileErr}</p>}
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
      {fallback && <p><a href={fallback} target="_blank" rel="noopener">{tr('Открыть файл')}</a></p>}
      <button type="button" className="ks-btn" disabled={busy || !file || !!fileErr || (!replacing && !title.trim())} onClick={() => void upload()}>{replacing ? tr('Загрузить новую версию') : tr('Загрузить')}</button>
    </>
  );
}

// ===== Рассылки (47) =====
type Kind = 'participants' | 'info' | 'reminder' | 'unregistered';
interface Preview { recipients: number; messages: number; list: { name: string }[]; blocked: { name: string; reason: string }[]; sample: string | null; token: string; unreachable: number | null; enabled: boolean }
interface Entry { id: string; kind: Kind; body: string | null; recipients: number; author_name: string | null; created_at: string; pending: number; sent: number; failed: number; skipped?: number; cleared: number }
// children: дети родителя (0354, #969); до применения 0354 поля нет, строка показывает только имя
interface Result { name: string; state: 'pending' | 'sent' | 'failed' | 'skipped' | 'cleared'; error: string | null; children?: string | null }
// participants (0187) по умолчанию: сообщение по сбору не уходит всему клубу случайно (условия 69-71)
const KIND: Record<Kind, string> = { participants: tr('Записанным на сбор'), unregistered: tr('Не записанным на сбор'), info: tr('Всем родителям клуба'), reminder: tr('Напоминание об оплате') };
const BLOCKED: Record<string, string> = { notifications_off: tr('выключены уведомления бота'), daily_limit: tr('уже три сообщения рассылок за сутки') };
const plural = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? tr('получателю') : tr('получателям'));
const resultText = (r: Result) => (r.state === 'sent' ? tr('отправлено') : r.state === 'failed' ? `${tr('не доставлено')}${r.error ? ` (${r.error})` : ''}` : r.state === 'pending' ? tr('ждет отправки') : r.state === 'skipped' ? tr('не отправлено: нет согласия') : tr('очищено из очереди'));

export function CampBroadcasts({ camp }: { camp: CampLite }) {
  return <CampBroadcastForm key={camp.id} camp={camp} />;
}

function CampBroadcastForm({ camp }: { camp: CampLite }) {
  const [kind, setKind] = useState<Kind>('participants');
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [journal, setJournal] = useState<Entry[] | null>(null);
  const [results, setResults] = useState<Record<string, Result[]>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    void supabase.rpc('camp_broadcast_list', { cid: camp.id }).then(r => {
      if (r.error) return setMsg({ ok: false, text: campErr(r.error.message) });
      setJournal((r.data ?? []) as Entry[]);
    });
  }, [camp.id, reload]);

  const version = useRef(0);
  const alive = useRef(true);
  const sendLock = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; version.current++; };
  }, []);
  const body = text.trim() || null;
  const edit = (f: () => void) => { version.current++; f(); setPreview(null); setMsg(null); };

  const doPreview = async () => {
    if (sendLock.current) return;
    const request = ++version.current;
    setBusy(true);
    setPreview(null);
    setMsg(null);
    try {
      const r = await supabase.rpc('camp_broadcast_preview', { cid: camp.id, k: kind, b: body });
      if (!alive.current || request !== version.current) return;
      if (r.error) return setMsg({ ok: false, text: campErr(r.error.message) });
      setPreview(r.data as Preview);
    } catch (e) {
      if (alive.current && request === version.current) setMsg({ ok: false, text: e instanceof Error ? campErr(e.message) : campErr(String(e)) });
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const send = async () => {
    if (!preview || sendLock.current || busy) return;
    const request = version.current;
    sendLock.current = true;
    try {
      const ok = await ask({
        title: tr('Отправить рассылку?'),
        lines: [[tr('Сбор'), camp.name], [tr('Вид'), KIND[kind]], [tr('Сообщений'), String(preview.recipients)]],
        note: tr('Сообщения уйдут сразу. Отменить рассылку после отправки нельзя.'),
        confirmLabel: tr('Отправить'),
      });
      if (!ok || !alive.current || request !== version.current) return;
      setBusy(true);
      const r = await supabase.rpc('camp_broadcast_send', { cid: camp.id, k: kind, b: body, expected: preview.recipients, tok: preview.token });
      if (!alive.current) return;
      if (request === version.current) setPreview(null);
      if (r.error) {
        if (request === version.current) setMsg({ ok: false, text: campErr(r.error.message) });
        return;
      }
      if (request === version.current) setMsg({ ok: true, text: tr('Рассылка поставлена в очередь: {x}.', { x: (r.data as { recipients: number }).recipients }) });
      setJournal(null);
      setReload(n => n + 1);
    } catch (e) {
      if (alive.current && request === version.current) setMsg({ ok: false, text: e instanceof Error ? campErr(e.message) : campErr(String(e)) });
    } finally {
      sendLock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const showResult = async (id: string) => {
    if (results[id]) return setResults(({ [id]: _, ...rest }) => rest);
    const r = await supabase.rpc('camp_broadcast_recipients', { bid: id });
    if (r.error) return setMsg({ ok: false, text: campErr(r.error.message) });
    setResults({ ...results, [id]: (r.data ?? []) as Result[] });
  };

  return (
    <>
      {dialog}
      <p className="muted" style={{ margin: '10px 0' }}>{tr('Рассылка уходит только после предпросмотра и вашего подтверждения. Каждый родитель получает свое сообщение, недоступного родителя другим членом семьи не заменяют.')}</p>
      <Segmented mode="filter" wrap label={tr('Вид рассылки')} value={kind} onChange={v => edit(() => setKind(v))} items={[{ value: 'participants', label: KIND.participants }, { value: 'unregistered', label: KIND.unregistered }, { value: 'info', label: KIND.info }, { value: 'reminder', label: KIND.reminder }]} />
      <ExpandableTextarea label={tr('Текст рассылки')} rows={4} maxLength={1000} value={text} placeholder={kind === 'reminder' ? tr('Необязательно: добавится к напоминанию') : kind === 'participants' ? tr('Сообщение семьям записанных участников') : kind === 'unregistered' ? tr('Сообщение родителям, чьи дети еще не записаны') : tr('Сообщение родителям клуба')} onChange={v => edit(() => setText(v))} />
      {kind === 'reminder' && <p className="ks-muted ks-reminder-note">{tr('Имя ребенка и его долг добавляются автоматически для каждой семьи. Ваш текст будет ниже, одинаковым для всех.')}</p>}
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
      <button type="button" className="ks-btn secondary" disabled={busy || (kind !== 'reminder' && !text.trim())} onClick={() => void doPreview()}>{tr('Предпросмотр')}</button>
      {preview && (
        <div className="ks-card" style={{ marginTop: 10 }}>
          <b>{tr('Получателей: {recipients}', { recipients: preview.recipients })}</b>
          {preview.sample && (kind === 'reminder' ? (
            <details className="ks-reminder-example">
              <summary>{tr('Пример сообщения для одной семьи')}</summary>
              <pre>{preview.sample}</pre>
            </details>
          ) : <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: '8px 0' }}>{preview.sample}</pre>)}
          {preview.recipients > 0 && (
            <>
              <p className="muted" style={{ margin: '4px 0' }}>{tr('Список получателей')}</p>
              <ul aria-label={tr('Получатели')} style={{ margin: 0, paddingLeft: 18 }}>{preview.list.map((p, i) => <li key={i}>{p.name}</li>)}</ul>
            </>
          )}
          {preview.blocked.length > 0 && (
            <>
              <p className="muted" style={{ margin: '8px 0 4px' }}>{tr('Не получат сообщение (другим членом семьи не заменяются)')}</p>
              <ul aria-label={tr('Не получат сообщение')} style={{ margin: 0, paddingLeft: 18 }}>{preview.blocked.map((p, i) => <li key={i}>{`${p.name}: ${BLOCKED[p.reason] ?? p.reason}`}</li>)}</ul>
            </>
          )}
          {preview.unreachable !== null && preview.unreachable > 0 && <p className="muted">{kind === 'participants' ? tr('Записанных участников, до семьи которых рассылка не дойдет: {unreachable}', { unreachable: preview.unreachable }) : tr('Должников, до которых рассылка не дойдет: {unreachable}', { unreachable: preview.unreachable })}</p>}
          {!preview.enabled && <p className="error">{tr('Уведомления по сборам выключены. Отправка недоступна, пока их не включит владелец.')}</p>}
          {preview.enabled && preview.recipients === 0 && <p className="muted">{tr('Получателей нет, отправлять некому.')}</p>}
          {preview.enabled && preview.recipients > 0 && (
            <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={busy} onClick={() => void send()}>{tr('Отправить {recipients} {x}', { recipients: preview.recipients, x: plural(preview.recipients) })}</button>
          )}
        </div>
      )}

      <h3>{tr('Журнал рассылок')}</h3>
      {!journal ? <Loading /> : journal.length === 0 ? <p className="muted">{tr('Рассылок еще не было.')}</p> : journal.map(e => (
        <div className="ks-card" key={e.id}>
          <div className="ks-line"><b>{KIND[e.kind]}</b><span className="muted">{when(e.created_at)}{e.author_name ? ` · ${e.author_name}` : ''}</span></div>
          {e.body && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: '6px 0' }}>{e.body}</p>}
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Получателей {recipients}: ждет {pending}, отправлено {sent}, не доставлено {failed}{x}, очищено {cleared}', { recipients: e.recipients, pending: e.pending, sent: e.sent, failed: e.failed, x: e.skipped ? tr(', не отправлено из-за согласия {skipped}', { skipped: e.skipped }) : '', cleared: e.cleared })}</p>
          <button type="button" className="ks-btn secondary" onClick={() => void showResult(e.id)}>{tr('Результат')}</button>
          {results[e.id] && <ul aria-label={tr('Результат по получателям')} style={{ margin: '8px 0 0', paddingLeft: 18, overflowWrap: 'anywhere' }}>{results[e.id].map((r, i) => <li key={i}>{`${r.name}${r.children ? ` (${r.children})` : ''}: ${resultText(r)}`}</li>)}</ul>}
        </div>
      ))}
    </>
  );
}

