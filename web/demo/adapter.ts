import { fake, supabase as fixtureClient } from '../src/test/fakeSupabase';
export { fake };
export const SUPABASE_URL = undefined;
export const configured = true;
const unavailable = { data: null, error: { code: 'DEMO_ONLY', message: 'This operation is unavailable in the local demo.' } };
const rejected = () => {
  const q: any = { then: (resolve: any, reject: any) => Promise.resolve(unavailable).then(resolve, reject) };
  for (const key of ['select','eq','neq','in','is','single','maybeSingle','abortSignal','setHeader']) q[key] = () => q;
  return q;
};
// Use the existing in-memory query fixture for reads. Only explicitly
// implemented synthetic RPC scenarios below can mutate the demo state.
const defaults = new Set(['my_children','parent_match_totals','my_link_requests','my_pending_consents','cash_find_players']);
const subs = new Set<(event: string, session: any) => void>();
export const supabase: any = {
  from(table: string) {
    const q = fixtureClient.from(table);
    for (const op of ['insert','update','upsert','delete']) q[op] = rejected;
    return q;
  },
  rpc(name: string, args?: any) {
    if (!(name in fake.rpc) && !defaults.has(name)) return rejected();
    return fixtureClient.rpc(name, args);
  },
  auth: {
    getUser: fixtureClient.auth.getUser, getSession: fixtureClient.auth.getSession,
    signOut: async () => unavailable, verifyOtp: async () => unavailable,
    onAuthStateChange(cb: (event: string, session: any) => void) {
      subs.add(cb); return {data:{subscription:{unsubscribe() { subs.delete(cb); }}}};
    },
  },
};
export function chooseUser(role: string) {
  fake.user = { id: 'demo-' + role };
  subs.forEach(cb => cb('SIGNED_IN', { user: fake.user, access_token: 'local-demo-only' }));
}
