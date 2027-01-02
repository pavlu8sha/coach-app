import { handle } from "../../supabase/functions/attendance-draft-key/handler.ts";

Deno.test("draft key requires matching account, club, session access and lifetime", async () => {
  const actor = crypto.randomUUID(), club = crypto.randomUUID();
  const args = {
    actor,
    club,
    session: crypto.randomUUID(),
    nonce: crypto.randomUUID(),
    kind: "ind",
  };
  const env = (name: string) =>
    name === "ATTENDANCE_DRAFT_SECRET"
      ? "a".repeat(64)
      : "https://fixture.invalid";
  const call = (fields = {}, allowed = true) =>
    handle(
      new Request("https://fixture.invalid", {
        method: "POST",
        body: JSON.stringify({ ...args, ...fields }),
        headers: { authorization: "Bearer test" },
      }),
      env,
      (async (url: string) =>
        Response.json(
          url.includes("/auth/")
            ? { id: actor }
            : url.includes("/users?")
            ? [{ club_id: club }]
            : allowed
            ? []
            : null,
          { status: !allowed && url.includes("/rpc/") ? 403 : 200 },
        )) as typeof fetch,
    );
  const initial = await call();
  const { key, issued } = await initial.json();
  if (
    !key || initial.headers.get("cache-control") !== "no-store" ||
    (await (await call({ issued })).json()).key !== key
  ) throw Error("restore");
  for (
    const fields of [
      { actor: crypto.randomUUID() },
      { club: crypto.randomUUID() },
      { issued: Date.now() - 43200000 },
      { issued: Date.now() + 60000 },
      { kind: "regular" },
    ]
  ) {
    if ((await call(fields)).ok) throw Error("scope");
  }
  if ((await call({ issued }, false)).ok) throw Error("revocation");
  for (
    const fields of [{ session: crypto.randomUUID() }, {
      nonce: crypto.randomUUID(),
    }, { kind: "extra" }]
  ) {
    if ((await (await call({ issued, ...fields })).json()).key === key) {
      throw Error("isolation");
    }
  }
});
