// In-memory response for the one synthetic Telegram SDK startup sync.
// The App sends username_only even when an authenticated session is restored.
// No real authentication or username change is performed here.
export const SMOKE_INIT_DATA = 'synthetic-browser-smoke';
export const SMOKE_USERNAME_URL = 'http://fake.supabase/functions/v1/tg-auth';
export function createSmokeNetwork(origin: string, native: boolean, forward: (request: Request) => Promise<Response>) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error('Synthetic network requires a loopback origin');
  let usernameOnlyCalls = 0;
  const denied: string[] = [];
  const refuse = (description: string): never => {
    denied.push(description);
    throw new Error('Unexpected synthetic smoke request');
  };
  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      let request: Request;
      try { request = new Request(typeof input === 'string' ? new URL(input, origin) : input, init); }
      catch { return refuse('Invalid request'); }
      const url = new URL(request.url);
      if (url.origin === origin && (request.method === 'GET' || request.method === 'HEAD')) return forward(request);
      if (native && usernameOnlyCalls === 0 && url.href === SMOKE_USERNAME_URL && request.method === 'POST' && request.headers.get('content-type') === 'application/json') {
        const body = await request.json().catch(() => null);
        // Parsing yields: another concurrent request may already have claimed the one response.
        if (body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 2 && body.initData === SMOKE_INIT_DATA && body.username_only === true && usernameOnlyCalls === 0) {
          usernameOnlyCalls++;
          return new Response('{"shared":false}', { headers: { 'Content-Type': 'application/json' } });
        }
      }
      return refuse(`${request.method} ${url.origin}`);
    },
    status: () => ({ usernameOnlyCalls, denied: denied.slice() }),
  };
}
