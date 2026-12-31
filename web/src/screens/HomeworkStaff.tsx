import { useCallback, useEffect, useRef, useState } from 'react';
import { fmtDate, groupInOrder, plural, type CoachGroup } from '../lib/coach';
import { useGroupOrder } from '../lib/groupOrder';
import { SKILLS, audienceChanged, dayOf, homeworkError, hwRpc, reviewIsStale, skillLabel, youtubeId, type HomeworkState, type LibraryTask, type QueueItem } from '../lib/homework';
import { isOverdue, remoteError, remoteMissing, remoteDateTime, type RemoteAdminData, type RemoteStudent } from '../lib/remoteCoach';
import { useDirtyGuard, useNav, useNavState, useSubEntry } from '../nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { EmptyState, ListRow, Pill, SwitchRow, type Tone } from '../ui/components';
import { LessonVideo, SubmissionVideo } from '../ui/HomeworkVideo';
import { SectionTabs } from '../ui/SectionTabs';
import { PlayerSearch } from '../ui/PlayerSearch';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { RemoteAdminList, RemoteStudentCard } from './RemoteAdmin';
import { tr } from '../i18n';
import './Homework.css';

// Домашние задания для тренера и администратора (Issue #265): проверка видео и библиотека заданий.
// Вложенные экраны (проверка, задание, форма) — записи стека, «Назад» регистрирует NavRoot.

interface Data { state: HomeworkState; queue: { total: number; items: QueueItem[] }; library: LibraryTask[]; remote: { data: RemoteAdminData | null; error: string | null } | null }
// Подписка — отдельный раздел: ее сбой не закрывает проверку видео. До миграции 0430 вкладки нет.
const loadRemote = async (s: HomeworkState): Promise<Data['remote']> => {
  if (!s.admin) return null;
  try {
    const data = await hwRpc<RemoteAdminData | null>('remote_admin');
    return data ? { data, error: null } : null;
  } catch (e) {
    return remoteMissing(e) ? null : { data: null, error: remoteError(e) };
  }
};
const dueLabel = (q: QueueItem) => (q.due_at ? tr('Ответить до {when}', { when: remoteDateTime(q.due_at) }) : null);
const STATUS: Record<LibraryTask['status'], { label: string; tone: Tone }> = {
  draft: { label: tr('Черновик'), tone: 'warning' }, published: { label: tr('Опубликовано'), tone: 'success' }, archived: { label: tr('В архиве'), tone: 'neutral' },
};

export default function HomeworkStaff({ groups, onBack }: { groups: CoachGroup[]; onBack?: () => void }) {
  const nav = useNav();
  const reviewId = useSubEntry('hw.review')?.params.id;
  const editEntry = useSubEntry('hw.edit');
  const taskId = useSubEntry('hw.item')?.params.id;
  const studentId = useSubEntry('hw.student')?.params.id;
  const [tab, setTab] = useNavState<'queue' | 'tasks' | 'remote'>('hw.tab', 'queue', { entry: onBack ? 1 : undefined });
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<{ id: string; text: string } | null>(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const state$ = hwRpc<HomeworkState>('homework_state');
      const [state, remote, queue, library] = await Promise.all([
        state$, state$.then(loadRemote), hwRpc<Data['queue']>('homework_queue', { p_limit: 100 }), hwRpc<LibraryTask[]>('homework_library'),
      ]);
      if (mine === seq.current) { setData({ state, remote, queue, library }); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(homeworkError(e));
    }
  }, []);
  useEffect(() => { void load(); return () => { seq.current++; }; }, [load]);

  const nested = Boolean(reviewId || editEntry || taskId || studentId);
  const back = nested ? <BackNav onBack={() => nav.back()} managed /> : onBack ? <BackNav onBack={onBack} managed /> : null;
  if (error && !data) return <Failure title={tr('Не удалось загрузить задания')} text={error} back={back} onRetry={() => { setError(null); void load(); }} />;
  if (!data) return <>{back}<Loading title={tr('Домашние задания')} /></>;

  if (editEntry) {
    const task = editEntry.params.id ? data.library.find(t => t.id === editEntry.params.id) : undefined;
    return <main className="page hw-page">{back}<Editor key={task?.id ?? 'new'} task={task} onSaved={async () => { await load(); nav.back(); }} /></main>;
  }
  if (taskId) {
    const task = data.library.find(t => t.id === taskId);
    return <main className="page hw-page">{back}{task ? <Item key={task.id} task={task} groups={groups} everyone={data.state.enabled && !data.state.groups} reload={load} /> : <EmptyState icon="alert" title={tr('Задание не найдено')} />}</main>;
  }
  if (studentId) {
    const remote = data.remote?.data;
    const m = remote?.members.find(x => x.member_id === studentId);
    return (
      <main className="page hw-page">
        {back}
        {error && <p className="error" role="alert">{error}</p>}
        {remote && m ? <RemoteStudentCard key={m.member_id} m={m} data={remote} reload={load} onRemoved={() => nav.back()} /> : <EmptyState icon="alert" title={tr('Ученик не найден')} />}
      </main>
    );
  }
  if (reviewId) {
    const item = data.queue.items.find(q => q.id === reviewId);
    return (
      <main className="page hw-page">
        {back}
        {item ? <Review key={item.id} item={item} reload={load} onDone={async text => { setReviewed({ id: item.id, text }); await load(); nav.back(); }} />
          : <EmptyState icon="alert" title={tr('Видео больше не ждет проверки')} text={tr('Его уже проверили или отозвали.')} />}
      </main>
    );
  }
  return (
    <main className="page hw-page">
      {back}
      <h1>{tr('Домашние задания')}</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {data.state.admin && <Enable on={data.state.enabled} chosen={data.state.groups} audience={data.state.audience} groups={groups} reload={load} />}
      {!data.state.enabled && <p className="muted">{tr('Семьи раздел пока не видят. Задания можно готовить заранее.')}</p>}
      {!data.state.admin && data.state.enabled && data.state.groups && <p className="muted">{pilotNote(groups, data.state.groups)}</p>}
      <SectionTabs label={tr('Домашние задания')} value={tab} onChange={setTab}
        items={[{ value: 'queue', label: data.queue.total ? tr('Проверка ({n})', { n: data.queue.total }) : tr('Проверка') }, { value: 'tasks', label: tr('Задания') }, ...(data.remote ? [{ value: 'remote' as const, label: tr('Подписка') }] : [])]}>
      {tab === 'remote' && data.remote ? (
        data.remote.data ? <RemoteAdminList data={data.remote.data} hasTasks={data.library.some(t => t.status === 'published')} reload={load} />
          : <div className="ks-card" role="alert"><p>{tr('Не удалось загрузить подписку')}. {data.remote.error}</p><button type="button" className="ks-btn secondary" onClick={() => void load()}>{tr('Повторить')}</button></div>
      ) : tab !== 'tasks' ? (
        <>
          {reviewed && <Undo key={reviewed.id} {...reviewed} onUndone={async () => { setReviewed(null); await load(); }} />}
          {!data.queue.items.length && <EmptyState icon="calendar" title={tr('Все проверено')} text={tr('Новые видео появятся здесь.')} />}
          <div className="hw-list">
            {data.queue.items.map(q => (
              <ListRow key={q.id} title={q.full_name} avatar={q.full_name} sub={[q.title, [q.remote ? tr('Дистанционно') : q.group_name, dayOf(q.submitted_at), q.attempt > 1 ? tr('Попытка {n}', { n: q.attempt }) : null].filter(Boolean).join(' · '), ...(dueLabel(q) ? [dueLabel(q)!] : [])]}
                end={isOverdue(q.due_at) ? <Pill tone="danger">{tr('Просрочено')}</Pill> : undefined}
                onClick={() => nav.push('hw.review', { id: q.id })} />
            ))}
          </div>
          {data.queue.total > data.queue.items.length && <p className="muted">{tr('Показаны первые {n}, самые старые.', { n: data.queue.items.length })}</p>}
        </>
      ) : (
        <>
          <button type="button" className="ks-btn" onClick={() => nav.push('hw.edit')}>{tr('Новое задание')}</button>
          {!data.library.length && <EmptyState icon="calendar" title={tr('Заданий пока нет')} text={tr('Добавьте первое: навык, уровень и ссылку на видеоурок.')} />}
          {groupInOrder([...data.library].sort((a, b) => SKILLS.indexOf(a.skill as never) - SKILLS.indexOf(b.skill as never) || a.level - b.level), t => t.skill).map(([skill, items]) => (
            <section key={skill}>
              <h2>{skillLabel(skill)}</h2>
              <div className="hw-list">
                {items.map(t => (
                  <ListRow key={t.id} title={t.title} sub={[tr('Уровень {n}', { n: t.level }), ...(t.accepted ? [tr('Принято видео: {n}', { n: t.accepted })] : [])]}
                    end={<Pill tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Pill>} onClick={() => nav.push('hw.item', { id: t.id })} />
                ))}
              </div>
            </section>
          ))}
        </>
      )}
      </SectionTabs>
    </main>
  );
}

/** Тренеру: какие из его групп видят раздел во время пробного запуска (0413). */
function pilotNote(mine: CoachGroup[], chosen: string[]): string {
  const names = mine.filter(g => chosen.includes(g.id)).map(g => g.name);
  return names.length ? tr('Пробный запуск. Из ваших групп раздел видят: {names}.', { names: names.join(', ') }) : tr('Пробный запуск. Ваши группы раздел пока не видят.');
}

/** Выключатель раздела и выбор групп (П1–П3). chosen: undefined до миграции 0413 (выбора нет), null: весь клуб.
 *  audience: сохраненное состояние, которое видит администратор; сервер включает раздел, только если оно не изменилось. */
function Enable({ on, chosen, audience, groups, reload }: { on: boolean; chosen: string[] | null | undefined; audience: string | null | undefined; groups: CoachGroup[]; reload: () => Promise<void> }) {
  const { sortGroups } = useGroupOrder(); // порядок из настроек клуба
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[] | null>(chosen ?? null);
  // состояние на сервере изменилось: показываем его, а не прежний выбор (до отрисовки, без эффекта)
  const [seen, setSeen] = useState(audience);
  if (seen !== audience) { setSeen(audience); setPicked(chosen ?? null); }
  const names = sortGroups(groups).filter(g => picked?.includes(g.id)).map(g => g.name).join(', ');
  const dirty = chosen !== undefined && [...(picked ?? ['all'])].sort().join() !== [...(chosen ?? ['all'])].sort().join();
  const save = async (title: string, note: string, confirmLabel: string, v: boolean) => {
    if (busy) return;
    if (v && picked && !names) { setError(tr('Выберите хотя бы одну группу.')); return; }
    if (!(await ask({ title, note, confirmLabel }))) return;
    setBusy(true);
    setError(null);
    try {
      // включение и список групп одним запросом: показ всегда совпадает с тем, что подтвердил администратор (П3)
      if (v && chosen !== undefined) await hwRpc('homework_show', { p_groups: picked && groups.filter(g => picked.includes(g.id)).map(g => g.id), p_seen: audience ?? null });
      else await hwRpc('homework_set_enabled', { p_on: v });
      await reload();
    } catch (e) {
      setError(homeworkError(e));
      if (audienceChanged(e)) await reload(); // показать новое состояние, подтвердить заново
    }
    setBusy(false);
  };
  const who = picked ? tr('Раздел увидят только группы: {names}.', { names }) : tr('Раздел увидит весь клуб.');
  const set = (v: boolean) => (v
    ? save(tr('Показать раздел семьям?'), `${tr('Родители и дети увидят опубликованные задания и смогут отправлять видео.')}${chosen === undefined ? '' : ` ${who}`}`, tr('Показать'), true)
    : save(tr('Скрыть раздел от семей?'), tr('Семьи перестанут видеть задания. Видео и оценки сохранятся.'), tr('Скрыть'), false));
  return (
    <>
      <SwitchRow id="hw-enabled" label={tr('Показывать семьям')} checked={on} disabled={busy} onChange={v => void set(v)} />
      {chosen !== undefined && (
        <>
          <span className="ks-field-label" id="hw-who-l">{tr('Кому показывать')}</span>
          <div className="ks-chips" role="group" aria-labelledby="hw-who-l">
            <button type="button" className="ks-chip" aria-pressed={!picked} disabled={busy} onClick={() => { setError(null); setPicked(null); }}>{tr('Весь клуб')}</button>
            {sortGroups(groups).map(g => (
              <button key={g.id} type="button" className="ks-chip" aria-pressed={picked?.includes(g.id) ?? false} disabled={busy}
                onClick={() => { setError(null); setPicked(p => (p?.includes(g.id) ? p.filter(x => x !== g.id) : [...(p ?? []), g.id])); }}>{g.name}</button>
            ))}
          </div>
          {on && dirty && <button type="button" className="ks-btn" disabled={busy} onClick={() => void save(tr('Изменить, кому показан раздел?'), who, tr('Сохранить'), true)}>{tr('Сохранить выбор')}</button>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {dialog}
    </>
  );
}

function Undo({ id, text, onUndone }: { id: string; text: string; onUndone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      await hwRpc('homework_review_cancel', { p_id: id });
      await onUndone();
    } catch (e) {
      setError(homeworkError(e));
      setBusy(false);
    }
  };
  return (
    <div className="ks-card" role="status" style={{ marginBottom: 12 }}>
      <p>{text}</p>
      <button type="button" className="ks-btn secondary sm" disabled={busy} onClick={() => void undo()}>{tr('Отменить решение')}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

function Review({ item, reload, onDone }: { item: QueueItem; reload: () => Promise<void>; onDone: (text: string) => Promise<void> }) {
  const [stars, setStars] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDirtyGuard(!saved && (stars !== null || comment.trim() !== ''));
  const decide = async (accept: boolean) => {
    if (busy) return;
    if (accept && !stars) return setError(homeworkError('stars required'));
    if (!accept && !comment.trim()) return setError(homeworkError('comment required'));
    setBusy(true);
    setError(null);
    try {
      const r = await hwRpc<{ points: number }>('homework_review', { p_id: item.id, p_accept: accept, p_stars: accept ? stars : null, p_comment: comment.trim() || null });
      setSaved(true);
      await onDone(accept
        ? r.points > 0 ? tr('{name}: принято, +{n}', { name: item.full_name, n: `${r.points} ${plural(r.points)}` }) : tr('{name}: принято', { name: item.full_name })
        : tr('{name}: нужно повторить', { name: item.full_name }));
    } catch (e) {
      setError(homeworkError(e));
      setBusy(false);
      if (reviewIsStale(e)) { setSaved(true); await reload(); }
    }
  };
  return (
    <>
      <h1>{item.full_name}</h1>
      <p className="muted">{[item.remote ? tr('Дистанционно') : item.group_name, dayOf(item.submitted_at), item.attempt > 1 ? tr('Попытка {n}', { n: item.attempt }) : null, dueLabel(item)].filter(Boolean).join(' · ')}</p>
      <p><b>{item.title}</b> · {tr('{skill}, уровень {level}', { skill: skillLabel(item.skill), level: item.level })}</p>
      <SubmissionVideo id={item.id} />
      {item.criteria && <><h2>{tr('На что смотреть')}</h2><p className="hw-text">{item.criteria}</p></>}
      <span className="ks-field-label" id="hw-stars-l">{tr('Оценка')}</span>
      <div className="hw-stars" role="group" aria-labelledby="hw-stars-l">
        {[1, 2, 3].map(n => <button key={n} type="button" className="ks-chip" aria-label={tr('{n} из 3', { n })} aria-pressed={stars === n} disabled={busy} onClick={() => setStars(n)}>{'★'.repeat(n)}</button>)}
      </div>
      <ExpandableTextarea label={tr('Комментарий для ребенка')} value={comment} onChange={setComment} rows={3} maxLength={500} readOnly={busy} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ks-btns">
        <button type="button" className="ks-btn" disabled={busy} onClick={() => void decide(true)}>{tr('Принять')}</button>
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void decide(false)}>{tr('На повтор')}</button>
      </div>
    </>
  );
}

function Editor({ task, onSaved }: { task?: LibraryTask; onSaved: () => Promise<void> }) {
  const [f, setF] = useState({
    title: task?.title ?? '', skill: task?.skill ?? SKILLS[0] as string, level: String(task?.level ?? 1), description: task?.description ?? '',
    criteria: task?.criteria ?? '', video_url: task?.video_url ?? '', difficulty: String(task?.difficulty ?? 1), points: String(task?.points ?? 1),
  });
  const [first] = useState(f);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDirtyGuard(!saved && JSON.stringify(f) !== JSON.stringify(first));
  const set = (k: keyof typeof f) => (v: string) => setF(p => ({ ...p, [k]: v }));
  const save = async () => {
    if (busy) return;
    if (!f.title.trim()) return setError(homeworkError('title required'));
    if (f.video_url.trim() && !youtubeId(f.video_url.trim())) return setError(homeworkError('bad task'));
    setBusy(true);
    setError(null);
    try {
      await hwRpc('homework_task_save', { p_id: task?.id ?? null, p: {
        ...f, title: f.title.trim(), video_url: f.video_url.trim(), level: Number(f.level), difficulty: Number(f.difficulty), points: Number(f.points),
      } });
      setSaved(true);
      await onSaved();
    } catch (e) {
      setError(homeworkError(e));
      setBusy(false);
    }
  };
  const select = (id: string, label: string, k: 'skill' | 'level' | 'difficulty' | 'points', items: [string, string][]) => (
    <div>
      <label className="ks-field-label" htmlFor={id}>{label}</label>
      <select id={id} className="ks-select" value={f[k]} onChange={e => set(k)(e.target.value)}>{items.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </div>
  );
  const range = (a: number, b: number): [string, string][] => Array.from({ length: b - a + 1 }, (_, i) => [String(a + i), String(a + i)]);
  return (
    <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <h1>{task ? tr('Изменить задание') : tr('Новое задание')}</h1>
      <label className="ks-field-label" htmlFor="hw-title">{tr('Название')}</label>
      <input id="hw-title" className="ks-input" value={f.title} maxLength={120} onChange={e => set('title')(e.target.value)} />
      {select('hw-skill', tr('Навык'), 'skill', SKILLS.map(s => [s, skillLabel(s)]))}
      {select('hw-level', tr('Уровень'), 'level', range(1, 20))}
      <label className="ks-field-label" htmlFor="hw-url">{tr('Ссылка на видеоурок (YouTube)')}</label>
      <input id="hw-url" className="ks-input" type="url" inputMode="url" value={f.video_url} placeholder="https://youtu.be/…" onChange={e => set('video_url')(e.target.value)} />
      <ExpandableTextarea label={tr('Что делать')} value={f.description} onChange={set('description')} rows={4} maxLength={2000} />
      <ExpandableTextarea label={tr('На что смотрит тренер')} value={f.criteria} onChange={set('criteria')} rows={3} maxLength={1000} />
      {select('hw-diff', tr('Сложность'), 'difficulty', [['1', tr('Легко')], ['2', tr('Средне')], ['3', tr('Сложно')]])}
      {select('hw-points', tr('Баллы за принятое видео'), 'points', range(0, 5))}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="ks-btn" disabled={busy}>{busy ? tr('Сохраняю…') : tr('Сохранить')}</button>
    </form>
  );
}

function Item({ task, groups, everyone, reload }: { task: LibraryTask; groups: CoachGroup[]; everyone: boolean; reload: () => Promise<void> }) {
  const nav = useNav();
  const { sortGroups } = useGroupOrder(); // порядок из настроек клуба
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [due, setDue] = useState('');
  const [students, setStudents] = useState<RemoteStudent[]>([]);
  useEffect(() => { // дистанционных учеников нет в общем поиске игроков; без 0430 или при сбое блока просто нет
    let live = true;
    void hwRpc<RemoteStudent[] | null>('remote_students').then(r => { if (live && Array.isArray(r)) setStudents(r); }, () => {});
    return () => { live = false; };
  }, []);
  const freeStudents = students.filter(s => !task.assignments.some(a => a.player_id === s.player_id));
  const act = async (run: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const text = await run();
      await reload();
      setNote(text);
    } catch (e) {
      setError(homeworkError(e));
    }
    setBusy(false);
  };
  const status = async (to: 'published' | 'archived') => {
    if (to === 'archived' && !(await ask({ title: tr('Убрать задание в архив?'), note: tr('Семьи перестанут его видеть, назначения снимутся. Отправленные видео и оценки останутся.'), confirmLabel: tr('В архив') }))) return;
    await act(async () => { await hwRpc('homework_task_status', { p_id: task.id, p_status: to }); return null; });
  };
  const assign = (g: string[], player: string | null) => act(async () => {
    await hwRpc('homework_assign', { p_task: task.id, p_groups: g, p_player: player, p_due: due || null });
    setPicked([]);
    if (player && students.some(s => s.player_id === player)) return tr('Задание назначено, родитель получит сообщение.'); // подписка от пробных групп не зависит
    return everyone ? tr('Задание назначено, семьи получат сообщение.') : tr('Задание назначено. Сообщение придет семьям, которым показан раздел.');
  });
  return (
    <>
      <h1>{task.title}</h1>
      <p className="muted">{tr('{skill}, уровень {level}', { skill: skillLabel(task.skill), level: task.level })} · {task.points} {plural(task.points)} <Pill tone={STATUS[task.status].tone}>{STATUS[task.status].label}</Pill></p>
      <LessonVideo url={task.video_url} title={task.title} />
      {task.description && <p className="hw-text">{task.description}</p>}
      {task.criteria && <><h2>{tr('На что смотреть')}</h2><p className="hw-text">{task.criteria}</p></>}
      {task.can_edit && (
        <div className="ks-btns">
          {task.status !== 'published' && <button type="button" className="ks-btn" disabled={busy} onClick={() => void status('published')}>{tr('Опубликовать')}</button>}
          <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => nav.push('hw.edit', { id: task.id })}>{tr('Изменить')}</button>
          {task.status !== 'archived' && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void status('archived')}>{tr('В архив')}</button>}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {task.status === 'published' && (
        <section className="ks-card" style={{ marginTop: 12 }}>
          <h2>{tr('Назначить')}</h2>
          <p className="muted">{tr('Назначенное задание открыто сразу, даже если до этого уровня ребенок еще не дошел.')}</p>
          <label className="ks-field-label" htmlFor="hw-due">{tr('Сдать до (необязательно)')}</label>
          <input id="hw-due" type="date" className="ks-input" value={due} onChange={e => setDue(e.target.value)} />
          <span className="ks-field-label" id="hw-groups-l">{tr('Группы')}</span>
          <div className="ks-chips" role="group" aria-labelledby="hw-groups-l">
            {sortGroups(groups).map(g => <button key={g.id} type="button" className="ks-chip" aria-pressed={picked.includes(g.id)} onClick={() => setPicked(p => (p.includes(g.id) ? p.filter(x => x !== g.id) : [...p, g.id]))}>{g.name}</button>)}
          </div>
          <button type="button" className="ks-btn" disabled={busy || !picked.length} onClick={() => void assign(picked, null)}>{tr('Назначить группам')}</button>
          <PlayerSearch id="hw-player" label={tr('Или одному игроку')} placeholder={tr('Имя игрока')} busy={busy} actionLabel={tr('Назначить')}
            exclude={id => task.assignments.some(a => a.player_id === id)} onPick={p => assign([], p.id)} />
          {freeStudents.length > 0 && (
            <>
              <span className="ks-field-label" id="hw-remote-l">{tr('Или дистанционному ученику')}</span>
              <div className="ks-chips" role="group" aria-labelledby="hw-remote-l">
                {freeStudents.map(s => <button key={s.player_id} type="button" className="ks-chip" disabled={busy} onClick={() => void assign([], s.player_id)}>{s.name}</button>)}
              </div>
            </>
          )}
        </section>
      )}
      {task.assignments.length > 0 && (
        <section>
          <h2>{tr('Кому назначено')}</h2>
          <div className="hw-list">
            {task.assignments.map(a => (
              <ListRow key={a.id} title={a.name ?? '—'} sub={a.due_on ? [tr('Сдать до {date}', { date: fmtDate(a.due_on) })] : []}
                end={<button type="button" className="ks-btn sm secondary" disabled={busy} aria-label={tr('Снять назначение: {name}', { name: a.name ?? '' })} onClick={() => void act(async () => { await hwRpc('homework_unassign', { p_id: a.id }); return null; })}>{tr('Снять')}</button>} />
            ))}
          </div>
        </section>
      )}
      {dialog}
    </>
  );
}
