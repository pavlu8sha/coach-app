// Выгрузка данных клуба (Issue #1236, миграция 0447, условия В1–В11 в docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md).
//  POST { action: 'create', lang } -> { url, expires_in }
//       Права (только владелец клуба) и частоту проверяет база от имени пользователя, данные читаются тоже от его имени.
//       Сервисный ключ используется только для записи в хранилище, подписи ссылки и отметок о файле.
//  POST { action: 'cleanup' } -> { removed }: убирает файлы старше 10 минут, данных не возвращает, поэтому вход не нужен.
//       Вызывается по расписанию (db/ops/club_export_cron.sql) и перед каждой выгрузкой.
// Деплой с --no-verify-jwt: вход проверяется здесь и в базе.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { strToU8, zipSync } from 'npm:fflate@0.8.4';
import { BUCKET, failure, LINK_SECONDS, MAX_BYTES, MIME, readAll, safePath } from './export-logic.js';
import { langOf, SECTIONS, workbookParts } from './workbook.js';

const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Max-Age': '86400',
};
const json = (body: unknown, status = 200) =>
  status === 204
    ? new Response(null, { status, headers: cors })
    : new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return json(null, 204);
  try {
    return await handle(req);
  } catch (e) {
    console.error('club-export', e instanceof Error ? e.message : String(e));
    return json({ error: 'internal' }, 500);
  }
});

// deno-lint-ignore no-explicit-any
type Client = any;

async function cleanup(admin: Client): Promise<number> {
  const old = await admin.rpc('club_export_stale');
  if (old.error) { console.error('club-export stale', old.error.message); return 0; }
  const rows = ((old.data ?? []) as { id: string; path: string }[]).filter((r) => safePath(r.path));
  if (rows.length === 0) return 0;
  const rm = await admin.storage.from(BUCKET).remove(rows.map((r) => r.path));
  if (rm.error) { console.error('club-export remove', rm.error.message); return 0; }
  const done = await admin.rpc('club_export_removed', { p_ids: rows.map((r) => r.id) });
  if (done.error) console.error('club-export removed', done.error.message);
  return rows.length;
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const base = Deno.env.get('SUPABASE_URL') ?? '';
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  if (!anon || !base || !service) { console.error('club-export: не заданы переменные Supabase'); return json({ error: 'config' }, 500); }
  if (Number(req.headers.get('content-length') ?? '0') > 1024) return json({ error: 'too_large' }, 413);
  let body: { action?: unknown; lang?: unknown };
  try { body = JSON.parse(await req.text()) ?? {}; } catch { return json({ error: 'bad_request' }, 400); }
  const admin: Client = createClient(base, service, { auth: { persistSession: false } });

  if (body.action === 'cleanup') return json({ removed: await cleanup(admin) });
  if (body.action !== 'create') return json({ error: 'bad_request' }, 400);

  const auth = req.headers.get('authorization') ?? '';
  // Сервисный ключ вместо пользовательского не принимаем: права должен проверять пользовательский запрос
  if (!/^Bearer\s+\S+/i.test(auth) || auth.replace(/^Bearer\s+/i, '') === service) return json({ error: 'unauthorized' }, 401);
  const user: Client = createClient(base, anon, { auth: { persistSession: false }, global: { headers: { Authorization: auth } } });

  const begun = await user.rpc('club_export_begin');
  if (begun.error) { const f = failure(begun.error); return json({ error: f.error }, f.status); }
  const id = String(begun.data?.id ?? ''), path = String(begun.data?.path ?? '');
  if (!safePath(path)) return json({ error: 'internal' }, 500);
  await cleanup(admin);

  // Любой сбой после начала: выгрузка отмечается сорвавшейся (в лимит не идет), файл не выдается (В10)
  const fail = async (error: string, status: number, uploaded = false) => {
    if (uploaded) {
      const rm = await admin.storage.from(BUCKET).remove([path]);
      if (rm.error) console.error('club-export remove', rm.error.message);
    }
    const fin = await admin.rpc('club_export_finish', { p_export: id, p_ok: false });
    if (fin.error) console.error('club-export finish', fin.error.message);
    return json({ error }, status);
  };

  try {
    const data: Record<string, unknown[]> = {};
    for (const section of SECTIONS) {
      const rows = await readAll(async (offset: number) => {
        const r = await user.rpc('club_export_section', { p_export: id, p_section: section, p_offset: offset });
        if (r.error) { console.error('club-export', section, r.error.message); return null; }
        return r.data;
      });
      if (rows === null) return await fail('incomplete', 502);
      data[section] = rows;
    }
    const parts = workbookParts(data, { lang: langOf(body.lang), currency: String(begun.data?.currency ?? 'GEL') });
    const file = zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v as string)])), { level: 4 });
    if (file.length > MAX_BYTES) return await fail('too_large', 413);

    const up = await admin.storage.from(BUCKET).upload(path, file, { contentType: MIME, upsert: false });
    if (up.error) { console.error('club-export upload', up.error.message); return await fail('storage', 502, true); }
    const name = `club-${new Date().toISOString().slice(0, 10)}.xlsx`;
    const signed = await admin.storage.from(BUCKET).createSignedUrl(path, LINK_SECONDS, { download: name });
    if (signed.error || !signed.data?.signedUrl) { console.error('club-export sign', signed.error?.message); return await fail('storage', 502, true); }
    const fin = await admin.rpc('club_export_finish', { p_export: id, p_ok: true });
    if (fin.error) { console.error('club-export finish', fin.error.message); return await fail('storage', 502, true); }
    return json({ url: signed.data.signedUrl, expires_in: LINK_SECONDS });
  } catch (e) {
    console.error('club-export', e instanceof Error ? e.message : String(e));
    return await fail('internal', 500, true);
  }
}
