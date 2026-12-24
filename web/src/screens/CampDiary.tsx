import { intlZone } from '../lib/clubTime';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DiaryBack, DiaryDays, campDays, shortDate, useDiary, useDiaryScope, type Body } from '../lib/useDiary';
import { recallDiaryLinks, rememberDiaryLinks } from '../lib/diaryLinksMemory';
import { tbilisiToday } from '../lib/campAttention';
import { useNav } from '../nav';
import { BackNav } from '../ui/nav';
import { Segmented, SwitchRow } from '../ui/components';
import { SectionTabs } from '../ui/SectionTabs';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';
import './CampDiary.css';
export { DiaryFamily } from './DiaryFamily';

type Named = { id: string; name: string };
type StaffCamp = Named & { role: Book['role'] };
type Warnings = { missing_scores: number; below_threshold: number; unmarked_attendance: number };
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
const btn = 'ks-btn secondary';

/** reserve: пока ответа нет и запомнить было нечего, место одной кнопки занято, чтобы экран не прыгал. */
export function DiaryLinks({ ownerOnly = false, reserve = false, onOpen }: { ownerOnly?: boolean; reserve?: boolean; onOpen?: (cid: string) => void }) {
  const nav = useNav();
  const { data: owner } = useDiary<{ is_owner: boolean }>('owner_me', undefined, ownerOnly);
  const { data, status, failed } = useDiary<StaffCamp[]>('camp_diary_list', undefined, !ownerOnly || owner?.is_owner === true);
  const scope = useDiaryScope();
  const remembered = useMemo(() => (ownerOnly ? undefined : recallDiaryLinks(scope)), [ownerOnly, scope]);
  useEffect(() => { if (data && !ownerOnly) rememberDiaryLinks(scope, data); }, [data, ownerOnly, scope]);
  const camps: Named[] | undefined = data?.filter(c => !ownerOnly || c.role === 'owner') ?? (failed ? undefined : remembered);
  if (ownerOnly && owner?.is_owner !== true) return null;
  return camps ? (
    <>{camps.map(c => <button key={c.id} className={btn} onClick={() => onOpen ? onOpen(c.id) : nav.push('diary.staff', { id: c.id })}>
      {tr('Дневник сборов')} · {c.name}
    </button>)}</>
  ) : ownerOnly ? status : reserve && !failed ? <button type="button" className={btn} disabled aria-hidden="true">{'\u00a0'}</button> : null;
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
type Action = { op: string; payload: Body; expected: number; request_id: string };
type Write = (op: string, payload?: Body) => void;
// Быстрые отметки: экран показывает их сразу, запись идет по очереди. key — что именно отмечено.
type Quick = Action & { key: string; label: string; state: 'wait' | 'sent' | 'failed'; done?: number };
type Mark = (op: string, payload: Body, label: string) => void;

export function placeOn(b: Book, id: string, kind: string, day: string) {
  return b.moves.filter(m => m.participant === id && m.kind === kind && m.day <= day).at(-1)?.unit ?? '';
}
const activeOn = (b: Book, day: string) => b.people.filter(p => !p.last || p.last >= day);
const presentOn = (b: Book, id: string, day: string) => b.presence.find(h => h.participant === id && h.day === day)?.present;

/** Номинации с оценкой 1–5, без победителей и комнат. */
const scoredCats = (b: Book) => b.categories.filter(c => c.enabled && !c.winner && !c.room);
const scoredBy = (b: Book, id: string, day: string) => scoredCats(b).filter(c => !c.team || c.team === placeOn(b, id, 'group', day));
/** Группа, детей которой тренер оценивал в свой последний день. */
function lastGroup(b: Book) {
  const cats = scoredCats(b).map(c => c.id);
  const mine = b.marks.filter(m => m.author === b.me && cats.includes(m.nomination));
  const day = mine.map(m => m.day).sort().at(-1) ?? '';
  const count = new Map<string, number>();
  for (const m of mine) if (m.day === day) { const g = placeOn(b, m.subject, 'group', day); if (g) count.set(g, (count.get(g) ?? 0) + 1); }
  return [...count].sort((x, y) => y[1] - x[1])[0]?.[0] ?? '';
}

function quickKey(op: string, p: Body) {
  return op === 'score' ? [op, p.day, p.nomination, p.subject, p.author].join() : [op, p.day, p.participant ?? p.unit].join();
}
/** Прочитанный дневник плюс отметки, которые еще в пути. Несохраненные отметки не показываем как сделанные. */
function overlay(book: Book, queue: Quick[]): Book {
  let { marks, presence } = book;
  for (const { op, payload, state, done } of queue) {
    if (state === 'failed' || (done !== undefined && done <= book.revision)) continue;
    const day = String(payload.day);
    if (op === 'presence') {
      presence = [...presence.filter(h => h.participant !== payload.participant || h.day !== day), { participant: String(payload.participant), day, present: payload.present === true }];
    } else if (op === 'presence_all') {
      const added = activeOn(book, day).filter(p => (!payload.unit || placeOn(book, p.id, 'group', day) === payload.unit) && !presence.some(h => h.participant === p.id && h.day === day));
      presence = [...presence, ...added.map(p => ({ participant: p.id, day, present: true }))];
    } else if (op === 'score_all') {
      const group = activeOn(book, day).filter(p => (!payload.unit || placeOn(book, p.id, 'group', day) === payload.unit) && presence.find(h => h.participant === p.id && h.day === day)?.present !== false);
      presence = [...presence, ...group.filter(p => !presence.some(h => h.participant === p.id && h.day === day)).map(p => ({ participant: p.id, day, present: true }))];
      marks = [...marks, ...group.flatMap(p => scoredBy(book, p.id, day)
        .filter(c => !marks.some(m => m.subject === p.id && m.day === day && m.nomination === c.id && m.author === book.me))
        .map(c => ({ subject: p.id, author: book.me, day, nomination: c.id, value: Number(payload.value) })))];
    } else if (op === 'score') {
      marks = marks.filter(m => m.subject !== payload.subject || m.day !== day || m.nomination !== payload.nomination || m.author !== payload.author);
      if (payload.value != null) marks = [...marks, { subject: String(payload.subject), author: String(payload.author), day, nomination: String(payload.nomination), value: Number(payload.value) }];
    }
  }
  return { ...book, marks, presence };
}

export function CampDiary(props: { cid: string; ownerOnly?: boolean }) {
  const scope = useDiaryScope();
  return <CampDiaryPage key={JSON.stringify([scope, props.cid, !!props.ownerOnly])} {...props} />;
}
function CampDiaryPage({ cid, ownerOnly = false }: { cid: string; ownerOnly?: boolean }) {
  const { data: ownerCapability, status: ownerStatus } = useDiary<{ is_owner: boolean }>('owner_me', undefined, ownerOnly);
  const { data, status, failed, reload, refreshing, isCurrent, actor, request } = useDiary<Book>('camp_diary_read', cid, !ownerOnly || ownerCapability?.is_owner === true);
  const base = data?.me === actor && (!ownerOnly || data.role === 'owner') ? data : undefined;
  const [tab, page] = useState<'day' | 'roster' | 'totals' | 'settings'>('day'),
    [date, pick] = useState(''),
    [cat, choose] = useState(''),
    [picked, setTeam] = useState<string | null>(null);
  const home = useRef<string | null>(null);
  const [busy, wait] = useState(false),
    [failure, error] = useState<Action | null>(null),
    [conflict, stale] = useState(false);
  const lock = useRef(false);
  const queue = useRef<Quick[]>([]);
  const running = useRef(false);
  const known = useRef(0);
  const live = useRef<{ revision: number; refreshing: boolean }>({ revision: 0, refreshing });
  const [, repaint] = useState(0);
  const draw = () => repaint(n => n + 1);
  const { ask, dialog } = useConfirm();
  live.current = { revision: base?.revision ?? 0, refreshing };
  if (!base)
    return (
      <main className="page">
        <DiaryBack />
        {(ownerOnly && ownerCapability?.is_owner === false) || data && !base ? <p>{tr('Нет доступа к дневнику')}</p> : ownerOnly && !ownerCapability ? ownerStatus : status}
      </main>
    );
  known.current = Math.max(known.current, base.revision);
  queue.current = queue.current.filter(q => q.done === undefined || q.done > base.revision);
  const b = overlay(base, queue.current);
  // Своя группа определяется один раз при открытии, чтобы первая оценка не переключала список.
  home.current ??= lastGroup(base);
  const team = picked ?? home.current;

  const send = async (action: Action) => {
    if (lock.current || !isCurrent()) return;
    lock.current = true;
    wait(true);
    try {
      const r = await request('camp_diary_write', { cid, ...action });
      if (!isCurrent()) return;
      if (r.error?.code === '42501') { error(null); stale(false); reload(); return; }
      if (r.error?.message.includes('diary changed')) { stale(true); return; }
      if (r.error || r.data == null) throw Error();
      known.current = Math.max(known.current, Number(r.data));
      error(null);
      reload();
    } catch {
      if (isCurrent()) error(action);
    } finally {
      wait(false);
      lock.current = false;
    }
  };
  const save: Write = (op, payload = {}) =>
    void send({ op, payload, expected: base.revision, request_id: crypto.randomUUID() });

  const pump = async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (let q; (q = queue.current.find(x => x.state === 'wait'));) {
        if (!isCurrent()) return;
        q.state = 'sent';
        try {
          const r = await request('camp_diary_write', { cid, op: q.op, payload: q.payload, expected: q.expected, request_id: q.request_id });
          if (!isCurrent()) return;
          const closed = r.error?.message.includes('diary changed') || r.error?.message.includes('diary locked');
          if (r.error?.code === '42501' || closed) {
            queue.current = [];
            if (r.error?.code !== '42501') stale(true);
            break;
          }
          if (r.error || r.data == null) throw Error();
          q.done = Number(r.data);
          known.current = Math.max(known.current, q.done);
        } catch {
          if (!isCurrent()) return;
          // Порядок важен (присутствие раньше оценки), поэтому остальные ждут повтора вместе с этой.
          for (const x of queue.current) if (x === q || x.state === 'wait') x.state = 'failed';
        }
        draw();
      }
      draw();
      if (isCurrent()) reload();
    } finally {
      running.current = false;
    }
  };
  const mark: Mark = (op, payload, label) => {
    if (!isCurrent() || conflict) return;
    const key = quickKey(op, payload);
    // Новое нажатие по тому же месту заменяет то, что еще не ушло или не сохранилось.
    queue.current = queue.current.filter(q => q.key !== key || q.state === 'sent');
    queue.current.push({ op, payload, label, key, state: 'wait', expected: known.current, request_id: crypto.randomUUID() });
    draw();
    void pump();
  };
  const lost = queue.current.filter(q => q.state === 'failed');
  const today = tbilisiToday();
  const day = date || (today < b.start ? b.start : today > b.end ? b.end : today);
  const admin = b.role !== 'coach';
  const edit = b.phase !== 'published' && (b.role === 'owner' || b.phase !== 'correction');
  const cats = b.categories.filter(x => x.enabled);
  const a = cats.find(x => x.id === cat) ?? cats[0];
  const several = scoredCats(b).length > 1;
  const all = tab === 'day' && several && a?.id !== cat;
  const phases = {
    new: tr('Не создан'),
    draft: tr('Черновик'),
    ready: tr('На проверке'),
    published: tr('Опубликовано'),
    correction: tr('Исправление'),
  };
  const grid = gridStats(b, day, team);
  const stats = a && dayStats(b, a, day, team);
  const [done, total] = all ? [grid.done, grid.total] : [stats?.done ?? 0, stats?.counted.length ?? 0];
  const wins = !all && !!a?.winner;
  const left = day > today || wins ? [] : all ? grid.left : stats?.counted.filter(p => !stats.mine(p.id)) ?? [];
  const waiting = done > 0 && left.length > 0;
  const catPicker = (
    <div className="cd-chips" role="group" aria-label={tr('Номинация')}>
      {tab === 'day' && several && <button type="button" aria-pressed={all} onClick={() => choose('')}>{tr('Все оценки')}</button>}
      {cats.map(x => (
        <button key={x.id} type="button" aria-pressed={!all && x.id === a?.id} onClick={() => choose(x.id)}>
          {tr(x.name)}{x.team ? ' · ' + (b.units.find(u => u.id === x.team)?.name ?? '') : ''}
        </button>
      ))}
    </div>
  );
  return (
    <main className="page diary">
      <DiaryBack />
      <h1>{tr('Дневник сборов')}</h1>
      <div className="cd-hero">
        <small>{b.name} · {phases[b.phase]} {b.version || ''}</small>
        {tab === 'day' && b.phase !== 'new' && a && stats && (
          <>
            <h2>{shortDate(day)} · {all ? b.units.find(u => u.id === team)?.name ?? tr('Все оценки') : tr(a.name)}</h2>
            {day <= today && (wins ? stats.subjects.length : total) > 0 && <span role="status">{wins ? tr('Выбрано: {x}', { x: done }) : tr('Оценено {x} из {y}', { x: done, y: total })}</span>}
            {day <= today && !wins && total > 0 && <progress value={done} max={total} aria-label={tr('Оценено')} />}
            {waiting && <span>{tr('Ожидает оценки')} · {left.slice(0, 3).map(p => p.name).join(', ')}{left.length > 3 ? ' +' + (left.length - 3) : ''}</span>}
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
            <button type="button" disabled={busy} className={btn} onClick={() => send(failure)}>
              {tr('Повторить')}
            </button>
          )}
          <button type="button" className={btn} disabled={busy} onClick={() => { error(null); stale(false); reload(); }}>
            {tr('Обновить')}
          </button>
        </section>
      )}
      {failed && status}
      {lost.length > 0 && (
        <section role="alert" className="cd-lost">
          <span>{tr('Не сохранено: {x}', { x: [...new Set(lost.map(q => q.label))].join(', ') })}</span>
          <button type="button" className={btn} onClick={() => { for (const q of queue.current) if (q.state === 'failed') q.state = 'wait'; draw(); void pump(); }}>
            {tr('Повторить')}
          </button>
        </section>
      )}
      {b.phase === 'new' ? (
        admin && (
          <button type="button" className="ks-btn" disabled={busy || conflict || !!failure} onClick={() => save('create')}>
            {tr('Создать дневник')}
          </button>
        )
      ) : (
        <>
          <SectionTabs label={tr('Разделы')} value={tab} onChange={page} panelProps={{ className: 'cd-panel' }} items={[
            { value: 'day', label: tr('День') }, { value: 'roster', label: tr('Состав') }, { value: 'totals', label: tr('Итоги') },
            ...(admin ? [{ value: 'settings' as const, label: tr('Настройки') }] : []),
          ]}>
          {(tab === 'day' || tab === 'roster') && <DiaryDays days={campDays(b.start, b.end)} value={day} today={tab === 'day' ? today : undefined} onPick={pick} />}
          {(tab === 'day' || tab === 'totals') && catPicker}
          {tab === 'day' && all && <DayAll key={day} book={b} day={day} today={today} edit={edit} mark={mark} team={team} setTeam={setTeam} />}
          {tab === 'day' && a && !all && <Day key={day + a.id} book={b} day={day} today={today} category={a} edit={edit} admin={admin} mark={mark} team={team} setTeam={setTeam} />}
          <fieldset disabled={busy || !!failure || conflict}>
            {tab === 'roster' && <Roster book={b} day={day} edit={admin && edit} save={save} />}
            {tab === 'totals' && <Totals book={b} category={a} admin={admin} edit={edit} save={save} pending={queue.current.length > 0}
              publish={async () => {
                const w = b.warnings;
                if (!w || !isCurrent()) return;
                const seen = base.revision;
                const warned = w.missing_scores + w.below_threshold + w.unmarked_attendance > 0;
                const ok = await ask({
                  title: tr('Опубликовать итоги всего сбора?'),
                  lines: [[tr('Нет оценок'), String(w.missing_scores)],
                    [tr('Недостаточно оценок для зачета'), String(w.below_threshold)],
                    [tr('Не отмечено присутствие'), String(w.unmarked_attendance)]],
                  note: warned ? tr('Итоги неполные. Можно опубликовать после подтверждения.') : b.name,
                  confirmLabel: tr('Опубликовать'),
                });
                if (!ok || !isCurrent()) return;
                // Пока окно было открыто, дневник изменился: предупреждения в окне уже неверны.
                if (live.current.refreshing || live.current.revision !== seen) { stale(true); return; }
                save('publish', { acknowledge_warnings: warned });
              }} />}
            {tab === 'settings' && admin && <Settings book={b} save={save} edit={edit} />}
          </fieldset>
          </SectionTabs>
        </>
      )}
    </main>
  );
}

/** Кого оцениваем в этот день по номинации и сколько уже отмечено мной. */
function dayStats(b: Book, a: Category, day: string, team: string) {
  const active = activeOn(b, day);
  const unit = a.team ?? team;
  const subjects: Named[] = a.room
    ? b.units.filter(u => u.kind === 'room' && active.some(p => placeOn(b, p.id, 'room', day) === u.id))
    : active.filter(p => !unit || unit === placeOn(b, p.id, 'group', day));
  const here = (id: string) => (a.room ? true : presentOn(b, id, day));
  const counted = subjects.filter(p => here(p.id) !== false);
  const mine = (id: string) => b.marks.find(m => m.day === day && m.nomination === a.id && m.subject === id && m.author === b.me)?.value;
  return { unit, subjects, here, counted, mine, done: counted.filter(p => mine(p.id)).length };
}

/** То же для всех номинаций 1–5 сразу: считаем клетки, а не детей. */
function gridStats(b: Book, day: string, team: string) {
  const subjects = activeOn(b, day).filter(p => !team || team === placeOn(b, p.id, 'group', day));
  const mine = (id: string, nomination: string) => b.marks.find(m => m.day === day && m.nomination === nomination && m.subject === id && m.author === b.me)?.value;
  const rows = subjects.filter(p => presentOn(b, p.id, day) !== false).map(p => ({ p, cats: scoredBy(b, p.id, day) }));
  const total = rows.reduce((n, x) => n + x.cats.length, 0);
  const empty = rows.reduce((n, x) => n + x.cats.filter(c => !mine(x.p.id, c.id)).length, 0);
  return { subjects, mine, total, empty, done: total - empty, left: rows.filter(x => x.cats.some(c => !mine(x.p.id, c.id))).map(x => x.p) };
}

function GroupPicker({ book: b, team, setTeam }: { book: Book; team: string; setTeam: (id: string) => void }) {
  const groups = b.units.filter(u => u.kind === 'group');
  return groups.length > 0 && (
    <div className="cd-chips" role="group" aria-label={tr('Группа')}>
      {[{ id: '', name: tr('Все') }, ...groups].map(g => (
        <button key={g.id} type="button" aria-pressed={team === g.id} onClick={() => setTeam(g.id)}>{g.name}</button>
      ))}
    </div>
  );
}

/** «Все на месте» и «Остальным 4»: массовые отметки для выбранной группы. */
function DayBar({ book: b, day, unit, unmarked, mark, fill }: { book: Book; day: string; unit: string; unmarked: number; mark: Mark; fill: boolean }) {
  const empty = fill ? gridStats(b, day, unit).empty : 0;
  const choose = empty > 0 && !unit && b.units.some(u => u.kind === 'group');
  const scope = { day, ...(unit ? { unit } : {}) };
  if (!unmarked && !empty) return null;
  return (
    <div className="cd-all">
      <span>
        {empty > 0 && <span>{tr('Без оценки: {x}', { x: empty })}</span>}
        {unmarked > 0 && <span>{tr('Не отмечено присутствие')}: {unmarked}</span>}
      </span>
      <div>
        {unmarked > 0 && <button type="button" className={btn} onClick={() => mark('presence_all', scope, tr('Все на месте'))}>{tr('Все на месте')}</button>}
        {empty > 0 && !choose && <button type="button" className="ks-btn" onClick={() => mark('score_all', { ...scope, value: 4 }, tr('Остальным 4'))}>{tr('Остальным 4')}</button>}
      </div>
      {choose ? <p className="cd-note">{tr('Выберите свою группу, чтобы поставить остальным 4.')}</p>
        : empty > 0 && unmarked > 0 && <p className="cd-note">{tr('«Остальным 4» отметит неотмеченных присутствующими. Сначала отметьте, кого не было.')}</p>}
    </div>
  );
}

function Attendance({ at, disabled, onPick }: { at?: boolean; disabled: boolean; onPick: (present: boolean) => void }) {
  return <Segmented mode="filter" label={tr('Посещаемость')} value={at === undefined ? '' : at ? 'yes' : 'no'} disabled={disabled}
    items={[{ value: 'yes', label: tr('Был') }, { value: 'no', label: tr('Не был') }]} onChange={v => onPick(v === 'yes')} />;
}

function DayNote({ day, future, edit }: { day: string; future: boolean; edit: boolean }) {
  return future ? <p>{tr('Отметки за этот день откроются {x}', { x: shortDate(day) })}</p>
    : !edit ? <p>{tr('Отметки закрыты: итоги опубликованы или исправляются владельцем.')}</p> : null;
}

/** Своя группа на одном экране: у каждого ребенка все номинации 1–5. */
function DayAll({ book: b, day, today, edit, mark, team, setTeam }: { book: Book; day: string; today: string; edit: boolean; mark: Mark; team: string; setTeam: (id: string) => void }) {
  // Что раскрыто под ребенком: выбор оценки по номинации или, без номинации, присутствие.
  const [open, setOpen] = useState<{ id: string; cat: string } | null>(null);
  const { subjects, mine } = gridStats(b, day, team);
  const future = day > today;
  const can = edit && !future;
  const toggle = (id: string, cat: string) => setOpen(open?.id === id && open.cat === cat ? null : { id, cat });
  return (
    <>
      <GroupPicker book={b} team={team} setTeam={setTeam} />
      <DayNote day={day} future={future} edit={edit} />
      {!subjects.length && <p>{tr('Нет участников на эту дату')}</p>}
      {can && <DayBar book={b} day={day} unit={team} fill mark={mark} unmarked={subjects.filter(p => presentOn(b, p.id, day) === undefined).length} />}
      <ul className="cd-list">
        {subjects.map(p => {
          const at = presentOn(b, p.id, day);
          const shown = !future && open?.id === p.id ? open : null;
          const cat = at !== false && shown?.cat ? scoredBy(b, p.id, day).find(c => c.id === shown.cat) : undefined;
          return (
            <li key={p.id}>
              <div className="cd-row">
                <button type="button" className="cd-name" aria-expanded={shown?.cat === ''} disabled={future} onClick={() => toggle(p.id, '')}>
                  {p.name}
                  {at === undefined && !future && <small>{tr('Не отмечен')}</small>}
                </button>
                {at === false && <span className="cd-off">{tr('Не был')}</span>}
              </div>
              {!future && at !== false && (
                <div className="cd-cells">
                  {scoredBy(b, p.id, day).map(c => {
                    const value = mine(p.id, c.id);
                    return (
                      <button key={c.id} type="button" className={value ? 'set' : undefined} aria-expanded={cat?.id === c.id} disabled={!can} onClick={() => toggle(p.id, c.id)}>
                        <small>{tr(c.name)}</small><strong>{value ?? '—'}</strong>
                      </button>
                    );
                  })}
                </div>
              )}
              {shown && (cat ? can && (
                <div className="cd-more">
                  <span className="cd-scale" role="group" aria-label={p.name + ' · ' + tr(cat.name)}>
                    {[1, 2, 3, 4, 5].map(v => (
                      <button key={v} type="button" aria-pressed={mine(p.id, cat.id) === v} onClick={() => {
                        setOpen(null);
                        if (mine(p.id, cat.id) === v) return;
                        if (at === undefined) mark('presence', { participant: p.id, day, present: true }, p.name);
                        mark('score', { day, subject: p.id, nomination: cat.id, author: b.me, value: v }, p.name);
                      }}>{v}</button>
                    ))}
                  </span>
                </div>
              ) : shown.cat === '' && (
                <div className="cd-more">
                  <Attendance at={at} disabled={!can} onPick={present => { setOpen(null); mark('presence', { participant: p.id, day, present }, p.name); }} />
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Day({ book: b, day, today, category: a, edit, admin, mark, team, setTeam }: { book: Book; day: string; today: string; category: Category; edit: boolean; admin: boolean; mark: Mark; team: string; setTeam: (id: string) => void }) {
  const [open, setOpen] = useState('');
  const { unit, subjects, here } = dayStats(b, a, day, team);
  const future = day > today;
  const can = edit && !future;
  const marksOf = (id: string) => b.marks.filter(m => m.day === day && m.nomination === a.id && m.subject === id);
  const unmarked = a.room ? 0 : subjects.filter(p => here(p.id) === undefined).length;
  const score = (p: Named, value: number | null, author = b.me, reason?: string) => {
    if (here(p.id) === undefined) mark('presence', { participant: p.id, day, present: true }, p.name);
    mark('score', { day, subject: p.id, nomination: a.id, author, value, ...(reason ? { reason } : {}) }, p.name);
  };
  const scale = (p: Named, author: string, value?: number) => (
    <span className="cd-scale" role="group" aria-label={p.name}>
      {(a.winner ? [1] : [1, 2, 3, 4, 5]).map(v => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => value === v ? setOpen(p.id) : score(p, v, author)}>
          {a.winner ? tr('Победа') : v}
        </button>
      ))}
    </span>
  );
  return (
    <>
      {!a.room && !a.team && <GroupPicker book={b} team={team} setTeam={setTeam} />}
      <DayNote day={day} future={future} edit={edit} />
      {can && a.winner && <p className="cd-note">{tr('Можно выбрать нескольких победителей за день.')}</p>}
      {!subjects.length && <p>{a.room ? tr('Нет комнат на эту дату. Распределите детей в «Составе».') : tr('Нет участников на эту дату')}</p>}
      {can && <DayBar book={b} day={day} unit={unit} unmarked={unmarked} mark={mark} fill={!a.team && scoredCats(b).length === 1 && scoredCats(b)[0].id === a.id} />}
      <ul className="cd-list">
        {subjects.map(p => {
          const marks = marksOf(p.id);
          const mine = marks.find(m => m.author === b.me)?.value;
          const others = marks.filter(m => m.author !== b.me);
          const at = here(p.id);
          const shown = open === p.id && !future;
          const cancel = (author: string) => (
            <form onSubmit={e => { e.preventDefault(); score(p, null, author, String(new FormData(e.currentTarget).get('reason')).trim() || undefined); }}>
              <input className="ks-input" required pattern=".*\S.*" name="reason" maxLength={400} aria-label={tr('Причина')} placeholder={tr('Причина отмены')} />
              <button className={btn}>{tr('Отменить отметку')}</button>
            </form>
          );
          return (
            <li key={p.id}>
              <div className="cd-row">
                <button type="button" className="cd-name" aria-expanded={shown} disabled={future} onClick={() => setOpen(shown ? '' : p.id)}>
                  {p.name}
                  {at === undefined && !future && <small>{tr('Не отмечен')}</small>}
                  {others.length > 0 && <small>{others.map(m => (b.authors[m.author] ?? '—') + (a.winner ? '' : ': ' + m.value)).join(', ')}</small>}
                </button>
                {!future && (at === false ? <span className="cd-off">{tr('Не был')}</span>
                  : can ? scale(p, b.me, mine) : <strong>{mine ? (a.winner ? tr('Победа') : mine) : '—'}</strong>)}
              </div>
              {shown && (
                <div className="cd-more">
                  {!a.room && (
                    <Attendance at={at} disabled={!can} onPick={present => mark('presence', { participant: p.id, day, present }, p.name)} />
                  )}
                  {can && at !== false && mine !== undefined && cancel(b.me)}
                  {admin && can && at !== false && others.map(m => (
                    <div key={m.author}>
                      <strong>{b.authors[m.author] ?? '—'}</strong>
                      {!a.winner && scale(p, m.author, m.value)}
                      {cancel(m.author)}
                    </div>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Roster({ book: b, day, edit, save }: { book: Book; day: string; edit: boolean; save: Write }) {
  const [kind, setKind] = useState<'group' | 'room' | 'last'>('group');
  const [chosen, choose] = useState<string[]>([]);
  const units = b.units.filter(u => u.kind === kind);
  const list = kind === 'last' ? b.people : activeOn(b, day);
  const selected = chosen.filter(id => list.some(p => p.id === id));
  const free = list.filter(p => !placeOn(b, p.id, kind, day));
  const move = (unit: string | null) => { save('assign', { participants: selected, unit, day, kind }); choose([]); };
  const none = kind === 'group' ? tr('Без группы') : tr('Без комнаты');
  return (
    <>
      <Segmented mode="filter" row label={tr('Состав')} value={kind} onChange={v => { setKind(v); choose([]); }} items={[
        { value: 'group', label: tr('Группы') }, { value: 'room', label: tr('Комнаты') }, { value: 'last', label: tr('Выезд') }]} />
      {kind === 'last' && <p className="cd-note">{tr('Укажите последний день, если ребенок уезжает раньше.')}</p>}
      {kind !== 'last' && edit && (
        <details className="cd-add" open={units.length === 0 || undefined}>
          <summary>{kind === 'group' ? tr('Новая группа') : tr('Новая комната')}</summary>
          <form onSubmit={e => { e.preventDefault(); const f = e.currentTarget; save(kind, { name: new FormData(f).get('name') }); f.reset(); }}>
            <input className="ks-input" required name="name" maxLength={80} aria-label={tr('Название')} placeholder={tr('Название')} />
            <button className={btn}>{kind === 'group' ? tr('Добавить группу') : tr('Добавить комнату')}</button>
          </form>
        </details>
      )}
      {kind !== 'last' && edit && units.length > 0 && (
        <div className="cd-move">
          {selected.length === 0 ? (
            <>
              <span>{tr('Отметьте детей и выберите, куда их перевести.')}</span>
              {free.length > 0 && <button type="button" className={btn} onClick={() => choose(free.map(p => p.id))}>{tr('Отметить всех: {x}', { x: none + ' (' + free.length + ')' })}</button>}
            </>
          ) : (
            <>
              <span role="status">{tr('Отмечено {x}. Перевести с {y}:', { x: selected.length, y: shortDate(day) })}</span>
              <div>
                {units.map(u => <button key={u.id} type="button" className="ks-btn" onClick={() => move(u.id)}>{u.name}</button>)}
                <button type="button" className={btn} onClick={() => move(null)}>{none}</button>
              </div>
            </>
          )}
        </div>
      )}
      <ul className="cd-list">
        {list.map(p => {
          const at = b.units.find(u => u.id === placeOn(b, p.id, kind, day))?.name ?? none;
          const name = <span className="cd-name">{p.name}{p.guest && <small>{tr('Гость')}</small>}</span>;
          return (
            <li key={p.id}>
              {kind === 'last' ? (
                <label className="cd-row">{name}
                  {/* Не поле даты: iPhone сразу ставит в пустое поле сегодняшнее число, а оно вне сбора. */}
                  <select className="ks-input" disabled={!edit} value={p.last ?? ''} onChange={e => save('departure', { participant: p.id, day: e.target.value || null })}>
                    <option value="">{tr('До конца')}</option>
                    {campDays(b.start, b.end).map(d => <option key={d} value={d}>{shortDate(d)}</option>)}
                  </select>
                </label>
              ) : edit && units.length > 0 ? (
                <label className="cd-row">
                  <input type="checkbox" checked={selected.includes(p.id)} onChange={e => choose(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id))} />
                  {name}<span className="cd-off">{at}</span>
                </label>
              ) : <div className="cd-row">{name}<span className="cd-off">{at}</span></div>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Totals({ book: b, category: a, admin, edit, save, publish, pending }: { book: Book; category?: Category; admin: boolean; edit: boolean; save: Write; publish: () => void; pending: boolean }) {
  const [reason, explain] = useState('');
  const names = new Map([...b.people, ...b.units].map(p => [p.id, p.name]));
  const rows = b.ranking.filter(x => x.nid === a?.id);
  return (
    <>
      <p className="cd-note">{a?.winner ? tr('Победы считаются по дням.') : tr('Для места нужны оценки минимум за половину дней участия.')}</p>
      {rows.length === 0 && <p>{tr('Пока нет отметок')}</p>}
      <ul className="cd-list">
        {rows.map(x => (
          <li key={x.subject} className="cd-row">
            <strong className="cd-place">{x.place ?? '—'}</strong>
            <span className="cd-name">{names.get(x.subject) ?? '—'}{!a?.winner && <small>{tr('Дней с оценкой: {x} из {y}', { x: x.scored, y: x.days })}</small>}</span>
            <strong>{x.value?.toFixed(a?.winner ? 0 : 1) ?? '—'}</strong>
          </li>
        ))}
      </ul>
      {admin && b.phase === 'draft' && <button type="button" className={btn} onClick={() => save('ready')}>{tr('Передать на проверку')}</button>}
      {b.role === 'owner' && (edit ? (
        <>
          {b.warnings && (
            <section aria-label={tr('Проверка перед публикацией')}>
              <h3>{tr('Проверка перед публикацией')}</h3>
              <p>{tr('Нет оценок')}: {b.warnings.missing_scores}</p>
              <p>{tr('Недостаточно оценок для зачета')}: {b.warnings.below_threshold}</p>
              <p>{tr('Не отмечено присутствие')}: {b.warnings.unmarked_attendance}</p>
            </section>
          )}
          <button type="button" className="ks-btn" disabled={!b.warnings || pending} onClick={publish}>{tr('Опубликовать')}</button>
        </>
      ) : (
        <form onSubmit={e => { e.preventDefault(); save('correct', { reason }); }}>
          <input className="ks-input" aria-label={tr('Причина')} placeholder={tr('Причина')} maxLength={400} value={reason} onChange={e => explain(e.target.value)} />
          <button disabled={!reason.trim()} className={btn}>{tr('Открыть исправления')}</button>
        </form>
      ))}
    </>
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
    if (Array.isArray(body.participants)) rows.push(body.participants.map(id => b.people.find(p => p.id === id)?.name ?? '—').join(', '));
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
    presence_all: tr('Все на месте'),
    category: tr('Номинация'),
    score: tr('Оценка'),
    score_all: tr('Остальным 4'),
    ready: tr('На проверке'),
    publish: tr('Опубликовать'),
    correct: tr('Исправление'),
  };
  const kinds = [
    { title: tr('Оценка 1–5'), items: b.categories.filter(x => !x.winner && !x.room) },
    { title: tr('Победитель дня'), items: b.categories.filter(x => x.winner && !x.room) },
    { title: tr('Комнаты'), items: b.categories.filter(x => x.room) },
  ];
  return (
    <>
      <fieldset disabled={!edit}>
        <h2>{tr('Тренеры')}</h2>
        <div className="cd-switches">
          {b.staff.map(s => <SwitchRow key={s.id} id={'cd-s-' + s.id} label={s.name} checked={s.enabled} disabled={!edit} onChange={enabled => save('staff', { id: s.id, enabled })} />)}
        </div>
        <h2>{tr('Номинации')}</h2>
        {kinds.filter(k => k.items.length > 0).map(k => (
          <div key={k.title}>
            <h3>{k.title}</h3>
            <div className="cd-switches">
              {k.items.map(x => <SwitchRow key={x.id} id={'cd-c-' + x.id} checked={x.enabled} disabled={!edit}
                label={tr(x.name) + (x.team ? ' · ' + (b.units.find(u => u.id === x.team)?.name ?? '') : '')}
                onChange={enabled => save('category', { nomination: x.id, enabled })} />)}
            </div>
          </div>
        ))}
        <details className="cd-add">
          <summary>{tr('Своя номинация')}</summary>
          <form
            onSubmit={e => {
              e.preventDefault();
              const form = e.currentTarget, f = new FormData(form), scope = f.get('scope');
              save('category', { name: f.get('name'), winner: f.get('type') === 'winner', room: scope === 'room', unit: scope === 'room' ? null : scope || null });
              form.reset();
            }}
          >
            <input className="ks-input" name="name" required maxLength={80} aria-label={tr('Название')} placeholder={tr('Название')} />
            <select className="ks-input" name="type" aria-label={tr('Тип')}>
              <option value="">{tr('Оценка 1–5')}</option>
              <option value="winner">{tr('Победитель дня')}</option>
            </select>
            <select className="ks-input" name="scope" aria-label={tr('Кого оцениваем')}>
              <option value="">{tr('Все участники')}</option>
              <option value="room">{tr('Комнаты')}</option>
              {b.units.filter(x => x.kind === 'group').map(x => <option value={x.id} key={x.id}>{x.name}</option>)}
            </select>
            <button className={btn}>{tr('Добавить')}</button>
          </form>
        </details>
        <details className="cd-add">
          <summary>{tr('Переименовать номинацию')}</summary>
          <form onSubmit={e => { e.preventDefault(); const form = e.currentTarget, f = new FormData(form); save('category', { nomination: f.get('nomination'), name: f.get('name') }); form.reset(); }}>
            <select className="ks-input" name="nomination" aria-label={tr('Номинация')}>{b.categories.map(x => <option key={x.id} value={x.id}>{tr(x.name)}</option>)}</select>
            <input className="ks-input" name="name" required maxLength={80} aria-label={tr('Новое название')} placeholder={tr('Новое название')} />
            <button className={btn}>{tr('Сохранить')}</button>
          </form>
        </details>
      </fieldset>
      <details className="cd-add">
        <summary>{tr('Последние изменения')}</summary>
        {b.history.map(h => (
          <details key={h.revision}>
            <summary>#{h.revision} · {operations[h.operation] ?? h.operation} · {b.authors[h.actor]}</summary>
            {new Date(h.created).toLocaleString('en-GB', { timeZone: intlZone() })}
            {h.previous && <div>{tr('Было')} {describe(h.previous)}</div>}
            {tr('Стало')} {describe(h.body)}
          </details>
        ))}
      </details>
    </>
  );
}
