import { useEffect, useRef, useState } from 'react';
import { locale, tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { clubDay, clubCity, intlZone } from '../lib/clubTime';
import { useNav, useNavState } from '../nav';
import { BackNav } from '../ui/nav';
import { SkeletonRows } from '../ui/components';
import './NotificationJournal.css';

type State = 'pending' | 'sent' | 'failed' | 'skipped';
type Person = { id: string; name: string | null };
type Common = {
  id: string;
  recipient: string;
  name: string | null;
  created: string;
  sent: string | null;
  kind: string;
  state: State;
  attempts: number;
  reason: string | null;
  hidden: boolean;
};
type Row = Common & { preview: string; old: boolean; stalled: boolean };
type Detail = Common & { body: string };
type Summary = Record<State | 'total' | 'old' | 'stalled', number> & { oldest: string | null };
type Cursor = { created: string; id: string; as_of: string };
type Page = {
  updated: string;
  summary: Summary;
  people: Person[];
  kinds: string[];
  rows: Row[];
  next_cursor: Cursor | null;
};
type Filters = {
  from_day: string | null;
  to_day: string | null;
  p_state: State | null;
  p_kind: string | null;
  recipient_id: string | null;
  old_only: boolean;
};
// 0461: both null are the server's rolling last seven days, not calendar dates.
const initial = (fromAttention = false): Filters => ({
  from_day: fromAttention ? null : clubDay(),
  to_day: fromAttention ? null : clubDay(),
  p_state: fromAttention ? 'failed' : null,
  p_kind: null,
  recipient_id: null,
  old_only: false,
});
const dayLabel = (day: string) =>
  new Date(day + 'T12:00Z').toLocaleDateString(locale(), { timeZone: 'UTC', dateStyle: 'medium' });
const stamp = (v: string | null) =>
  v ? new Date(v).toLocaleString(locale(), { timeZone: intlZone(), dateStyle: 'medium', timeStyle: 'short' }) : '—';
const who = (p: Person) => (p.name || tr('Получатель')) + ' · ' + p.id.slice(-6);
const secondary = 'ks-btn secondary';
function states() {
  return { pending: tr('В очереди'), sent: tr('Telegram принял'), failed: tr('Ошибка'), skipped: tr('Пропущено') };
}
function reason(key: string) {
  const reasons: Record<string, string> = {
    consent: tr('Нет подтвержденного доступа к данным ребенка'),
    check: tr('Не удалось проверить доступ'),
    stalled: tr('Обработка не завершилась, результат неизвестен'),
    blocked: tr('Бот заблокирован'),
    chat: tr('Чат недоступен'),
    rate: tr('Ограничение частоты отправки'),
    timeout: tr('Время ожидания истекло, результат неизвестен'),
  };
  return reasons[key] ?? tr('Причина не определена');
}
function kind(k: string) {
  const names: Record<string, string> = {
    lead: tr('Заявка в клуб'),
    link_request: tr('Запрос на привязку'),
    link_decided: tr('Решение о привязке'),
    data_request: tr('Запрос на удаление данных'),
    data_request_done: tr('Удаление данных завершено'),
    coach_assigned: tr('Назначение тренера'),
    eq_order: tr('Заказ экипировки'),
    eq_order_parent: tr('Статус заказа экипировки'),
    booking_confirm: tr('Подтверждение записи'),
    booking_auto: tr('Автоматическая запись'),
    booking_open: tr('Открытие записи'),
    booking_changed: tr('Изменение записи'),
    booking_cancelled: tr('Отмена записи'),
    booking_extra_invite: tr('Приглашение на дополнительную тренировку'),
    first_wave_friday: tr('Первая волна записи'),
    waitlist_offer: tr('Предложение места'),
    waitlist_moved: tr('Изменение очереди ожидания'),
    rsvp_reschedule: tr('Перенос матча'),
    rsvp_reminder: tr('Напоминание о матче'),
    rsvp_cancel: tr('Отмена матча'),
    rsvp_update: tr('Изменение матча'),
    rsvp_removed: tr('Отзыв приглашения на матч'),
    camp_application: tr('Заявка на сбор'),
    camp_application_decision: tr('Решение по заявке на сбор'),
    camp_document: tr('Документ сбора'),
    camp_broadcast_info: tr('Рассылка сбора'),
    camp_broadcast_reminder: tr('Напоминание по сбору'),
    camp_broadcast_participants: tr('Рассылка участникам сбора'),
    rsvp_invite: tr('Приглашение на матч'),
    booking: tr('Запись на тренировку'),
    camp_signup: tr('Запись на сбор'),
    camp_cancel: tr('Отмена записи на сбор'),
    payment: tr('Оплата'),
    bonus: tr('Баллы'),
    debt_reminder: tr('Напоминание об оплате'),
    schedule_change: tr('Изменение расписания'),
    competition_invite: tr('Приглашение на соревнование'),
    competition_update: tr('Изменение условий соревнования'),
    competition_removed: tr('Отзыв приглашения на соревнование'),
    competition_cancel: tr('Отмена соревнования'),
    camp_diary: tr('Дневник сборов'),
    subscription_thanks: tr('Благодарность за оплату'),
    link_reminder: tr('Напоминание о привязке'),
    coach_changes: tr('Изменения у групп тренера'),
    coach_marks: tr('Неотмеченные тренировки'),
    eq_digest: tr('Сводка заказов экипировки'),
  };
  return Object.hasOwn(names, k) ? names[k] : tr('Другой тип');
}
function Header({ item: x }: { item: Common }) {
  return (
    <>
      <span className="nj-line">
        <strong>{kind(x.kind)}</strong>
        <span className={'nj-state ' + x.state}>{states()[x.state]}</span>
      </span>
      <span>{who({ id: x.recipient, name: x.name })}</span>
      <small>
        {stamp(x.created)} · {tr('Выдач в обработку')}
        {' '}
        {x.attempts}
      </small>
      {x.sent && (
        <small>
          {tr('Telegram принял')} · {stamp(x.sent)}
        </small>
      )}
      {x.reason && <strong className="nj-warning">{reason(x.reason)}</strong>}
    </>
  );
}
function Card({ item: x }: { item: Detail }) {
  return (
    <article>
      <Header item={x} />
      <h2>{tr('Сообщение')}</h2>
      <div className="nj-content">{x.hidden ? tr('Текст скрыт') : x.body}</div>
    </article>
  );
}
function Period({
  value,
  denied,
  kinds,
  apply,
  reset,
}: {
  value: Filters;
  denied: () => void;
  kinds: string[];
  apply: (f: Filters) => void;
  reset: () => void;
}) {
  const [draft, edit] = useState(value),
    [query, find] = useState(''),
    [options, list] = useState<Person[]>([]),
    [error, fail] = useState(false),
    [tick, retry] = useState(0);
  const [busy, wait] = useState(false);
  const rolling = draft.from_day === null && draft.to_day === null;
  const valid = rolling || (
    !!draft.from_day &&
    !!draft.to_day &&
    draft.from_day <= draft.to_day &&
    Date.parse(draft.to_day) - Date.parse(draft.from_day) <= 30 * 86400000);
  useEffect(() => {
    let live = true;
    fail(false);
    list([]);
    const text = query.trim();
    wait(valid && text.length >= 2);
    if (!valid || text.length < 2) return;
    const timer = setTimeout(async () => {
      try {
        const r = await supabase.rpc('notification_journal_page', {
          from_day: draft.from_day,
          to_day: draft.to_day,
          name_query: text,
          page_size: 1,
        });
        if (live && r.error?.code === '42501') {
          denied();
          return;
        }
        if (r.error || !r.data) throw Error();
        if (live) list(r.data.people);
      } catch {
        if (live) fail(true);
      } finally {
        if (live) wait(false);
      }
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, draft.from_day, draft.to_day, tick, valid]);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) apply(draft);
      }}
    >
      <div className="nj-line">
        {[1, 7, 30].map((n) => (
          <button
            key={n}
            type="button"
            className={secondary}
            onClick={() => {
              const end = clubDay();
              edit({
                ...draft,
                to_day: n === 7 ? null : end,
                from_day: n === 7 ? null : new Date(Date.parse(end) - (n - 1) * 86400000).toISOString().slice(0, 10),
              });
            }}
          >
            {n === 1 ? tr('Сегодня') : n === 7 ? tr('Последние 7 дней') : tr('30 дней')}
          </button>
        ))}
      </div>
      {!rolling && <>
      <label>
        {tr('Начало периода')}
        <input type="date" required value={draft.from_day ?? ''} onChange={(e) => edit({ ...draft, from_day: e.target.value })} />
      </label>
      <label>
        {tr('Конец периода')}
        <input type="date" required value={draft.to_day ?? ''} onChange={(e) => edit({ ...draft, to_day: e.target.value })} />
      </label>
      </>}
      {!valid && <p role="alert">{tr('Выберите период от 1 до 31 дня')}</p>}
      <label>
        {tr('Тип')}
        <select value={draft.p_kind ?? ''} onChange={(e) => edit({ ...draft, p_kind: e.target.value || null })}>
          <option value="">{tr('Все')}</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {kind(k)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {tr('Получатель')}
        <input
          type="search"
          autoComplete="off"
          maxLength={80}
          placeholder={tr('Введите хотя бы два символа')}
          value={query}
          onChange={(e) => {
            find(e.target.value);
            edit({ ...draft, recipient_id: null });
          }}
        />
      </label>
      {busy && <small>{tr('Загрузка…')}</small>}
      {error ? (
        <button type="button" className={secondary} onClick={() => retry((x) => x + 1)}>
          {tr('Повторить поиск')}
        </button>
      ) : (
        query.trim().length >= 2 &&
        !busy &&
        !options.length &&
        valid && <small>{tr('Получателей за этот период не найдено')}</small>
      )}
      {options.map((p) => (
        <button
          type="button"
          key={p.id}
          className={draft.recipient_id === p.id ? 'ks-btn' : secondary}
          onClick={() => edit({ ...draft, recipient_id: p.id })}
        >
          {who(p)}
        </button>
      ))}
      {draft.recipient_id && (
        <button
          type="button"
          className={secondary}
          onClick={() => {
            find('');
            edit({ ...draft, recipient_id: null });
          }}
        >
          {tr('Все получатели')}
        </button>
      )}
      <button className="ks-btn" disabled={!valid || (!!query.trim() && !draft.recipient_id)}>
        {tr('Применить')}
      </button>
      <button type="button" className={secondary} onClick={reset}>
        {tr('Сбросить фильтры')}
      </button>
    </form>
  );
}
export default function NotificationJournal() {
  const nav = useNav();
  const detail = nav.top.screen === 'journal.detail';
  const sectionEntry = Math.max(0, nav.entries.findIndex(e => e.screen === 'section' && e.params.id === 'journal'));
  const [origin] = useNavState('journal.origin', 'menu', { entry: sectionEntry });
  const fromAttention = origin === 'failed7';
  const [defaultFilters] = useState(() => initial(fromAttention));
  const [filters, set] = useNavState<Filters>('journal.filters', defaultFilters, { entry: sectionEntry }),
    [show, toggle] = useState(false),
    [page, display] = useState<Page>(),
    [item, view] = useState<Detail | null>();
  const [request, load] = useState<{ cursor?: Cursor; id?: string }>({});
  const [failed, fail] = useState(false),
    [busy, wait] = useState(true),
    [denied, deny] = useState(false);
  const [backgrounded, hide] = useState(false);
  const id = useRef<string | undefined>(undefined);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const focusOnReturn = useRef(false);
  useEffect(() => {
    if (!detail && page && focusOnReturn.current) {
      if (id.current) rows.current.get(id.current)?.focus({ preventScroll: true });
      focusOnReturn.current = false;
    }
  }, [detail, page]);
  useEffect(() => {
    function resume() {
      const off = document.visibilityState === 'hidden';
      hide(off);
      display(undefined);
      view(undefined);
      toggle(false);
      if (!off) load({});
    }
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, []);
  useEffect(() => {
    if (backgrounded || denied) return;
    if (detail && !id.current) {
      nav.back();
      return;
    }
    let live = true;
    const key = detail ? id.current : undefined;
    const cursor = detail || request.id ? undefined : request.cursor;
    if (!detail && request.id && page) {
      wait(false);
      fail(false);
      return;
    }
    wait(true);
    fail(false);
    void (async () => {
      try {
        const r = key
          ? await supabase.rpc('notification_journal_detail', { notification_id: key })
          : await supabase.rpc('notification_journal_page', { ...filters, p_cursor: cursor ?? null });
        if (!live) return;
        if (r.error?.code === '42501') {
          revoke();
          return;
        }
        if (r.error) throw Error();
        if (key) {
          view(r.data as Detail | null);
          if (!r.data) display(undefined);
        } else {
          const p = r.data as Page;
          if (!p?.summary || !Array.isArray(p.rows)) throw Error();
          display((old) =>
            cursor && old ? { ...p, rows: [...new Map([...old.rows, ...p.rows].map((x) => [x.id, x])).values()] } : p,
          );
        }
      } catch {
        if (live) fail(true);
      } finally {
        if (live) wait(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [filters, request, detail, backgrounded, denied]);
  function revoke() {
    deny(true);
    display(undefined);
    view(undefined);
    toggle(false);
    id.current = undefined;
    set(initial(fromAttention));
    load({});
  }
  function apply(f: Filters) {
    set(f);
    display(undefined);
    toggle(false);
    load({});
  }
  function open(row: Row) {
    id.current = row.id;
    focusOnReturn.current = true;
    view(undefined);
    fail(false);
    wait(true);
    load({ id: row.id });
    nav.push('journal.detail');
  }
  const s = page?.summary;
  return (
    <main className="page journal">
      {detail && (
        <BackNav
          managed
          onBack={() => {
            nav.back();
            if (!page || item === null) load({});
          }}
        />
      )}
      <h1>{tr('Журнал уведомлений')}</h1>
      <p className="muted">
        {tr('Только сообщения из очереди. Telegram принял запрос — доставка на устройство и прочтение не подтверждены.')}
      </p>
      {denied ? (
        <p role="alert">{tr('Журнал недоступен')}</p>
      ) : (
        !backgrounded && (
          <>
            {failed && (
              <div role="alert">
                {tr('Не удалось загрузить журнал')}
                <button className={secondary} onClick={() => load({ ...request })}>
                  {tr('Повторить загрузку')}
                </button>
              </div>
            )}
            {busy && <div role="status" aria-label={tr('Загрузка…')}>{!page || detail ? <SkeletonRows count={3} avatar={false} /> : <p>{tr('Загрузка…')}</p>}</div>}
            {detail ? (
              item ? (
                <Card item={item} />
              ) : item === null ? (
                <p>{tr('Запись больше недоступна')}</p>
              ) : null
            ) : (
              <>
                <div className="nj-line">
                  <button className={secondary} onClick={() => toggle(!show)}>
                    {show ? tr('Закрыть') : tr('Фильтры')}
                  </button>
                  <button className={secondary} disabled={busy} onClick={() => load({})}>
                    {tr('Обновить')}
                  </button>
                </div>
                {show && <Period value={filters} denied={revoke} kinds={page?.kinds ?? []} apply={apply} reset={() => apply(initial(fromAttention))} />}
                <small>
                  {filters.from_day === null || filters.to_day === null ? tr('Последние 7 дней') : dayLabel(filters.from_day) + (filters.from_day !== filters.to_day ? ' — ' + dayLabel(filters.to_day) : '')} · {clubCity()}
                  {filters.p_kind && ' · ' + kind(filters.p_kind)}
                  {filters.recipient_id && ' · …' + filters.recipient_id.slice(-6)}
                </small>
                {page && s && (
                  <>
                    <div className="nj-summary">
                      {(['total', 'pending', 'sent', 'failed', 'skipped', 'old'] as const).map((k) => (
                        <button
                          key={k}
                          aria-pressed={filters.old_only ? k === 'old' : (filters.p_state ?? 'total') === k}
                          onClick={() =>
                            apply({ ...filters, p_state: k === 'total' || k === 'old' ? null : k, old_only: k === 'old' })
                          }
                        >
                          <b>{s[k]}</b>
                          {k === 'total' ? tr('Все') : k === 'old' ? tr('Дольше 15 минут') : states()[k]}
                        </button>
                      ))}
                    </div>
                    {s.oldest && (
                      <small>
                        {tr('Самое раннее в очереди')} · {stamp(s.oldest)}
                      </small>
                    )}
                    {s.stalled > 0 && (
                      <strong className="nj-warning">
                        {tr('Риск зависания')} · {s.stalled}
                      </strong>
                    )}
                    <small>
                      {tr('Обновлено')} · {stamp(page.updated)}
                    </small>
                    {!page.rows.length && (
                      <article>
                        {tr(
                          'Нет уведомлений по выбранным фильтрам',
                        )}
                        <button className={secondary} onClick={() => apply(initial(fromAttention))}>
                          {tr('Сбросить фильтры')}
                        </button>
                      </article>
                    )}
                    {page.rows.map((x) => (
                      <button className="nj-row" key={x.id} ref={el => { if (el) rows.current.set(x.id, el); else rows.current.delete(x.id); }} onClick={() => open(x)}>
                        <Header item={x} />
                        <span>{x.hidden ? tr('Текст скрыт') : x.preview}</span>
                        {x.stalled && <strong>{tr('Риск зависания')}</strong>}
                      </button>
                    ))}
                    {page.next_cursor && !failed && (
                      <button className={secondary} disabled={busy} onClick={() => load({ cursor: page.next_cursor! })}>
                        {tr('Показать еще')}
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )
      )}
    </main>
  );
}
