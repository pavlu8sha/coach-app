import { clubDay } from './clubTime';
import { fmtDate } from './coach';
import { SUPABASE_URL, supabase } from './supabase';
import { genericKnown, userError } from './userError';
import { tr } from '../i18n';
import type { RemoteView } from './remoteCoach';

// Домашние видеозадания (Issue #265, миграция 0398; условия: docs/HOMEWORK_ACCEPTANCE.md).
// Права, уровни, лимиты и баллы решает база; файл идет напрямую в закрытое хранилище по ссылке от функции homework-video.
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

/** День по часам клуба из времени сервера. */
export const dayOf = (ts: string) => fmtDate(clubDay(ts));

export const SKILLS = ['dribbling', 'first_touch', 'passing', 'shooting', 'juggling', 'fitness', 'goalkeeper'] as const;
export type Skill = (typeof SKILLS)[number];
const SKILL_LABEL: Record<Skill, string> = {
  dribbling: tr('Дриблинг'), first_touch: tr('Прием мяча'), passing: tr('Передачи'), shooting: tr('Удары'),
  juggling: tr('Жонглирование'), fitness: tr('Физподготовка'), goalkeeper: tr('Вратарь'),
};
export const skillLabel = (s: string) => SKILL_LABEL[s as Skill] ?? s;

/** Версия текста разрешения на экране семьи. Меняется вместе с текстом, homework_consent_set и docs/HOMEWORK_ACCEPTANCE.md. */
export const CONSENT_VERSION = 'v1';
/** То же для дистанционного ученика (0430): видео видит назначенный клубом тренер, а не тренер группы. */
export const REMOTE_CONSENT_VERSION = 'remote-v1';

export interface HomeworkState { enabled: boolean; keep?: boolean; staff: boolean; admin: boolean; pending: number | null;
  /** 0413: группы пробного запуска для сотрудников (null: весь клуб); дети этой семьи, у которых есть вход. До миграции полей нет. */
  groups?: string[] | null; players?: string[]; audience?: string | null }
export interface FamilyTask {
  id: string; skill: string; level: number; title: string; difficulty: number; points: number; assigned: boolean; due_on: string | null;
  open: boolean; archived: boolean; description?: string | null; criteria?: string | null; video_url?: string | null;
}
export type SubmissionStatus = 'pending' | 'accepted' | 'retry';
export interface Submission {
  id: string; task_id: string; status: SubmissionStatus; submitted_at: string; reviewed_at: string | null;
  stars: number | null; comment: string | null; points: number | null; has_video: boolean;
}
export interface FamilyView {
  enabled: boolean; name: string; active: boolean; consent: boolean; can_consent: boolean; can_submit: boolean; my_consent: boolean | null;
  tasks: FamilyTask[]; history: Submission[];
  remote?: RemoteView | null; // подписка дистанционного ученика (0430); у игрока клуба null
}
export interface Assignment { id: string; group_id: string | null; player_id: string | null; due_on: string | null; name: string | null }
export interface LibraryTask {
  id: string; skill: string; level: number; title: string; description: string | null; criteria: string | null; video_url: string | null;
  difficulty: number; points: number; status: 'draft' | 'published' | 'archived'; can_edit: boolean; accepted: number; assignments: Assignment[];
}
export interface QueueItem {
  id: string; player_id: string; full_name: string; group_name: string | null; title: string; skill: string; level: number;
  criteria: string | null; points: number; submitted_at: string; attempt: number;
  remote?: boolean; due_at?: string | null; // 0430: дистанционный ученик и срок ответа
}

const known = (m: string): string | null => {
  const map: [string, string][] = [
    ['homework is off', tr('Домашние задания сейчас недоступны.')],
    ['consent text changed', tr('Условия обновились. Закройте приложение, откройте снова и прочитайте их.')],
    ['consent required', tr('Сначала родитель должен разрешить отправку видео.')],
    ['bad video', tr('Подходит видео в формате MP4, MOV, WebM или 3GP.')],
    ['video too large', tr('Видео больше 50 МБ. Снимите ролик короче или в качестве 720p.')],
    ['not_video', tr('Файл не похож на видео. Выберите другой ролик.')],
    ['not_uploaded', tr('Видео загрузилось не полностью. Отправьте его еще раз.')],
    ['already accepted', tr('Это задание уже принято.')],
    ['already pending', tr('Видео по этому заданию уже на проверке.')],
    ['task is locked', tr('Это задание пока закрыто.')],
    ['too many videos', tr('На проверке может быть не больше 3 видео одновременно. Дождитесь ответа тренера или попробуйте позже, если достигнут суточный лимит попыток.')],
    ['http 503', tr('Видео временно недоступны. Попробуйте позже. Если проблема повторится, сообщите администратору.')],
    ['storage full', tr('Сейчас недостаточно места для видео. Попробуйте позже или сообщите администратору.')],
    ['http 507', tr('Сейчас недостаточно места для видео. Попробуйте позже или сообщите администратору.')],
    ['subscription ended', tr('Подписка закончилась. Чтобы отправлять видео, оплатите следующий месяц.')],
    ['video limit reached', tr('Лимит видео за этот месяц исчерпан.')],
    ['stopped', tr('Отправка остановлена: разрешение на видео отозвано или раздел недоступен.')],
    ['account changed', tr('Вы вошли под другим аккаунтом. Выберите видео и отправьте его еще раз.')],
    ['not uploading', tr('Загрузка устарела. Отправьте видео еще раз.')],
    ['already reviewed', tr('Это видео уже проверено.')],
    ['not pending', tr('Видео больше не ждет проверки.')],
    ['not reviewed', tr('Решение уже отменено.')],
    ['cannot cancel review', tr('Отменить решение уже нельзя: есть новая отправка, видео удалено или прошло 60 дней с отправки.')],
    ['three videos already', tr('Отменить решение нельзя: у ребенка уже 3 видео на проверке или в загрузке. Сначала проверьте одно из них.')],
    ['stars required', tr('Поставьте оценку от 1 до 3 звезд.')],
    ['comment required', tr('Напишите, что исправить.')],
    ['comment too long', tr('Комментарий длиннее 500 символов.')],
    ['title required', tr('Укажите название задания.')],
    ['bad task', tr('Проверьте поля задания: ссылка должна вести на YouTube.')],
    ['task not published', tr('Сначала опубликуйте задание.')],
    ['due in the past', tr('Срок уже прошел. Выберите другую дату.')],
    ['choose groups', tr('Выберите хотя бы одну группу.')],
    ['audience changed', tr('Другой администратор только что изменил показ раздела. Ничего не сохранено: проверьте выбор и подтвердите еще раз.')],
    ['nobody to assign', tr('Выберите группу или игрока.')],
    ['forbidden', tr('Нет доступа.')],
    ['unauthorized', tr('Вход устарел. Закройте приложение и откройте его снова.')],
    ['network', tr('Нет связи. Проверьте интернет и попробуйте еще раз.')],
  ];
  return map.find(([k]) => m.includes(k))?.[1] ?? genericKnown(m);
};
export const homeworkError = (e: unknown): string => userError(e, known);

/** Показ раздела изменил другой администратор: нужно новое подтверждение. */
export const audienceChanged = (e: unknown): boolean => {
  const err = e as { message: string };
  return /audience changed/.test(err.message);
};

/** Видео уже проверено, отозвано или доступ снят: экран проверки устарел. */
export const reviewIsStale = (e: unknown): boolean => {
  const err = e as { message: string };
  return /already reviewed|not pending|forbidden/.test(err.message);
};

/** Вызов функции базы: данные или исключение (сбой сети и отказ базы обрабатываются одинаково, через homeworkError). */
export async function hwRpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc(name, args);
  if (r.error) throw r.error;
  return r.data as T;
}

/** Состояние раздела для входов в меню. Миграция не применена или связи нет: null, входа нет (условие Э1). */
export async function loadHomeworkState(): Promise<HomeworkState | null> {
  try {
    const s = await hwRpc<HomeworkState | null>('homework_state');
    return s && typeof s === 'object' && !Array.isArray(s) ? s : null;
  } catch {
    return null;
  }
}

/** Номер ролика YouTube из ссылки (watch, youtu.be, shorts, embed, live); чужой адрес: null. */
export function youtubeId(url: string | null | undefined): string | null {
  try {
    const u = new URL(url ?? '');
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.replace(/^(www|m)\./, '');
    const id = host === 'youtu.be' ? u.pathname.slice(1)
      : host !== 'youtube.com' ? null
      : u.pathname === '/watch' ? u.searchParams.get('v')
      : /^\/(?:shorts|embed|live)\/([^/]+)/.exec(u.pathname)?.[1];
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const EXT: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp' };
/** Тип видео: телефоны иногда не передают type, тогда по расширению. */
export function videoMime(f: { name: string; type: string }): string | null {
  const type = f.type.split(';')[0].toLowerCase();
  if (Object.values(EXT).includes(type)) return type;
  if (type && type !== 'application/octet-stream' && type !== 'video/x-m4v') return null;
  return EXT[/\.(\w+)$/.exec(f.name.toLowerCase())?.[1] ?? ''] ?? null;
}
/** Проверка до отправки; содержимое все равно проверяет сервер. */
export function checkVideoFile(f: { name: string; type: string; size: number }): string | null {
  if (!videoMime(f)) return known('bad video');
  if (f.size <= 0) return tr('Файл пустой.');
  return f.size > MAX_VIDEO_BYTES ? known('video too large') : null;
}

const currentUser = async (): Promise<string | null> => (await supabase.auth.getSession()).data.session?.user?.id ?? null;

/** user: кто начал действие. Если на телефоне вошел другой человек, запрос от его имени не уходит. */
async function callVideo<T>(body: Record<string, unknown>, user?: string | null): Promise<T> {
  const { data } = await supabase.auth.getSession();
  if (user !== undefined && (data.session?.user?.id ?? null) !== user) throw new Error('account changed');
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/homework-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}`, ...(key ? { apikey: key } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('network');
  }
  const out = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(out.error ?? `http ${res.status}`);
  return out;
}

/** Ссылка на просмотр, живет 10 минут. */
export const videoLink = async (id: string) => (await callVideo<{ url: string }>({ action: 'view', id })).url;

/** Семья отозвала видео или согласие: просим удалить файлы сразу. Сбой не страшен, то же делает уборка по расписанию. */
export const cleanupVideos = async (player: string): Promise<void> => { await callVideo({ action: 'cleanup', player }).catch(() => undefined); };

// XMLHttpRequest, а не fetch: только он сообщает процент отправки
function putFile(url: string, file: File, mime: string, onProgress: (percent: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('aborted'));
    const form = new FormData();
    form.append('cacheControl', '0'); // удаленное видео не должно остаться в кэше
    form.append('', file.type === mime ? file : new File([file], file.name, { type: mime }));
    const x = new XMLHttpRequest();
    const abort = () => x.abort();
    signal.addEventListener('abort', abort);
    const end = (fn: () => void) => { signal.removeEventListener('abort', abort); fn(); };
    x.open('PUT', url);
    x.upload.onprogress = e => { if (e.lengthComputable && e.total) onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100))); };
    x.onload = () => end(() => {
      if (x.status >= 200 && x.status < 300) resolve();
      else reject(new Error(x.status === 503 || x.status === 507 ? `http ${x.status}` : 'not_uploaded'));
    });
    x.onerror = () => end(() => reject(new Error('network')));
    x.onabort = () => end(() => reject(new Error('aborted')));
    x.send(form);
  });
}

/** Уже загруженный, но еще не подтвержденный файл: повтор после сбоя связи не отправляет видео второй раз. */
export interface UploadProgress { uploadedId?: string; user?: string | null }

/** Отправка видео: место в базе, файл в хранилище, проверка сервером. */
export async function sendVideo(o: { player: string; task: string; file: File; state: UploadProgress; onProgress: (percent: number) => void; signal: AbortSignal }): Promise<void> {
  const mime = videoMime(o.file);
  if (!mime) throw new Error('bad video');
  const stopped = () => { if (o.signal.aborted) throw new Error('aborted'); };
  const user = await currentUser();
  if (o.state.user !== user) { o.state.uploadedId = undefined; o.state.user = user; } // файл прежнего аккаунта не продолжаем
  stopped();
  if (!o.state.uploadedId) {
    const b = await callVideo<{ id: string; url: string }>({ action: 'begin', player: o.player, task: o.task, size: o.file.size, mime }, user);
    stopped();
    await putFile(b.url, o.file, mime, o.onProgress, o.signal);
    o.state.uploadedId = b.id;
  }
  stopped();
  o.onProgress(100);
  try {
    await callVideo({ action: 'finish', id: o.state.uploadedId }, user);
  } catch (e) {
    // повторить можно только проверку; при отказе сервера файл отправляется заново
    const err = e as Error;
    if (!/network|storage|internal|^http 5/.test(err.message)) o.state.uploadedId = undefined;
    throw e;
  }
}
