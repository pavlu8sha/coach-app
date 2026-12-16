import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { tbilisiToday } from '../lib/campAttention';
import { useNav } from '../nav';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { lang, tr } from '../i18n';
import './CampDiary.css';

type Named = { id: string; name: string };
type Choice = Named & { notify: boolean };
type Body = Record<string, unknown>;
type Category = Named & { enabled: boolean; winner: boolean; room: boolean; team: string | null };
type Book = {
  role: 'admin' | 'owner' | 'coach';
  name: string;
  me: string;
  start: string;
  end: string;
  revision: number;
  version: number;
  phase: 'new' | 'draft' | 'ready' | 'published' | 'correction';
  people: (Named & { last: string | null; guest: boolean })[];
  staff: (Named & { enabled: boolean })[];
  units: (Named & { kind: string })[];
  categories: Category[];
  moves: { participant: string; kind: string; day: string; unit: string | null }[];
  presence: { participant: string; day: string; present: boolean }[];
  marks: { subject: string; author: string; day: string; nomination: string; value: number }[];
  ranking: { nid: string; subject: string; days: number; scored: number; place: number | null; value: number | null }[];
  authors: Record<string, string>;
  history: { revision: number; actor: string; operation: string; body: Body; previous: Body | null; created: string }[];
};
type Family = {
  started: boolean;
  version: number;
  children: (Choice & {
    guest: boolean;
    results:
      | {
          name: string;
          unit: string | null;
          room: boolean;
          winner: boolean;
          start: string;
          end: string;
          value: number | null;
          days: { day: string; value: number | null }[] | null;
          qualified: boolean;
          average: number | null;
          best: number | null;
        }[]
      | null;
  })[];
};
function shortDate(day: string) {
  return day
    ? new Date(day + 'T12:00:00Z').toLocaleDateString(lang(), { day: 'numeric', month: 'short', timeZone: 'Asia/Tbilisi' })
    : '';
}
const btn = 'ks-btn secondary';
function useDiary<T>(rpc: string, cid?: string) {
  const [data, set] = useState<T>();
  const [failed, fail] = useState(false);
  const [refreshing, refresh] = useState(false);
  const [tick, bump] = useState(0);
  const reload = () => {
    fail(false);
    if (rpc !== 'camp_diary_read') set(undefined);
    refresh(true);
    bump((n) => n + 1);
  };
  useEffect(() => {
    let live = true;
    if (rpc !== 'camp_diary_read') set(undefined);
    fail(false);
    void (async () => {
      try {
        const r = await supabase.rpc(rpc, cid ? { cid } : {});
        if (r.error || r.data == null) throw Error();
        if (live) set(r.data as T);
      } catch {
        if (live) {
          set(undefined);
          fail(true);
        }
      } finally {
        if (live) refresh(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [rpc, cid, tick]);
  const status = failed ? (
    <div role="alert">
      {tr('Не удалось загрузить дневник')}
      <button className={btn} onClick={reload}>
        {tr('Повторить')}
      </button>
    </div>
  ) : (
    <p role="status">{tr('Загрузка…')}</p>
  );
  return { data, status, reload, refreshing };
}
export function DiaryLinks() {
  const nav = useNav();
  const { data, status } = useDiary<Named[]>('camp_diary_list');
  return data ? (
    <>
      {data.map((c) => (
        <button key={c.id} className={btn} onClick={() => nav.push('diary.staff', { id: c.id })}>
          {tr('Дневник сборов')} · {c.name}
        </button>
      ))}
    </>
  ) : (
    status
  );
}
function Back() {
  const nav = useNav();
  return <BackNav managed onBack={() => nav.back()} />;
}
type Action = { op: string; payload: Body; expected: number; request_id: string };
type Write = (op: string, payload?: Body) => void;
export function CampDiary({ cid }: { cid: string }) {
  const { data: b, status, reload, refreshing } = useDiary<Book>('camp_diary_read', cid);
  const [tab, page] = useState(0),
    [date, pick] = useState(''),
    [cat, choose] = useState(''),
    [reason, explain] = useState('');
  const [busy, wait] = useState(false),
    [failure, error] = useState<Action | null>(null),
    [conflict, stale] = useState(false);
  const lock = useRef(false);
  const { ask, dialog } = useConfirm();
  if (!b)
    return (
      <main className="page">
        <Back />
        {status}
      </main>
    );
  const send = async (action: Action) => {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    try {
      const r = await supabase.rpc('camp_diary_write', { cid, ...action });
      if (r.error?.message === 'diary changed') {
        stale(true);
        return;
      }
      if (r.error || r.data == null) throw Error();
      error(null);
      explain('');
      reload();
    } catch {
      error(action);
    } finally {
      wait(false);
      lock.current = false;
    }
  };
  const save: Write = (op, payload = {}) =>
    void send({ op, payload, expected: b.revision, request_id: crypto.randomUUID() });
  const today = tbilisiToday();
  const day = date || (today < b.start ? b.start : today > b.end ? b.end : today);
  const owner = b.role === 'owner',
    admin = b.role !== 'coach';
  const edit = b.phase !== 'published' && (owner || b.phase !== 'correction');
  const cats = b.categories.filter((x) => x.enabled);
  const a = cats.find((x) => x.id === cat) ?? cats[0];
  const place = (id: string, kind: string) =>
    b.moves.filter((m) => m.participant === id && m.kind === kind && m.day <= day).at(-1)?.unit ?? '';
  const active = b.people.filter((p) => !p.last || p.last >= day);
  const subjects = a?.room
    ? b.units.filter((u) => u.kind === 'room' && active.some((p) => place(p.id, 'room') === u.id))
    : active.filter((p) => !a?.team || a.team === place(p.id, 'group'));
  const present = (id: string) => b.presence.find((h) => h.participant === id && h.day === day)?.present;
  const eligible = subjects.filter((p) => a?.room || present(p.id));
  const marked = new Set(
    b.marks.filter((m) => m.day === day && m.nomination === a?.id && m.author === b.me).map((m) => m.subject),
  );
  const pending = eligible.filter((p) => !marked.has(p.id));
  const tabs = [tr('День'), tr('Состав'), tr('Итоги'), ...(admin ? [tr('Настройки')] : [])];
  const phases = {
    new: tr('Не создан'),
    draft: tr('Черновик'),
    ready: tr('На проверке'),
    published: tr('Опубликовано'),
    correction: tr('Исправление'),
  };
  return (
    <main className="page diary">
      <Back />
      <h1>{tr('Дневник сборов')}</h1>
      <div className="diary-hero">
        <small>
          {b.name} · {phases[b.phase]} {b.version || ''}
        </small>
        {tab === 0 && a && (
          <>
            <h2>
              {shortDate(day)} · {tr(a.name)}
            </h2>
            <div role="status">
              {tr('Отмечено')} {eligible.length - pending.length}/{eligible.length}
            </div>
            <progress value={eligible.length - pending.length} max={eligible.length || 1} />
            {!a.winner && pending.length > 0 && (
              <div>
                {tr('Ожидает оценки')} ·{' '}
                {pending
                  .slice(0, 3)
                  .map((p) => p.name)
                  .join(', ')}{' '}
                {pending.length > 3 ? '+' + (pending.length - 3) : ''}
              </div>
            )}
          </>
        )}
      </div>
      {dialog}
      {(failure || conflict) && (
        <section role="alert">
          {conflict
            ? tr('Дневник изменился. Загрузите актуальные данные.')
            : tr('Запись не подтверждена. Проверьте данные или повторите.')}
          {!conflict && failure && (
            <button disabled={busy} className={btn} onClick={() => send(failure)}>
              {tr('Повторить')}
            </button>
          )}
          <button
            className={btn}
            disabled={busy}
            onClick={() => {
              error(null);
              stale(false);
              reload();
            }}
          >
            {tr('Обновить')}
          </button>
        </section>
      )}
      {refreshing && <p role="status">{tr('Загрузка…')}</p>}
      <fieldset disabled={busy || refreshing || !!failure || conflict}>
        {b.phase === 'new' ? (
          admin && (
            <button className="ks-btn" onClick={() => save('create')}>
              {tr('Создать дневник')}
            </button>
          )
        ) : (
          <>
            <div className="choices tabs">
              {tabs.map((x, i) => (
                <button key={i} className={tab === i ? 'ks-btn' : btn} onClick={() => page(i)} aria-pressed={tab === i}>
                  {x}
                </button>
              ))}
            </div>
            {tab < 2 && (
              <label>
                {tr('Дата')}
                <input type="date" min={b.start} max={b.end} value={day} onChange={(e) => pick(e.target.value)} />
              </label>
            )}
            {(tab === 0 || tab === 2) && (
              <label>
                {tr('Номинация')}
                <select value={a?.id ?? ''} onChange={(e) => choose(e.target.value)}>
                  {cats.map((x) => (
                    <option key={x.id} value={x.id}>
                      {tr(x.name)} · {x.room ? tr('Комната') : (b.units.find((u) => u.id === x.team)?.name ?? tr('Все'))}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {tab === 2 && a && <strong>{tr(a.name)}</strong>}
            {tab === 0 && a && (
              <>
                <p>
                  {a.winner
                    ? tr('Можно выбрать нескольких победителей за день.')
                    : tr('Оценки тренеров за день усредняются.')}
                </p>
                {!subjects.length && <p>{tr('Нет участников на эту дату')}</p>}
                {subjects.map((p) => {
                  const marks = b.marks.filter((m) => m.day === day && m.nomination === a.id && m.subject === p.id);
                  const can = edit && day <= today;
                  return (
                    <section key={p.id} className="diary-person">
                      <strong>
                        <span aria-hidden="true">{p.name.slice(0, 1)}</span>
                        {p.name}
                      </strong>
                      {!a.room && (
                        <div className="choices">
                          {[true, false].map((v) => (
                            <button
                              key={String(v)}
                              className={present(p.id) === v ? 'ks-btn' : btn}
                              disabled={!can}
                              onClick={() => save('presence', { participant: p.id, day, present: v })}
                            >
                              {v ? tr('Присутствует') : tr('Пропуск')}
                            </button>
                          ))}
                        </div>
                      )}
                      {(a.room || present(p.id)) &&
                        [b.me, ...marks.filter((m) => m.author !== b.me).map((m) => m.author)].map((author) => {
                          const value = marks.find((m) => m.author === author)?.value;
                          const score = (value: number | null, reason?: string) =>
                            save('score', { day, subject: p.id, nomination: a.id, author, value, reason });
                          return (
                            <div key={author}>
                              {author === b.me ? tr('Моя отметка') : b.authors[author]} ·{' '}
                              {value ? (a.winner ? tr('Победа') : value) : '—'}
                              {can && (admin || author === b.me) && (
                                <>
                                  <div className="choices">
                                    {(a.winner ? [1] : [1, 2, 3, 4, 5]).map((v) => (
                                      <button
                                        disabled={value === v}
                                        className={value === v ? 'ks-btn' : btn}
                                        key={v}
                                        onClick={() => score(v)}
                                      >
                                        {a.winner ? tr('Победа') : v}
                                      </button>
                                    ))}
                                  </div>
                                  {value && (
                                    <details>
                                      <summary>{tr('Отменить отметку')}</summary>
                                      <form
                                        onSubmit={(e) => {
                                          e.preventDefault();
                                          score(null, String(new FormData(e.currentTarget).get('reason')));
                                        }}
                                      >
                                        <input required name="reason" maxLength={400} placeholder={tr('Причина')} />
                                        <button className={btn}>{tr('Подтвердить')}</button>
                                      </form>
                                    </details>
                                  )}
                                </>
                              )}
                            </div>
                          );
                        })}
                    </section>
                  );
                })}
              </>
            )}
            {tab === 1 && (
              <>
                {admin &&
                  edit &&
                  ['group', 'room'].map((kind) => (
                    <form
                      key={kind}
                      onSubmit={(e) => {
                        e.preventDefault();
                        save(kind, { name: new FormData(e.currentTarget).get('name') });
                      }}
                    >
                      <input required name="name" maxLength={80} placeholder={tr('Название')} />
                      <button className={btn}>{kind === 'group' ? tr('Добавить группу') : tr('Добавить комнату')}</button>
                    </form>
                  ))}
                {b.people.map((p) => (
                  <section key={p.id}>
                    <strong>
                      {p.name} {p.guest && tr('Гость')}
                    </strong>
                    {['group', 'room'].map((kind) => (
                      <label key={kind}>
                        {kind === 'group' ? tr('Группа') : tr('Комната')}
                        <select
                          disabled={!admin || !edit}
                          value={place(p.id, kind)}
                          onChange={(e) => save('assign', { participant: p.id, unit: e.target.value || null, day, kind })}
                        >
                          <option value="">—</option>
                          {b.units
                            .filter((x) => x.kind === kind)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    ))}
                    <label>
                      {tr('Последний день участия')}
                      <input
                        type="date"
                        disabled={!admin || !edit}
                        min={b.start}
                        max={b.end}
                        value={p.last ?? ''}
                        onChange={(e) => save('departure', { participant: p.id, day: e.target.value || null })}
                      />
                    </label>
                  </section>
                ))}
              </>
            )}
            {tab === 2 && (
              <>
                <p>
                  {a?.winner
                    ? tr('Победы считаются по дням.')
                    : tr('Для места нужны оценки минимум за половину дней участия.')}
                </p>
                {b.ranking
                  .filter((x) => x.nid === a?.id)
                  .map((x) => (
                    <section key={x.subject}>
                      <strong>
                        {x.place ?? '—'} · {[...b.people, ...b.units].find((p) => p.id === x.subject)?.name}
                      </strong>{' '}
                      {x.value?.toFixed(a.winner ? 0 : 1) ?? '—'} · {x.scored}/{x.days}
                    </section>
                  ))}
                {admin && b.phase === 'draft' && (
                  <button className={btn} onClick={() => save('ready')}>
                    {tr('Передать на проверку')}
                  </button>
                )}
                {owner &&
                  (edit ? (
                    <button
                      className="ks-btn"
                      onClick={async () => {
                        if (
                          await ask({
                            title: tr('Опубликовать итоги всего сбора?'),
                            note: b.name,
                            confirmLabel: tr('Опубликовать'),
                          })
                        )
                          save('publish');
                      }}
                    >
                      {tr('Опубликовать')}
                    </button>
                  ) : (
                    <>
                      <input
                        placeholder={tr('Причина')}
                        maxLength={400}
                        value={reason}
                        onChange={(e) => explain(e.target.value)}
                      />
                      <button disabled={!reason.trim()} className={btn} onClick={() => save('correct', { reason })}>
                        {tr('Открыть исправления')}
                      </button>
                    </>
                  ))}
              </>
            )}
            {tab === 3 && admin && <Settings book={b} save={save} edit={edit} />}
          </>
        )}
      </fieldset>
    </main>
  );
}
function Settings({ book: b, save, edit }: { book: Book; save: Write; edit: boolean }) {
  const describe = (body: Body) => {
    const rows: string[] = [];
    const items = [...b.people, ...b.staff, ...b.units, ...b.categories];
    for (const key of [
      'day',
      'last_day',
      'name',
      'participant',
      'nomination',
      'subject',
      'id',
      'trainer',
      'team',
      'unit',
      'author',
      'present',
      'enabled',
      'winner',
      'room',
      'value',
      'reason',
    ]) {
      if (!(key in body)) continue;
      const v = body[key];
      if (key === 'present') {
        rows.push(v ? tr('Присутствует') : tr('Пропуск'));
        continue;
      }
      if (key === 'enabled') {
        rows.push(v ? tr('Включено') : tr('Отключено'));
        continue;
      }
      if (key === 'winner' || key === 'room') {
        if (v) rows.push(key === 'room' ? tr('Комната') : tr('Победа'));
        continue;
      }
      if (['participant', 'nomination', 'subject', 'id', 'trainer', 'team', 'unit', 'author'].includes(key)) {
        rows.push(items.find((x) => x.id === v)?.name ?? b.authors[String(v)] ?? '—');
      } else rows.push(String(v ?? '—'));
    }
    return rows.join(' · ') || '—';
  };
  const operations: Record<string, string> = {
    create: tr('Создать дневник'),
    staff: tr('Тренеры'),
    group: tr('Группа'),
    room: tr('Комната'),
    assign: tr('Распределение'),
    departure: tr('Выезд'),
    presence: tr('Посещаемость'),
    category: tr('Номинация'),
    score: tr('Оценка'),
    ready: tr('На проверке'),
    publish: tr('Опубликовать'),
    correct: tr('Исправление'),
  };
  return (
    <>
      <fieldset disabled={!edit}>
        <h2>{tr('Тренеры')}</h2>
        {b.staff.map((s) => (
          <label key={s.id}>
            <input type="checkbox" checked={s.enabled} onChange={() => save('staff', { id: s.id, enabled: !s.enabled })} />{' '}
            {s.name}
          </label>
        ))}
        <h2>{tr('Номинации')}</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            save('category', {
              name: f.get('name'),
              winner: f.has('winner'),
              room: f.get('scope') === 'room',
              unit: f.get('scope') === 'room' ? null : f.get('scope') || null,
            });
          }}
        >
          <input name="name" required maxLength={80} placeholder={tr('Название')} />
          <select name="scope">
            <option value="">{tr('Все участники')}</option>
            <option value="room">{tr('Комнаты')}</option>
            {b.units
              .filter((x) => x.kind === 'group')
              .map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))}
          </select>
          <label>
            <input type="checkbox" name="winner" /> {tr('Победитель дня вместо оценки')}
          </label>
          <button className={btn}>{tr('Добавить')}</button>
        </form>
        {b.categories.map((a) => (
          <section key={a.id}>
            <label>
              <input
                type="checkbox"
                checked={a.enabled}
                onChange={() => save('category', { nomination: a.id, enabled: !a.enabled })}
              />{' '}
              {tr(a.name)}
            </label>
            <details>
              <summary>{tr('Изменить')}</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save('category', { nomination: a.id, name: new FormData(e.currentTarget).get('name') });
                }}
              >
                <input name="name" defaultValue={a.name} required maxLength={80} />
                <button className={btn}>{tr('Сохранить')}</button>
              </form>
            </details>
          </section>
        ))}
      </fieldset>
      <h2>{tr('Последние изменения')}</h2>
      {b.history.map((h) => (
        <details key={h.revision}>
          <summary>
            #{h.revision} · {operations[h.operation]} · {b.authors[h.actor]}
          </summary>
          {new Date(h.created).toLocaleString('en-GB', { timeZone: 'Asia/Tbilisi' })}
          {h.previous && (
            <div>
              {tr('Было')} {describe(h.previous)}
            </div>
          )}
          {tr('Стало')} {describe(h.body)}
        </details>
      ))}
    </>
  );
}
function Consent({ item, reload }: { item: Choice; reload: () => void }) {
  const [busy, wait] = useState(false),
    [failed, fail] = useState(false);
  return (
    <label>
      <input
        type="checkbox"
        checked={item.notify}
        disabled={busy}
        onChange={async () => {
          wait(true);
          try {
            const r = await supabase.rpc('camp_diary_consent', { pid: item.id, enabled: !item.notify });
            if (r.error) throw Error();
            reload();
          } catch {
            fail(true);
          } finally {
            wait(false);
          }
        }}
      />{' '}
      {tr('Получать итоги сборов в Telegram')}
      {failed && <span role="alert">{tr('Не удалось сохранить. Повторите.')}</span>}
    </label>
  );
}
export function DiaryFamily({ cid }: { cid: string }) {
  const { data: b, status, reload } = useDiary<Family>('camp_diary_family', cid);
  const [id, pick] = useState('');
  const child = b?.children.find((x) => x.id === id) ?? b?.children[0];
  return (
    <main className="page diary">
      <Back />
      <h1>{tr('Дневник сборов')}</h1>
      {!b ? (
        status
      ) : !child ? (
        <p>{tr('Нет доступа к дневнику')}</p>
      ) : (
        <>
          <div className="diary-hero">
            <small>{b.version ? tr('Утвержденные итоги') + ' · ' + b.version : tr('Предварительные итоги')}</small>
            {b.children.length === 1 ? (
              <h2>{child.name}</h2>
            ) : (
              <div className="choices">
                {b.children.map((x) => (
                  <button key={x.id} className={child.id === x.id ? 'ks-btn' : btn} onClick={() => pick(x.id)}>
                    {x.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {child.guest && <Consent key={child.id} item={child} reload={reload} />}
          {!b.started || !child.results?.length ? (
            <p>{tr('Пока нет отметок')}</p>
          ) : (
            child.results.map((x, i) => (
              <section className="diary-result" key={child.id + i}>
                <strong>
                  {tr(x.name)} ·{' '}
                  {x.winner
                    ? x.value
                      ? tr('Побед за период') + ' ' + x.value
                      : tr('Нет побед')
                    : (x.value?.toFixed(1) ?? tr('Ожидает оценки'))}
                </strong>
                {!x.winner && x.value != null && (
                  <div className="diary-scale" aria-hidden="true">
                    {[0, 1, 2, 3, 4].map((n) => (
                      <i key={n}>
                        <b style={{ width: Math.max(0, Math.min(1, (x.value ?? 0) - n)) * 100 + '%' }} />
                      </i>
                    ))}
                  </div>
                )}
                <p>
                  {x.unit && x.unit + ' · '}
                  {shortDate(x.start)} — {shortDate(x.end)}
                </p>
                {!x.winner && x.value != null && !x.qualified && <p>{tr('Недостаточно оценок для зачета')}</p>}
                {x.average != null && (
                  <p>
                    {tr('Среднее')} {x.average.toFixed(1)} · {tr('Лучшее')} {x.best?.toFixed(1)}
                  </p>
                )}
                <details>
                  <summary>
                    {tr('По дням')} · {x.days?.filter((d) => d.value != null).length}/{x.days?.length}
                  </summary>
                  {x.days?.map((d) => (
                    <p key={d.day}>
                      {shortDate(d.day)} ·{' '}
                      {x.winner ? (d.value ? tr('Победа') : '—') : (d.value?.toFixed(1) ?? tr('Ожидает оценки'))}
                    </p>
                  ))}
                </details>
              </section>
            ))
          )}
        </>
      )}
    </main>
  );
}
export function GuestDiarySignup({ cid, tariffs }: { cid: string; tariffs: (Named & { price: number })[] }) {
  const { data, status, reload } = useDiary<Choice[]>('camp_diary_pending', cid);
  const [busy, wait] = useState(false),
    [failed, fail] = useState(false);
  return (
    <div className="diary">
      {!data ? (
        status
      ) : (
        <>
          {data.map((x) => (
            <section key={x.id}>
              {x.name} · {tr('Заявка на рассмотрении')}
              <Consent item={x} reload={reload} />
            </section>
          ))}
          {tariffs.length > 0 && (
            <details>
              <summary>{tr('Заявка для гостя клуба')}</summary>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    f = new FormData(form);
                  wait(true);
                  fail(false);
                  try {
                    const r = await supabase.rpc('camp_diary_apply', {
                      cid,
                      child: f.get('child'),
                      birth: f.get('birth'),
                      parent: f.get('parent'),
                      phone: f.get('phone'),
                      tid: f.get('tid'),
                      notify_me: f.has('notify'),
                    });
                    if (r.error || !r.data) throw Error();
                    form.reset();
                    reload();
                  } catch {
                    fail(true);
                  } finally {
                    wait(false);
                  }
                }}
              >
                <label>
                  {tr('Имя ребенка')}
                  <input name="child" required minLength={2} maxLength={80} />
                </label>
                <label>
                  {tr('Дата рождения')}
                  <input name="birth" type="date" required min="2000-01-01" max={tbilisiToday()} />
                </label>
                <label>
                  {tr('Имя родителя')}
                  <input name="parent" required minLength={2} maxLength={80} />
                </label>
                <label>
                  {tr('Телефон')}
                  <input type="tel" name="phone" required minLength={5} maxLength={30} />
                </label>
                <label>
                  {tr('Тариф')}
                  <select required name="tid">
                    {tariffs.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} · {x.price} ₾
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <input type="checkbox" name="notify" /> {tr('Получать итоги сборов в Telegram')}
                </label>
                {failed && <p role="alert">{tr('Проверьте данные и список заявок перед повтором.')}</p>}
                <button className={btn} disabled={busy}>
                  {tr('Отправить заявку')}
                </button>
              </form>
            </details>
          )}
        </>
      )}
    </div>
  );
}
