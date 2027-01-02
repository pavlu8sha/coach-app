// Stateless: different issuance times produce independent keys. No service role.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ttl = 12 * 3600_000;
export async function handle(
  request: Request,
  env: (key: string) => string | undefined,
  send = fetch,
) {
  const headers = {
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": env("ALLOWED_ORIGIN") || "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
  };
  const deny = () =>
    Response.json({ error: "unavailable" }, { status: 403, headers });
  if (request.method === "OPTIONS") return new Response(null, { headers });
  const authorization = request.headers.get("authorization");
  const base = env("SUPABASE_URL");
  const apikey = env("SUPABASE_ANON_KEY");
  const secret = env("ATTENDANCE_DRAFT_SECRET");
  if (
    request.method !== "POST" || !authorization?.startsWith("Bearer ") ||
    !base || !apikey ||
    !secret || !/^[0-9a-f]{64}$/i.test(secret)
  ) return deny();
  try {
    const { actor, club, kind, session, issued, nonce } = await request.json();
    if (
      ![actor, club, session, nonce].every((x) =>
        typeof x === "string" && uuid.test(x)
      ) ||
      !["ind", "extra"].includes(kind)
    ) return deny();
    const auth = { authorization, apikey };
    const user = await send(base + "/auth/v1/user", { headers: auth });
    if (!user.ok || (await user.json()).id !== actor) return deny();
    const profile = await send(
      base + "/rest/v1/users?select=club_id&id=eq." + actor,
      { headers: auth },
    );
    if (!profile.ok || (await profile.json())[0]?.club_id !== club) {
      return deny();
    }
    // Run the same session and club checks as the screen, without fetching names.
    const check = await send(
      base + "/rest/v1/rpc/training_attendance_snapshot?select=version&limit=1",
      {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ p_kind: kind, p_session: session }),
      },
    );
    if (!check.ok || !Array.isArray(await check.json())) return deny();
    const now = Date.now();
    const start = issued === undefined ? now : issued;
    if (!Number.isSafeInteger(start) || start > now || now - start >= ttl) {
      return deny();
    }
    const enc = new TextEncoder();
    const root = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const scope = JSON.stringify([
      "attendance-v1",
      actor,
      club,
      kind,
      session,
      start,
      nonce,
    ]);
    const bytes = await crypto.subtle.sign("HMAC", root, enc.encode(scope));
    return Response.json({
      key: btoa(String.fromCharCode(...new Uint8Array(bytes))),
      issued: start,
    }, { headers });
  } catch {
    return deny();
  }
}
