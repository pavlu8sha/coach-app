import { useCallback, useEffect, useRef, useState } from 'react';
import { clubDay } from '../lib/clubTime';
import { fmtDate, groupInOrder, plural } from '../lib/coach';
import {
  CONSENT_VERSION, REMOTE_CONSENT_VERSION, SKILLS, checkVideoFile, cleanupVideos, homeworkError, hwRpc, loadHomeworkState, sendVideo, skillLabel,
  type FamilyTask, type FamilyView, type HomeworkState, type Submission, type SubmissionStatus, type UploadProgress,
} from '../lib/homework';
import { remoteCanSend, videosLeft, type RemoteView } from '../lib/remoteCoach';
import { useDirtyGuard, useNav, useSubEntry } from '../nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { EmptyState, ListRow, Pill, type Tone } from '../ui/components';
import { LessonVideo, SubmissionVideo } from '../ui/HomeworkVideo';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';
import './Homework.css';

// Домашние задания для родителя и ребенка (Issue #265). Открывается записью стека, «Назад» регистрирует NavRoot.
// Данные не кэшируются между открытиями: на общем телефоне чужие задания и видео не должны мелькнуть.

const STATUS: Record<SubmissionStatus, { label: string; tone: Tone }> = {
  pending: { label: tr('На проверке'), tone: 'warning' },
  accepted: { label: tr('Зачтено'), tone: 'success' },
  retry: { label: tr('Повторить'), tone: 'danger' },
};
const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);
/** День по часам клуба из времени сервера. */
export const dayOf = (ts: string) => fmtDate(clubDay(ts));

/** Показывать ли семье вход: раздел включен клубом (Э1) или выключен, но есть что отозвать (Д6). С 0413 вход свой у каждого ребенка (П6). */
export function useHomeworkForFamily(): (playerId: string) => boolean {
  const [state, setState] = useState<HomeworkState | null>(null);
  useEffect(() => {
    let live = true;
    void loadHomeworkState().then(s => { if (live) setState(s); });
    return () => { live = false; };
  }, []);
  return id => (Array.isArray(state?.players) ? state.players.includes(id) : state?.enabled === true || state?.keep === true);
}

export default function HomeworkFamily({ playerId, onBack }: { playerId: string; onBack: () => void }) {
  const nav = useNav();
  const taskId = useSubEntry('hw.task')?.params.id;
  const [view, setView] = useState<FamilyView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setRefreshing(true);
    try {
      const v = await hwRpc<FamilyView>('homework_player', { p: playerId });
      if (mine === seq.current) { setView(v); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(homeworkError(e));
    } finally {
      if (mine === seq.current) setRefreshing(false);
    }
  }, [playerId]);
  useEffect(() => {
    setView(null);
    void load();
    // A parent may grant or withdraw permission on another phone while this screen stays open.
    const resume = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', resume);
    return () => { seq.current++; document.removeEventListener('visibilitychange', resume); };
  }, [load]);

  const back = <BackNav onBack={taskId ? () => nav.back() : onBack} managed />;
  if (error && !view) return <Failure title={tr('Не удалось загрузить задания')} text={error} back={back} onRetry={() => { setError(null); void load(); }} />;
  if (!view) return <>{back}<Loading title={tr('Домашние задания')} /></>;
  // Keep the current task mounted while refreshing, preserving a file selection or progress if nothing changed.
  const refresh = <button type="button" className="ks-btn secondary sm" aria-label={tr('Обновить')} disabled={refreshing} onClick={() => void load()}>{refreshing ? tr('Обновляю…') : tr('Обновить')}</button>;
  if (!view.enabled) return <main className="page hw-page">{back}<h1>{tr('Домашние задания')}</h1>{refresh}<EmptyState icon="calendar" title={tr('Раздел сейчас выключен')} text={tr('Клуб временно не выдает домашние задания.')} />
    {error && <p className="error" role="alert">{error}</p>}
    {view.can_consent && (view.consent || view.my_consent) && <Consent view={view} playerId={playerId} reload={load} />}
    {view.history.length > 0 && <><h2>{tr('Мои видео')}</h2><VideoRetention /><div className="hw-list">{view.history.map(h => <Sent key={h.id} item={h} playerId={playerId} mayWithdraw={view.can_submit} reload={load} />)}</div></>}
  </main>;

  const lastOf = (id: string) => view.history.find(h => h.task_id === id); // сервер отдает новые первыми
  const task = taskId ? view.tasks.find(t => t.id === taskId) : undefined;
  if (taskId) {
    return (
      <main className="page hw-page">
        {back}
        {refresh}
        {error && <p className="error" role="alert">{error}</p>}
        {task?.open
          ? <Task key={task.id} task={task} view={view} playerId={playerId} reload={load} />
          : <EmptyState icon="alert" title={tr('Задание больше недоступно')} text={tr('Тренер снял его или изменил уровень.')} />}
      </main>
    );
  }

  const row = (t: FamilyTask) => {
    const last = lastOf(t.id);
    return (
      <ListRow key={t.id} title={t.title}
        sub={[
          tr('{skill}, уровень {level}', { skill: skillLabel(t.skill), level: t.level }),
          ...(t.assigned && t.due_on ? [tr('Сдать до {date}', { date: fmtDate(t.due_on) })] : []),
          ...(last?.status === 'accepted' && last.stars ? [<span aria-label={tr('Оценка: {n} из 3', { n: last.stars })}>{stars(last.stars)}</span>] : []),
        ]}
        end={last ? <Pill tone={STATUS[last.status].tone}>{STATUS[last.status].label}</Pill> : t.open ? undefined : <Pill>{tr('Закрыто')}</Pill>}
        onClick={t.open ? () => nav.push('hw.task', { id: t.id }) : undefined} />
    );
  };
  const done = (t: FamilyTask) => lastOf(t.id)?.status === 'accepted';
  const urgent = view.tasks.filter(t => t.assigned && t.open && !t.archived && !done(t)).sort((a, b) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999'));
  const rest = view.tasks.filter(t => !urgent.includes(t))
    .sort((a, b) => SKILLS.indexOf(a.skill as never) - SKILLS.indexOf(b.skill as never) || a.level - b.level);
  return (
    <main className="page hw-page">
      {back}
      <h1>{tr('Домашние задания')}</h1>
      <p className="muted">{view.name}</p>
      {refresh}
      {error && <p className="error" role="alert">{error}</p>}
      {view.remote && <Subscription r={view.remote} />}
      <Consent view={view} playerId={playerId} reload={load} />
      <VideoLimits />
      {(view.consent || !view.can_consent) && <VideoRetention />}
      {!view.tasks.length && <EmptyState icon="calendar" title={tr('Заданий пока нет')} text={tr('Когда тренер добавит задание, оно появится здесь.')} />}
      {urgent.length > 0 && <section><h2>{tr('От тренера')}</h2><div className="hw-list">{urgent.map(row)}</div></section>}
      {groupInOrder(rest, t => t.skill).map(([skill, items]) => (
        <section key={skill}><h2>{skillLabel(skill)}</h2><div className="hw-list">{items.map(row)}</div></section>
      ))}
      {rest.some(t => !t.open) && <p className="muted">{tr('Следующий уровень откроется, когда тренер примет предыдущий.')}</p>}
    </main>
  );
}

/** Остаток видео и срок ответа по оплаченному месяцу; после его конца — почему отправка закрыта. */
function Subscription({ r }: { r: RemoteView }) {
  if (r.state !== 'active') return <p className="ks-card" style={{ marginBottom: 12 }}>{tr('Подписка закончилась. Ответы тренера сохранились, а новые уроки и отправка видео откроются после оплаты.')}</p>;
  return (
    <section className="ks-card" style={{ marginBottom: 12 }}>
      <p><b>{tr('Осталось видео: {n} из {total}', { n: videosLeft(r), total: r.video_limit ?? 0 })}</b>{r.ends_at && <> · {tr('до {date}', { date: dayOf(r.ends_at) })}</>}</p>
      <p className="muted" style={{ marginBottom: 0 }}>{tr('Тренер отвечает на видео в течение {n} ч', { n: r.reply_hours ?? 0 })}</p>
    </section>
  );
}

function Consent({ view, playerId, reload }: { view: FamilyView; playerId: string; reload: () => Promise<void> }) {
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const who = view.remote ? tr('Видео видят только вы, тренер, которого назначил клуб, и администратор клуба.') : tr('Видео видят только вы, ребенок, тренер его группы и администратор клуба.');
  const set = async (on: boolean) => {
    if (!on && !(await ask({
      title: tr('Отозвать разрешение?'), note: tr('Все видео ребенка будут удалены, даже если другой родитель их разрешил. Непроверенные снимутся с проверки. Оценки и баллы останутся.'),
      confirmLabel: tr('Отозвать и удалить видео'), danger: true,
    }))) return;
    setBusy(true);
    setError(null);
    try {
      await hwRpc('homework_consent_set', { p: playerId, p_on: on, p_version: view.remote ? REMOTE_CONSENT_VERSION : CONSENT_VERSION });
      if (!on) void cleanupVideos(playerId);
      await reload();
    } catch (e) {
      setError(homeworkError(e));
    }
    setBusy(false);
  };
  if (!view.can_consent) return view.consent ? null : <p className="ks-card">{tr('Чтобы отправлять видео, попросите родителя открыть «Домашние задания» и дать разрешение.')}</p>;
  if (view.consent) {
    return (
      <details className="ks-details" style={{ marginBottom: 12 }}>
        <summary>{tr('Видео разрешены')}</summary>
        <p className="muted">{who}</p>
        <button type="button" className="ks-btn sm danger" disabled={busy} onClick={() => void set(false)}>{tr('Отозвать разрешение')}</button>
        {error && <p className="error" role="alert">{error}</p>}
        {dialog}
      </details>
    );
  }
  if (view.my_consent) { // свое разрешение есть, значит, отозвал другой родитель
    return (
      <section className="ks-card" style={{ marginBottom: 12 }}>
        <h2>{tr('Разрешение на видео')}</h2>
        <p>{tr('Вы разрешили видео, но другой родитель отозвал разрешение. Отправить видео можно, когда он снова разрешит.')}</p>
        <button type="button" className="ks-btn sm danger" disabled={busy} onClick={() => void set(false)}>{tr('Отозвать разрешение')}</button>
        {error && <p className="error" role="alert">{error}</p>}
        {dialog}
      </section>
    );
  }
  return (
    <section className="ks-card" style={{ marginBottom: 12 }}>
      <h2>{tr('Разрешение на видео')}</h2>
      <p>{tr('Ребенок выполняет упражнение дома, вы снимаете короткое видео, тренер проверяет его и отвечает.')}</p>
      <ul className="ks-checks">
        <li>{who}</li>
        <li>{tr('Через 30 дней после проверки видео удаляется. Непроверенное удаляется через 60 дней.')}</li>
        <li>{tr('Клуб нигде не публикует эти видео.')}</li>
        <li>{tr('Разрешение можно отозвать в любой момент: удалятся все видео ребенка, даже если другой родитель их разрешил.')}</li>
      </ul>
      {view.my_consent === false && <p className="muted">{tr('Сейчас разрешение отозвано.')}</p>}
      <button type="button" className="ks-btn" disabled={busy} onClick={() => void set(true)}>{busy ? tr('Сохраняю…') : tr('Разрешаю отправлять видео тренеру')}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

// Informational only: the server decides whether another video may be sent.
function VideoLimits() {
  return <p className="muted">{tr('До 50 МБ на видео. Не больше 3 видео на проверке одновременно для одного ребенка.')}</p>;
}

function VideoRetention() {
  return <p className="muted">{tr('Через 30 дней после проверки видео удаляется. Непроверенное удаляется через 60 дней.')}</p>;
}

function Task({ task, view, playerId, reload }: { task: FamilyTask; view: FamilyView; playerId: string; reload: () => Promise<void> }) {
  const history = view.history.filter(h => h.task_id === task.id);
  const last = history[0];
  const canSend = view.can_submit && view.active && !task.archived && last?.status !== 'pending' && last?.status !== 'accepted' && remoteCanSend(view.remote);
  return (
    <>
      <h1>{task.title}</h1>
      <p className="muted">
        {tr('{skill}, уровень {level}', { skill: skillLabel(task.skill), level: task.level })}
        {task.points > 0 && ` · ${tr('до {n}', { n: `${task.points} ${plural(task.points)}` })}`}
        {task.due_on && ` · ${tr('Сдать до {date}', { date: fmtDate(task.due_on) })}`}
      </p>
      <LessonVideo url={task.video_url} title={task.title} />
      {task.description && <p className="hw-text">{task.description}</p>}
      {task.criteria && <section className="ks-card"><h2>{tr('На что смотрит тренер')}</h2><p className="hw-text">{task.criteria}</p></section>}
      {!view.consent && canSend && <Consent view={view} playerId={playerId} reload={reload} />}
      {view.consent && canSend && <Send task={task} playerId={playerId} again={Boolean(last)} reload={reload} />}
      {view.remote && !remoteCanSend(view.remote) && last?.status !== 'pending' && last?.status !== 'accepted' && (
        <p className="ks-card">{view.remote.state === 'active' ? tr('Лимит видео за этот месяц исчерпан.') : tr('Подписка закончилась. Чтобы отправлять видео, оплатите следующий месяц.')}</p>
      )}
      {history.length > 0 && <><h2>{tr('Мои видео')}</h2>{(view.consent || !canSend || !view.can_consent || view.my_consent) && <VideoRetention />}</>}
      <div className="hw-list">{history.map(h => <Sent key={h.id} item={h} playerId={playerId} mayWithdraw={view.can_submit} reload={reload} />)}</div>
    </>
  );
}

function Send({ task, playerId, again, reload }: { task: FamilyTask; playerId: string; again: boolean; reload: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [percent, setPercent] = useState<number | null>(null); // не null: идет отправка
  const [error, setError] = useState<string | null>(null);
  const state = useRef<UploadProgress>({});
  const abort = useRef<AbortController | null>(null);
  useDirtyGuard(percent !== null);
  useEffect(() => () => abort.current?.abort(), []);

  const pick = (f: File | undefined) => {
    if (!f) return;
    const bad = checkVideoFile(f);
    state.current = {};
    setError(bad);
    setFile(bad ? null : f);
  };
  const send = async () => {
    if (!file || percent !== null) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setError(null);
    setPercent(0);
    try {
      await sendVideo({ player: playerId, task: task.id, file, state: state.current, onProgress: p => { if (!ctl.signal.aborted) setPercent(p); }, signal: ctl.signal });
    } catch (e) {
      if (!ctl.signal.aborted) setError(homeworkError(e));
    }
    if (ctl.signal.aborted) return;
    setPercent(null);
    await reload(); // и после ошибки: ответ мог потеряться, а видео уже у тренера
  };
  return (
    <section className="ks-card">
      <h2>{again ? tr('Отправить новое видео') : tr('Отправить видео')}</h2>
      <VideoLimits />
      <p className="muted">{tr('Снимите короткое видео. В кадре должны быть видны ноги и мяч.')}</p>
      {percent === null ? (
        <>
          {file && <p className="hw-text">{tr('Выбрано: {name}, {size} МБ', { name: file.name, size: Math.max(0.1, file.size / 1048576).toFixed(1) })}</p>}
          <div className="ks-btns">
            <label className={`ks-btn hw-file${file ? ' secondary' : ''}`}>
              {file ? tr('Выбрать другое') : tr('Снять или выбрать видео')}
              <input type="file" accept="video/*" onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {file && <button type="button" className="ks-btn" onClick={() => void send()}>{error ? tr('Отправить еще раз') : tr('Отправить тренеру')}</button>}
          </div>
        </>
      ) : (
        <div role="status">
          <progress className="hw-progress" max={100} value={percent} aria-label={tr('Отправка видео')} />
          <p>{percent < 100 ? tr('Отправляю: {n}%. Не закрывайте приложение.', { n: percent }) : tr('Проверяю файл…')}</p>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function Sent({ item, playerId, mayWithdraw, reload }: { item: Submission; playerId: string; mayWithdraw: boolean; reload: () => Promise<void> }) {
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const withdraw = async () => {
    if (!(await ask({ title: tr('Отозвать видео?'), note: tr('Тренер его не увидит, а файл будет удален. Потом можно отправить другое.'), confirmLabel: tr('Отозвать видео'), danger: true }))) return;
    setBusy(true);
    setError(null);
    try {
      await hwRpc('homework_withdraw', { p_id: item.id });
      void cleanupVideos(playerId);
    } catch (e) {
      setError(homeworkError(e));
    }
    await reload();
    setBusy(false);
  };
  return (
    <section className="ks-card">
      <div className="row">
        <b>{dayOf(item.submitted_at)}</b>
        <Pill tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Pill>
      </div>
      {item.stars ? <p aria-label={tr('Оценка: {n} из 3', { n: item.stars })}>{stars(item.stars)}{item.points ? ` · +${item.points} ${plural(item.points)}` : ''}</p> : null}
      {item.comment && <p className="hw-text">{tr('Тренер: {comment}', { comment: item.comment })}</p>}
      {item.has_video ? <SubmissionVideo id={item.id} /> : <p className="muted">{tr('Видео больше недоступно.')}</p>}
      {item.status === 'pending' && mayWithdraw && <button type="button" className="ks-btn sm danger" disabled={busy} onClick={() => void withdraw()}>{tr('Отозвать видео')}</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {dialog}
    </section>
  );
}
