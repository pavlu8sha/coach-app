import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "npm:fflate@0.8.4";
import { createSupabaseFake, createTelegramFake, envFor, startFunction } from "./harness.ts";

// Выгрузка клуба (0447). Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, В1, В7, В8, В10.
const CLUB = "04470000-0000-0000-0000-000000000001";
const ID = "04470000-0000-0000-0000-0000000000aa";
const OLD = "04470000-0000-0000-0000-0000000000bb";
const PATH = `${CLUB}/${ID}.xlsx`;
const USER = "Bearer user-jwt";
const SERVICE = "Bearer test-service-role-key";

Deno.test("club-export: права, срок ссылки, неполное чтение, уборка", async (t) => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("club-export", { ...envFor(supa.url, telegram.url), SUPABASE_ANON_KEY: "test-anon-key" });
  const call = async (body: unknown, auth: string | null = USER) => {
    const res = await fetch(fn.url, { method: "POST", headers: auth ? { Authorization: auth } : {}, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: res.status, cache: res.headers.get("cache-control"), data: JSON.parse(await res.text()) };
  };
  const setup = () => {
    supa.reset();
    supa.state.exportRpc = {
      club_export_begin: () => ({ id: ID, path: PATH, club: "Клуб", currency: "GEL" }),
      club_export_section: (b) => b?.p_section === "attendance"
        ? { total: 2, rows: b?.p_offset ? [["2026-10-02", "18:00", "session", "U10", "Бб", "absent"]] : [["2026-10-01", "18:00", "session", "U10", "Аа", "present"]] }
        : { total: 0, rows: [] },
      club_export_stale: () => [],
    };
  };
  const seen = (re: RegExp) => supa.state.requests.filter((q) => re.test(`${q.method} ${q.path}`));
  const finished = () => seen(/club_export_finish/).map((q) => q.body?.p_ok);

  try {
    await t.step("без входа, с сервисным ключом и с чужим действием: отказ без обращений к базе", async () => {
      setup();
      assert.equal((await call({ action: "create" }, null)).status, 401);
      assert.equal((await call({ action: "create" }, SERVICE)).status, 401);
      assert.equal((await call({ action: "list" })).status, 400);
      assert.equal((await call("не json")).status, 400);
      assert.equal(supa.state.requests.length, 0);
    });

    await t.step("файл: данные читаются от имени владельца, ссылка на 60 секунд", async () => {
      setup();
      const r = await call({ action: "create", lang: "ru" });
      assert.equal(r.status, 200);
      assert.equal(r.data.expires_in, 60);
      assert.equal(r.cache, "no-store");
      assert.ok(String(r.data.url).includes(`/object/sign/club-exports/${PATH}?token=signed-test-token`));
      assert.match(String(r.data.url), /download=club-\d{4}-\d{2}-\d{2}\.xlsx/);
      for (const q of seen(/club_export_(begin|section)/)) assert.equal(q.auth, USER);
      for (const q of seen(/storage|finish|stale/)) assert.equal(q.auth, SERVICE);
      assert.deepEqual(seen(/object\/sign/)[0].body, { expiresIn: 60 });
      assert.deepEqual(finished(), [true]);
      const parts = unzipSync(supa.state.exportFile!);
      const xml = strFromU8(parts["xl/worksheets/sheet5.xml"]);
      assert.ok(xml.includes(">Аа<") && xml.includes(">Бб<"), "обе страницы раздела в файле");
    });

    await t.step("отказ базы: не владелец 403, лимит 429, нет миграции 503; хранилище не трогается", async () => {
      for (const [code, message, status, error] of [["42501", "forbidden", 403, "forbidden"], ["22023", "too many exports", 429, "too_many"], ["PGRST202", "Could not find the function", 503, "not_installed"]] as const) {
        setup();
        supa.state.exportRpc.club_export_begin = () => ({ code, message });
        const r = await call({ action: "create" });
        assert.equal(r.status, status);
        assert.deepEqual(r.data, { error });
        assert.equal(seen(/storage|section/).length, 0);
      }
    });

    await t.step("раздел прочитан не полностью: файла и ссылки нет, выгрузка отмечена сорвавшейся", async () => {
      for (const bad of [() => ({ code: "57014", message: "canceling statement due to statement timeout" }), () => ({ total: 5, rows: [] }), () => null]) {
        setup();
        const ok = supa.state.exportRpc.club_export_section;
        supa.state.exportRpc.club_export_section = (b) => b?.p_section === "matches" ? bad() : ok(b);
        const r = await call({ action: "create" });
        assert.equal(r.status, 502);
        assert.deepEqual(r.data, { error: "incomplete" });
        assert.equal(seen(/storage/).length, 0);
        assert.deepEqual(finished(), [false]);
      }
    });

    await t.step("сбой хранилища: файл убирается, ссылки нет", async () => {
      setup();
      supa.state.storageSignStatus = 500;
      const r = await call({ action: "create" });
      assert.deepEqual([r.status, r.data], [502, { error: "storage" }]);
      assert.deepEqual(seen(/DELETE .*club-exports/)[0].body, { prefixes: [PATH] });
      assert.deepEqual(finished(), [false]);
      setup();
      supa.state.exportUploadStatus = 500;
      assert.equal((await call({ action: "create" })).status, 502);
      assert.deepEqual(finished(), [false]);
    });

    await t.step("уборка: без входа, только пути из базы по шаблону", async () => {
      setup();
      supa.state.exportRpc.club_export_stale = () => [{ id: OLD, path: `${CLUB}/${OLD}.xlsx` }, { id: ID, path: "../camp-docs/x.pdf" }];
      assert.deepEqual((await call({ action: "cleanup" }, null)).data, { removed: 1 });
      assert.deepEqual(seen(/DELETE/)[0].body, { prefixes: [`${CLUB}/${OLD}.xlsx`] });
      assert.deepEqual(seen(/club_export_removed/)[0].body, { p_ids: [OLD] });
    });
  } finally {
    await fn.close();
    await supa.close();
    await telegram.close();
  }
});
