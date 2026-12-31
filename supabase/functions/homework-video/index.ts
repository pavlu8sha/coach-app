// Видео домашних заданий (Issue #265, миграция 0398). Хранилище homework закрыто, политик у него нет.
//  POST { action: 'begin', player, task, size, mime } -> { id, url }   ссылка на загрузку файла прямо в хранилище
//  POST { action: 'finish', id } -> { status }                         проверка загруженного файла и передача тренеру
//  POST { action: 'view', id } -> { url, expires_in }                  ссылка на просмотр на 10 минут
//  POST { action: 'cleanup', player } -> { ok }                    семья отозвала видео или согласие: удалить файлы сразу, не дожидаясь расписания
//  POST { action: 'purge' } с заголовком x-notify-secret -> { deleted } удаление просроченных файлов (расписание)
// Права проверяет база от имени пользователя. Сервисный ключ нужен для подписи ссылок, homework_submit_finish и удаления.
// Деплой с --no-verify-jwt: расписание не присылает JWT, а запрос пользователя без токена функция отклоняет сама.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { BUCKET, completeVideo, EXT_MIME, HEAD_BYTES, isUuid, LINK_SECONDS, MAX_BYTES, rpcFailure, safePath, same, totalSize } from './video-logic.js';

const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Max-Age': '86400',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    return await handle(req);
  } catch (e) {
    console.error('homework-video', e instanceof Error ? e.message : String(e));
    return json({ error: 'internal' }, 500);
  }
});

type Client = ReturnType<typeof createClient<any>>;

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const base = Deno.env.get('SUPABASE_URL') ?? '';
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  if (!base || !service || !anon) { console.error('homework-video: не заданы переменные Supabase'); return json({ error: 'config' }, 500); }

  if (Number(req.headers.get('content-length') ?? '0') > 4096) return json({ error: 'too_large' }, 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(await req.text()); } catch { return json({ error: 'bad_request' }, 400); }
  const admin: Client = createClient<any>(base, service, { auth: { persistSession: false } });

  if (body?.action === 'purge') {
    const secret = Deno.env.get('NOTIFY_SECRET') ?? '';
    if (!secret || !same(req.headers.get('x-notify-secret') ?? '', secret)) return json({ error: 'forbidden' }, 403);
    return await purge(admin);
  }

  const auth = req.headers.get('authorization') ?? '';
  // Сервисный ключ вместо пользовательского не принимаем: права должен проверять пользовательский запрос
  if (!/^Bearer\s+\S+/i.test(auth) || auth.replace(/^Bearer\s+/i, '') === service) return json({ error: 'unauthorized' }, 401);
  const user: Client = createClient<any>(base, anon, { auth: { persistSession: false }, global: { headers: { Authorization: auth } } });

  if (body?.action === 'begin') {
    if (!isUuid(body.player) || !isUuid(body.task) || !Number.isInteger(body.size) || typeof body.mime !== 'string') return json({ error: 'bad_request' }, 400);
    const r = await user.rpc('homework_submit_begin', { p_player: body.player, p_task: body.task, p_size: body.size, p_mime: body.mime });
    if (r.error) return fail(r.error);
    const { id, path } = (r.data ?? {}) as { id?: string; path?: string };
    if (!isUuid(id) || !safePath(path)) return json({ error: 'internal' }, 500);
    const up = await admin.storage.from(BUCKET).createSignedUploadUrl(path!);
    if (up.error || !up.data?.signedUrl) { console.error('homework-video sign upload', up.error?.message); return json({ error: 'storage' }, 502); }
    return json({ id, url: up.data.signedUrl });
  }

  if (body?.action === 'cleanup') {
    if (!isUuid(body.player)) return json({ error: 'bad_request' }, 400);
    // Удаляется только то, что база уже поставила в очередь на удаление; игрок нужен, чтобы запускала уборку его семья
    const r = await user.rpc('homework_player', { p: body.player });
    if (r.error) return fail(r.error);
    const p = await purge(admin);
    return p.ok ? json({ ok: true }) : p;
  }

  if (!isUuid(body?.id)) return json({ error: 'bad_request' }, 400);
  if (body.action === 'finish') return await finish(user, admin, body.id as string);
  if (body.action === 'view') {
    const r = await user.rpc('homework_video_path', { p_id: body.id });
    if (r.error) return fail(r.error);
    if (!safePath(r.data)) return json({ error: 'forbidden' }, 403);
    const s = await admin.storage.from(BUCKET).createSignedUrl(r.data as string, LINK_SECONDS);
    if (s.error || !s.data?.signedUrl) { console.error('homework-video sign', s.error?.message); return json({ error: 'storage' }, 502); }
    // Пока ссылка подписывалась, согласие могли отозвать: отдаем ее только после повторной проверки
    const again = await user.rpc('homework_video_path', { p_id: body.id });
    if (again.error) return fail(again.error);
    return json({ url: s.data.signedUrl, expires_in: LINK_SECONDS });
  }
  return json({ error: 'bad_request' }, 400);
}

const fail = (error: unknown) => { const f = rpcFailure(error); return json({ error: f.error }, f.status); };

async function finish(user: Client, admin: Client, id: string): Promise<Response> {
  const r = await user.rpc('homework_upload_path', { p_id: id });
  if (r.error) return fail(r.error);
  if (!safePath(r.data)) return json({ error: 'forbidden' }, 403);
  // Читаем начало файла и заголовки его частей: весь файл в память функции не берем
  const path = r.data as string;
  const s = await admin.storage.from(BUCKET).createSignedUrl(path, 60);
  if (s.error || !s.data?.signedUrl) {
    if (/not.?found/i.test(s.error?.message ?? '')) return json({ error: 'not_uploaded' }, 409);
    console.error('homework-video sign check', s.error?.message);
    return json({ error: 'storage' }, 502);
  }
  const url = s.data.signedUrl;
  let ok = false, size: number;
  try {
    const head = await readPart(url, 0, HEAD_BYTES);
    size = head.size;
    ok = size >= 1 && size <= MAX_BYTES && await completeVideo(head.bytes, size, path.split('.').pop(), async (from: number) => (await readPart(url, from, 16)).bytes);
  } catch (e) {
    console.error('homework-video read', e instanceof Error ? e.message : String(e));
    return json({ error: 'storage' }, 502);
  }
  // База под блокировкой заново проверяет согласие, доступ отправителя и заявленный размер
  const f = await admin.rpc('homework_submit_finish', { p_id: id, p_ok: ok, p_size: size });
  if (f.error) return fail(f.error);
  if (f.data === 'pending') return json({ status: 'pending' });
  if (f.data === 'withdrawn') return json({ error: 'stopped' }, 409);
  return ok ? json({ error: 'not_uploaded' }, 409) : json({ error: 'not_video' }, 400);
}

async function readPart(url: string, from: number, length: number): Promise<{ bytes: Uint8Array; size: number }> {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${from + length - 1}` } });
  const size = totalSize(res.status, res.headers.get('content-range'), res.headers.get('content-length'));
  // Ответ 200 отдает файл с начала: для чтения из середины он не годится
  if (!res.ok || !res.body || size === null || (from > 0 && res.status !== 206)) { await res.body?.cancel(); throw new Error(`range ${res.status}`); }
  const bytes = new Uint8Array(length);
  let n = 0;
  const reader = res.body.getReader();
  while (n < length) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(0, length - n);
    bytes.set(part, n);
    n += part.length;
  }
  await reader.cancel();
  return { bytes: bytes.subarray(0, n), size };
}

async function purge(admin: Client): Promise<Response> {
  const l = await admin.rpc('homework_purge_list', { p_limit: 100 });
  if (l.error) { console.error('homework-video purge list', l.error.message); return json({ error: 'internal' }, 500); }
  const rows = ((l.data ?? []) as { id: string; path: string; link_open?: boolean }[]).filter(x => safePath(x.path));
  if (!rows.length) return json({ deleted: 0 });
  // Отметка ставится только после ответа хранилища: сбой оставляет строки для следующего запуска
  const rm = await admin.storage.from(BUCKET).remove(rows.map(x => x.path));
  if (rm.error) { console.error('homework-video remove', rm.error.message); return json({ error: 'storage' }, 502); }
  // Пока ссылка на загрузку жива, на место файла кладем 1 байт: по занятому пути хранилище вторую запись не примет (ссылка подписана без upsert).
  // Не получилось: файл все равно удален, а база считает место под эту ссылку занятым, пока она не истечет. Саму заглушку удалит уборка через 3 часа.
  const open = rows.filter(x => x.link_open);
  for (let i = 0; i < open.length; i += 10) {
    await Promise.all(open.slice(i, i + 10).map(async x => {
      const r = await admin.storage.from(BUCKET).upload(x.path, new Uint8Array(1), { upsert: true, cacheControl: '0', contentType: EXT_MIME[x.path.split('.').pop()!] });
      if (r.error) console.error('homework-video tombstone', r.error.message);
    }));
  }
  const d = await admin.rpc('homework_purge_done', { p_ids: rows.map(x => x.id) });
  if (d.error) { console.error('homework-video purge done', d.error.message); return json({ error: 'internal' }, 500); }
  return json({ deleted: d.data });
}
