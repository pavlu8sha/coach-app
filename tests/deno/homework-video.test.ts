import assert from "node:assert/strict";
import { envFor, startFunction } from "./harness.ts";

const PLAYER = "00000000-0000-0000-0000-0000000000ca";
const TASK = "22222222-2222-2222-2222-222222222222";
const ID = "11111111-1111-1111-1111-111111111111";
const PATH = `${PLAYER}/${ID}.mp4`;
const USER = "Bearer user-jwt";
const SERVICE = "Bearer test-service-role-key";
const MP4 = new Uint8Array(2000);
// ftyp 24 + moov 976 + mdat 1000
MP4.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")]);
MP4.set([0, 0, 3, 208, ...new TextEncoder().encode("moov")], 24);
MP4.set([0, 0, 3, 232, ...new TextEncoder().encode("mdat")], 1000);

type Seen = { call: string; auth: string; body: unknown; upsert?: string | null };
Deno.test("homework-video: загрузка, проверка, просмотр и удаление", async (t) => {
  const rpc: Record<string, { data?: unknown; error?: { code: string; message: string } }> = {};
  const st = { file: MP4 as Uint8Array | null, removeStatus: 200, putStatus: 200, onSign: null as null | (() => void) };
  let seen = [] as Seen[];
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  const fake = Deno.serve({ port: 0, hostname: "127.0.0.1" }, async (req) => {
    const path = new URL(req.url).pathname;
    const raw = new Uint8Array(await req.arrayBuffer());
    const isJson = (req.headers.get("content-type") ?? "").includes("json");
    seen.push({ call: `${req.method} ${path}`, auth: req.headers.get("authorization") ?? "", body: !raw.length ? null : isJson ? JSON.parse(new TextDecoder().decode(raw)) : raw.length, upsert: req.headers.get("x-upsert") });
    if (path.startsWith("/rest/v1/rpc/")) {
      const r = rpc[path.split("/").pop()!];
      return !r ? json({ code: "XX000", message: "unexpected" }, 500) : r.error ? json(r.error, 400) : json(r.data ?? null);
    }
    const s = "/storage/v1/object/";
    if (req.method === "POST" && path === `${s}upload/sign/homework/${PATH}`) return json({ url: `/object/upload/sign/homework/${PATH}?token=up` });
    if (req.method === "POST" && path === `${s}sign/homework/${PATH}`) {
      st.onSign?.();
      return st.file ? json({ signedURL: `/object/sign/homework/${PATH}?token=down` }) : json({ statusCode: "404", error: "not_found", message: "Object not found" }, 400);
    }
    if (req.method === "GET" && path === `${s}sign/homework/${PATH}`) {
      const [, a, b] = /bytes=(\d+)-(\d+)/.exec(req.headers.get("range")!)!;
      const part = st.file!.slice(Number(a), Number(b) + 1);
      return new Response(part, { status: 206, headers: { "Content-Range": `bytes ${a}-${Number(a) + part.length - 1}/${st.file!.length}` } });
    }
    if (req.method === "POST" && path === `${s}homework/${PATH}`) return st.putStatus === 200 ? json({ Key: PATH, Id: ID }) : json({ message: "down" }, st.putStatus);
    if (req.method === "DELETE" && path === `${s}homework`) return st.removeStatus === 200 ? json([]) : json({ message: "down" }, st.removeStatus);
    return json({ message: "unexpected" }, 404);
  });
  const url = `http://127.0.0.1:${(fake.addr as Deno.NetAddr).port}`;
  const fn = await startFunction("homework-video", { ...envFor(url, url), SUPABASE_ANON_KEY: "test-anon-key", NOTIFY_SECRET: "purge-secret" });
  const call = async (body: unknown, headers: Record<string, string> = { Authorization: USER }) => {
    seen = [] as Seen[];
    const res = await fetch(fn.url, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json(), headers: res.headers };
  };
  const calls = () => seen.map((x) => x.call);
  const begin = { action: "begin", player: PLAYER, task: TASK, size: 2000, mime: "video/mp4" };

  try {
    await t.step("без входа и с сервисным ключом: отказ без обращений к базе", async () => {
      assert.equal((await call(begin, {})).status, 401);
      assert.equal((await call(begin, { Authorization: SERVICE })).status, 401);
      assert.equal(seen.length, 0);
      assert.equal((await call({ action: "begin", player: "x", task: TASK, size: 1, mime: "video/mp4" })).status, 400);
      assert.equal((await call({ action: "view", id: "../x" })).status, 400);
      assert.equal((await call({ action: "drop", id: ID })).status, 400);
      assert.equal(seen.length, 0);
    });

    await t.step("begin: права от имени пользователя, ссылку подписывает сервер", async () => {
      rpc.homework_submit_begin = { data: { id: ID, path: PATH } };
      const r = await call(begin);
      assert.equal(r.status, 200);
      assert.equal(r.data.id, ID);
      assert.ok(r.data.url.includes(`/object/upload/sign/homework/${PATH}?token=up`));
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal(seen[0].auth, USER);
      assert.equal(seen[1].auth, SERVICE);
      assert.notEqual(seen[1].upsert, "true"); // ссылка не дает перезаписать файл или заглушку
      rpc.homework_submit_begin = { error: { code: "22023", message: "consent required" } };
      const no = await call(begin);
      assert.deepEqual([no.status, no.data, calls().length], [400, { error: "consent required" }, 1]);
      rpc.homework_submit_begin = { data: { id: ID, path: "../secret/x.mp4" } };
      assert.equal((await call(begin)).status, 500);
      assert.equal(seen.length, 1);
    });

    await t.step("finish: размер и содержимое берутся из файла, а не из слов клиента", async () => {
      rpc.homework_upload_path = { data: PATH };
      rpc.homework_submit_finish = { data: "pending" };
      const r = await call({ action: "finish", id: ID });
      assert.deepEqual([r.status, r.data], [200, { status: "pending" }]);
      assert.deepEqual(seen.at(-1)!.body, { p_id: ID, p_ok: true, p_size: 2000 });
      assert.equal(seen.at(-1)!.auth, SERVICE);
      assert.equal(seen[0].auth, USER);
    });

    await t.step("finish: оборванный файл не принят; отзыв за время загрузки останавливает отправку", async () => {
      st.file = MP4.slice(0, 1500);
      rpc.homework_submit_finish = { data: "failed" };
      const cut = await call({ action: "finish", id: ID });
      assert.deepEqual([cut.status, cut.data], [400, { error: "not_video" }]);
      assert.deepEqual(seen.at(-1)!.body, { p_id: ID, p_ok: false, p_size: 1500 });
      st.file = MP4;
      const size = await call({ action: "finish", id: ID }); // файл цел, но база не приняла размер
      assert.deepEqual([size.status, size.data], [409, { error: "not_uploaded" }]);
      rpc.homework_submit_finish = { data: "withdrawn" };
      const off = await call({ action: "finish", id: ID });
      assert.deepEqual([off.status, off.data], [409, { error: "stopped" }]);
      rpc.homework_submit_finish = { data: "failed" };
    });

    await t.step("finish: не видео отклоняется, отсутствующий файл можно догрузить", async () => {
      st.file = new TextEncoder().encode("<html><script>alert(1)</script></html>");
      const r = await call({ action: "finish", id: ID });
      assert.deepEqual([r.status, r.data], [400, { error: "not_video" }]);
      assert.equal((seen.at(-1)!.body as { p_ok: boolean }).p_ok, false);
      st.file = null;
      const none = await call({ action: "finish", id: ID });
      assert.deepEqual([none.status, none.data], [409, { error: "not_uploaded" }]);
      assert.ok(!calls().some((c) => c.endsWith("homework_submit_finish")));
      rpc.homework_upload_path = { error: { code: "42501", message: "forbidden" } };
      assert.equal((await call({ action: "finish", id: ID })).status, 403);
      assert.equal(seen.length, 1);
      st.file = MP4;
    });

    await t.step("view: ссылка на 10 минут; отказ базы не доходит до хранилища", async () => {
      rpc.homework_video_path = { data: PATH };
      const r = await call({ action: "view", id: ID });
      assert.deepEqual([r.status, r.data.expires_in], [200, 600]);
      assert.deepEqual(seen[1].body, { expiresIn: 600 });
      rpc.homework_video_path = { error: { code: "42501", message: "forbidden" } };
      assert.equal((await call({ action: "view", id: ID })).status, 403);
      assert.equal(seen.length, 1);
    });

    await t.step("view: согласие отозвали, пока подписывалась ссылка: ссылка не отдается", async () => {
      rpc.homework_video_path = { data: PATH };
      st.onSign = () => { rpc.homework_video_path = { error: { code: "42501", message: "forbidden" } }; };
      const r = await call({ action: "view", id: ID });
      st.onSign = null;
      assert.deepEqual([r.status, r.data], [403, { error: "forbidden" }]);
      assert.equal(seen.length, 3);
    });

    await t.step("cleanup: семья удаляет отозванное сразу; чужому отказ до хранилища", async () => {
      rpc.homework_purge_list = { data: [{ id: ID, path: PATH }] };
      rpc.homework_purge_done = { data: 1 };
      rpc.homework_player = { data: {} };
      const r = await call({ action: "cleanup", player: PLAYER });
      assert.deepEqual([r.status, r.data], [200, { ok: true }]);
      assert.equal(seen[0].auth, USER);
      assert.ok(calls().some((c) => c.startsWith("DELETE ")));
      rpc.homework_player = { error: { code: "42501", message: "forbidden" } };
      assert.equal((await call({ action: "cleanup", player: PLAYER })).status, 403);
      assert.equal(seen.length, 1);
      assert.equal((await call({ action: "cleanup", player: PLAYER }, {})).status, 401);
    });

    await t.step("purge: только по секрету; сбой хранилища не отмечает файлы удаленными", async () => {
      rpc.homework_purge_list = { data: [{ id: ID, path: PATH }] };
      rpc.homework_purge_done = { data: 1 };
      assert.equal((await call({ action: "purge" })).status, 403);
      assert.equal((await call({ action: "purge" }, { "x-notify-secret": "wrong-secret" })).status, 403);
      assert.equal(seen.length, 0);
      const r = await call({ action: "purge" }, { "x-notify-secret": "purge-secret" });
      assert.deepEqual([r.status, r.data], [200, { deleted: 1 }]);
      assert.deepEqual(seen[1].body, { prefixes: [PATH] });
      assert.ok(!calls().some((c) => c.startsWith("POST /storage/")), "ссылка истекла: заглушка не нужна");
      // ссылка на загрузку еще действует: файл удален, на его месте 1 байт, и только потом отметка в базе
      rpc.homework_purge_list = { data: [{ id: ID, path: PATH, link_open: true }] };
      assert.deepEqual((await call({ action: "purge" }, { "x-notify-secret": "purge-secret" })).data, { deleted: 1 });
      assert.deepEqual(calls().slice(1), ["DELETE /storage/v1/object/homework", `POST /storage/v1/object/homework/${PATH}`, "POST /rest/v1/rpc/homework_purge_done"]);
      assert.deepEqual([seen[2].body, seen[2].upsert, seen[2].auth], [1, "true", SERVICE]);
      // заглушка не записалась: файл все равно удален и отмечен, место под ссылку держит база
      st.putStatus = 500;
      assert.deepEqual((await call({ action: "purge" }, { "x-notify-secret": "purge-secret" })).data, { deleted: 1 });
      st.removeStatus = 500;
      assert.equal((await call({ action: "purge" }, { "x-notify-secret": "purge-secret" })).status, 502);
      assert.ok(!calls().some((c) => c.endsWith("homework_purge_done")));
      rpc.homework_purge_list = { data: [] };
      assert.deepEqual((await call({ action: "purge" }, { "x-notify-secret": "purge-secret" })).data, { deleted: 0 });
    });
  } finally {
    await fn.close();
    await fake.shutdown();
  }
});
