// Видео домашних заданий (Issue #265, миграция 0396). Хранилище homework закрыто, политик у него нет.
//  POST { action: 'begin', player, task, size, mime } -> { id, url }   ссылка на загрузку файла прямо в хранилище
//  POST { action: 'finish', id } -> { status }                         проверка загруженного файла и передача тренеру
//  POST { action: 'view', id } -> { url, expires_in }                  ссылка на просмотр на 10 минут
//  POST { action: 'purge' } с заголовком x-notify-secret -> { deleted } удаление просроченных файлов (расписание)
// Права проверяет база от имени пользователя. Сервисный ключ нужен для подписи ссылок, homework_submit_finish и удаления.
// Деплой с --no-verify-jwt: расписание не присылает JWT, а запрос пользователя без токена функция отклоняет сама.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { BUCKET, HEAD_BYTES, isUuid, LINK_SECONDS, looksLikeVideo, MAX_BYTES, rpcFailure, safePath, same, totalSize } from './video-logic.js';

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

  if (!isUuid(body?.id)) return json({ error: 'bad_request' }, 400);
  if (body.action === 'finish') return await finish(user, admin, body.id as string);
  if (body.action === 'view') {
    const r = await user.rpc('homework_video_path', { p_id: body.id });
    if (r.error) return fail(r.error);
    if (!safePath(r.data)) return json({ error: 'forbidden' }, 403);
    const s = await admin.storage.from(BUCKET).createSignedUrl(r.data as string, LINK_SECONDS);
    if (s.error || !s.data?.signedUrl) { console.error('homework-video sign', s.error?.message); return json({ error: 'storage' }, 502); }
    return json({ url: s.data.signedUrl, expires_in: LINK_SECONDS });
  }
  return json({ error: 'bad_request' }, 400);
}

const fail = (error: unknown) => { const f = rpcFailure(error); return json({ error: f.error }, f.status); };

async function finish(user: Client, admin: Client, id: string): Promise<Response> {
  const r = await user.rpc('homework_upload_path', { p_id: id });
  if (r.error) return fail(r.error);
  if (!safePath(r.data)) return json({ error: 'forbidden' }, 403);
  // Читаем только начало файла: содержимое и размер, весь файл в память функции не берем
  const s = await admin.storage.from(BUCKET).createSignedUrl(r.data as string, 60);
  if (s.error || !s.data?.signedUrl) {
    if (/not.?found/i.test(s.error?.message ?? '')) return json({ error: 'not_uploaded' }, 409);
    console.error('homework-video sign check', s.error?.message);
    return json({ error: 'storage' }, 502);
  }
  const res = await fetch(s.data.signedUrl, { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` } });
  if (!res.ok || !res.body) { await res.body?.cancel(); return json({ error: 'storage' }, 502); }
  const size = totalSize(res.status, res.headers.get('content-range'), res.headers.get('content-length'));
  const head = new Uint8Array(HEAD_BYTES);
  let n = 0;
  const reader = res.body.getReader();
  while (n < HEAD_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(0, HEAD_BYTES - n);
    head.set(part, n);
    n += part.length;
  }
  await reader.cancel();
  if (size === null) return json({ error: 'storage' }, 502);
  const ok = size >= 1 && size <= MAX_BYTES && looksLikeVideo(head.subarray(0, n));
  const f = await admin.rpc('homework_submit_finish', { p_id: id, p_ok: ok, p_size: size });
  if (f.error) return fail(f.error);
  return ok ? json({ status: 'pending' }) : json({ error: 'not_video' }, 400);
}

async function purge(admin: Client): Promise<Response> {
  const l = await admin.rpc('homework_purge_list', { p_limit: 100 });
  if (l.error) { console.error('homework-video purge list', l.error.message); return json({ error: 'internal' }, 500); }
  const rows = ((l.data ?? []) as { id: string; path: string }[]).filter(x => safePath(x.path));
  if (!rows.length) return json({ deleted: 0 });
  // Отметка ставится только после ответа хранилища: сбой оставляет строки для следующего запуска
  const rm = await admin.storage.from(BUCKET).remove(rows.map(x => x.path));
  if (rm.error) { console.error('homework-video remove', rm.error.message); return json({ error: 'storage' }, 502); }
  const d = await admin.rpc('homework_purge_done', { p_ids: rows.map(x => x.id) });
  if (d.error) { console.error('homework-video purge done', d.error.message); return json({ error: 'internal' }, 500); }
  return json({ deleted: d.data });
}
