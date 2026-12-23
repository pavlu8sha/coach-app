import { intlZone } from '../lib/clubTime';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { supabase } from '../lib/supabase';
import { diaryRequest, useDiaryAuthorization } from '../lib/diaryAuthorization';
import { tbilisiToday } from '../lib/campAttention';
import { useNav, useNavStore } from '../nav';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { lang, tr } from '../i18n';
import './CampDiary.css';

type Named = { id: string; name: string };
type StaffCamp = Named & { role: Book['role'] };
type Warnings = { missing_scores: number; below_threshold: number; unmarked_attendance: number };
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
  warnings: Warnings | null;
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
    ? new Date(day + 'T12:00:00Z').toLocaleDateString(lang(), { day: 'numeric', month: 'short', timeZone: 'UTC' })
    : '';
}
const btn = 'ks-btn secondary';

// Keep native checkbox semantics and form submission, with the same full-row
// switch appearance as the rest of KicksApp (including inherited fieldset disable).
function DiaryCheckbox({ label, ...props }: { label: string } & Pick<ComponentProps<'input'>, 'checked' | 'name' | 'disabled' | 'onChange'>) {
  return (
    <label className="ks-switch-row diary-check">
      <span className="diary-check-label">{label}</span>
      <input type="checkbox" {...props} />
      <span className="ks-switch" aria-hidden="true"><span /></span>
    </label>
  );
}
// Never retain data across actor, navigation scope, camp, mode, or failed revalidation.
function useDiary<T>(rpc: string, cid?: string, enabled = true) {
  const store = useNavStore();
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  const scope = store.getScope();
  const actor = scope.split(':')[0];
  const [tick, bump] = useState(0);
  const key = JSON.stringify([scope, rpc, cid, enabled, tick]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const generation = useMemo(() => ({}), [key]);
  const currentGeneration = useRef(generation);
  currentGeneration.current = generation;
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [result, setResult] = useState<{ key: string; generation: object; data?: T; failed?: boolean }>();
  const viewCurrent = () => mounted.current && enabled && !!actor && store.getScope() === scope &&
    currentKey.current === key && currentGeneration.current === generation;
  const authorization = useDiaryAuthorization(actor, generation, viewCurrent);
  const isCurrent = authorization.current;
  const request = async (name: string, args: Body) => {
    const pinned = await authorization.start();
    return await diaryRequest(pinned, () => supabase.rpc(name, args));
  };
  const reload = useCallback(() => {
    currentKey.current = '';
    bump(n => n + 1);
  }, []);
  useEffect(() => {
    const resume = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', resume);
    return () => { window.removeEventListener('focus', reload); document.removeEventListener('visibilitychange', resume); };
  }, [reload]);
  useEffect(() => {
    if (!enabled || !actor) return;
    let live = true;
    void (async () => {
      try {
        if (!live || !isCurrent()) throw Error();
        const r = await request(rpc, cid ? { cid } : {});
        if (!live || !isCurrent()) return;
        const after = await supabase.auth.getUser();
        if (after.error || after.data.user?.id !== actor || r.error || r.data == null) throw Error();
        if (live && isCurrent()) setResult({ key, generation, data: r.data as T });
      } catch {
        if (live && isCurrent()) setResult({ key, generation, failed: true });
      }
    })();
    return () => { live = false; };
  }, [store, scope, actor, key, rpc, cid, enabled]);
  const data = result?.key === key && result.generation === generation && isCurrent() ? result.data : undefined;
  const failed = result?.key === key && result.generation === generation && isCurrent() && result.failed;
  const status = failed ? (
    <div role="alert">
      {tr('Не удалось загрузить дневник')}
      <button className={btn} onClick={reload}>{tr('Повторить')}</button>
    </div>
  ) : <p role="status">{tr('Загрузка…')}</p>;
  return { data, status, reload, refreshing: !data && !failed, isCurrent, actor, request };
}

export function DiaryLinks({ ownerOnly = false, onOpen }: { ownerOnly?: boolean; onOpen?: (cid: string) => void }) {
  const nav = useNav();
  const { data: owner } = useDiary<{ is_owner: boolean }>('owner_me', undefined, ownerOnly);
  const { data, status } = useDiary<StaffCamp[]>('camp_diary_list', undefined, !ownerOnly || owner?.is_owner === true);
  const camps = data?.filter(c => !ownerOnly || c.role === 'owner');
  if (ownerOnly && owner?.is_owner !== true) return null;
  return camps ? (
    <>{camps.map(c => <button key={c.id} className={btn} onClick={() => onOpen ? onOpen(c.id) : nav.push('diary.staff', { id: c.id })}>
      {tr('Дневник сборов')} · {c.name}
    </button>)}</>
  ) : ownerOnly ? status : null;
}

export function OwnerDiaryEntry({ onOpen }: { onOpen: () => void }) {
  const { data: owner } = useDiary<{ is_owner: boolean }>('owner_me');
  const { data: list, isCurrent } = useDiary<StaffCamp[]>('camp_diary_list', undefined, owner?.is_owner === true);
  if (owner?.is_owner !== true || !list?.some(c => c.role === 'owner')) return null;
  return <button type="button" className={btn} onClick={() => { if (isCurrent()) onOpen(); }}>{tr('Дневник сборов')}</button>;
}
export function OwnerDiaryWorkspace({ onBack, onOpen }: { onBack: () => void; onOpen: (cid: string) => void }) {
  const { data: owner, status } = useDiary<{ is_owner: boolean }>('owner_me');
  return <main className="page diary"><BackNav managed onBack={onBack} /><h1>{tr('Дневник сборов')}</h1>
    {!owner ? status : owner.is_owner !== true ? <p>{tr('Нет доступа к дневнику')}</p> : <DiaryLinks ownerOnly onOpen={onOpen} />}
  </main>;
}
function Back() {
  const nav = useNav();
  return <BackNav managed onBack={() => nav.back()} />;
}
type Action = { op: string; payload: Body; expected: number; request_id: string };
type Write = (op: string, payload?: Body) => void;
function useDiaryScope() {
  const store = useNavStore();
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  return store.getScope();
}
export function CampDiary(props: { cid: string; ownerOnly?: boolean }) {
  const scope = useDiaryScope();
  return <CampDiaryPage key={JSON.stringify([scope, props.cid, !!props.ownerOnly])} {...props} />;
}
function CampDiaryPage({ cid, ownerOnly = false }: { cid: string; ownerOnly?: boolean }) {
  const { data: ownerCapability, status: ownerStatus } = useDiary<{ is_owner: boolean }>('owner_me', undefined, ownerOnly);
  const { data, status, reload, refreshing, isCurrent, actor, request } = useDiary<Book>('camp_diary_read', cid, !ownerOnly || ownerCapability?.is_owner === true);
  const b = data?.me === actor && (!ownerOnly || data.role === 'owner') ? data : undefined;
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
        {(ownerOnly && ownerCapability?.is_owner === false) || data && !b ? <p>{tr('Нет доступа к дневнику')}</p> : ownerOnly && !ownerCapability ? ownerStatus : status}
      </main>
    );
  const send = async (action: Action) => {
    if (lock.current || !isCurrent() || refreshing) return;
    lock.current = true;
    wait(true);
    try {
      const r = await request('camp_diary_write', { cid, ...action });
      if (!isCurrent()) return;
      if (r.error?.code === '42501') { error(null); stale(false); reload(); return; }
      if (r.error) {
        const m = r.error.message;
        if (m === 'diary changed') {
          stale(true);
          return;
        }
      }
      if (r.error || r.data == null) throw Error();
      error(null);
      explain('');
      reload();
    } catch {
      if (isCurrent()) error(action);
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
                    <>
                      {b.warnings && (
                        <section className="ks-card" aria-label={tr('Проверка перед публикацией')}>
                          <h3>{tr('Проверка перед публикацией')}</h3>
                          <p>{tr('Нет оценок')}: {b.warnings.missing_scores}</p>
                          <p>{tr('Недостаточно оценок для зачета')}: {b.warnings.below_threshold}</p>
                          <p>{tr('Не отмечено присутствие')}: {b.warnings.unmarked_attendance}</p>
                        </section>
                      )}
                      <button className="ks-btn" disabled={!b.warnings}
                        onClick={async () => {
                          const w = b.warnings;
                          if (!w || !isCurrent()) return;
                          const warned = w.missing_scores + w.below_threshold + w.unmarked_attendance > 0;
                          const ok = await ask({
                            title: tr('Опубликовать итоги всего сбора?'),
                            lines: [[tr('Нет оценок'), String(w.missing_scores)],
                              [tr('Недостаточно оценок для зачета'), String(w.below_threshold)],
                              [tr('Не отмечено присутствие'), String(w.unmarked_attendance)]],
                            note: warned ? tr('Итоги неполные. Можно опубликовать после подтверждения.') : b.name,
                            confirmLabel: tr('Опубликовать'),
                          });
                          if (ok && isCurrent()) save('publish', { acknowledge_warnings: warned });
                        }}>
                        {tr('Опубликовать')}
                      </button>
                    </>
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
          <DiaryCheckbox key={s.id} label={s.name} checked={s.enabled} onChange={() => save('staff', { id: s.id, enabled: !s.enabled })} />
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
          <DiaryCheckbox name="winner" label={tr('Победитель дня вместо оценки')} />
          <button className={btn}>{tr('Добавить')}</button>
        </form>
        {b.categories.map((a) => (
          <section key={a.id}>
            <DiaryCheckbox
              label={tr(a.name)}
              checked={a.enabled}
              onChange={() => save('category', { nomination: a.id, enabled: !a.enabled })}
            />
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
          {new Date(h.created).toLocaleString('en-GB', { timeZone: intlZone() })}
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
function Consent({ item, reload, isCurrent, actor }: { item: Choice; reload: () => void; isCurrent: () => boolean; actor: string }) {
  const [busy, wait] = useState(false),
    [failed, fail] = useState(false);
  const lock = useRef(false);
  const generation = useMemo(() => ({}), [item.id]);
  const authorization = useDiaryAuthorization(actor, generation, isCurrent);
  return (
    <>
      <DiaryCheckbox
        label={tr('Получать итоги сборов в Telegram')}
        checked={item.notify}
        disabled={busy}
        onChange={async () => {
          if (lock.current || !authorization.current()) return;
          lock.current = true;
          wait(true);
          try {
            const pinned = await authorization.start();
            const r = await diaryRequest(pinned, () => supabase.rpc('camp_diary_consent', { pid: item.id, enabled: !item.notify }));
            if (!authorization.current()) return;
            if (r.error?.code === '42501') { reload(); return; }
            if (r.error) throw Error();
            reload();
          } catch {
            if (authorization.current()) fail(true);
          } finally {
            lock.current = false;
            wait(false);
          }
        }}
      />
      {failed && <span role="alert">{tr('Не удалось сохранить. Повторите.')}</span>}
    </>
  );
}
export function DiaryFamily(props: { cid: string; participant?: string }) {
  const scope = useDiaryScope();
  return <DiaryFamilyPage key={JSON.stringify([scope, props.cid, props.participant])} {...props} />;
}
function DiaryFamilyPage({ cid, participant }: { cid: string; participant?: string }) {
  const { data: b, status, reload, isCurrent, actor } = useDiary<Family>('camp_diary_family', cid);
  const [id, pick] = useState('');
  const children = b?.children.filter(x => !participant || x.id === participant) ?? [];
  const child = children.find((x) => x.id === id) ?? children[0];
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
            <small>{b.version ? tr('Утвержденные итоги') + ' · ' + b.version : tr('Итоги еще не опубликованы')}</small>
            {children.length === 1 ? (
              <h2>{child.name}</h2>
            ) : (
              <div className="choices">
                {children.map((x) => (
                  <button key={x.id} className={child.id === x.id ? 'ks-btn' : btn} onClick={() => pick(x.id)}>
                    {x.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {child.guest && <Consent key={child.id} item={child} reload={reload} isCurrent={isCurrent} actor={actor} />}
          {!b.version || !child.results?.length ? (
            <p>{!b.version ? tr('Итоги еще не опубликованы') : tr('Пока нет отметок')}</p>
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
