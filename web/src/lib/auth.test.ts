import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { supabase } from './supabase';
import { AuthError, currentUserId, hasSession, signInWithTelegram, signInWithWidget } from './auth';

const reply = (status: number, body: unknown) => vi.fn(async () => ({ ok: status < 300, status, json: async () => body }) as Response);

describe('вход через Edge Functions', () => {
  it('Mini App: initData уходит в tg-auth, токен обменивается на сессию', async () => {
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
    const f = reply(200, { token_hash: 'th' });
    vi.stubGlobal('fetch', f);
    await signInWithTelegram('query_id=1&hash=x');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fake.supabase/functions/v1/tg-auth');
    expect(JSON.parse(String(init.body))).toEqual({ initData: 'query_id=1&hash=x' });
    expect((init.headers as Record<string, string>).apikey).toBe('sb_publishable_test');
    expect(fake.calls.find(c => c.name === 'auth.verifyOtp')?.args).toEqual({ token_hash: 'th', type: 'email' });
  });

  it('браузер: данные виджета уходят в tg-login', async () => {
    const f = reply(200, { token_hash: 'th2' });
    vi.stubGlobal('fetch', f);
    await signInWithWidget({ id: 7, first_name: 'Анна', auth_date: 1, hash: 'h' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fake.supabase/functions/v1/tg-login');
    expect(JSON.parse(String(init.body))).toEqual({ auth: { id: 7, first_name: 'Анна', auth_date: 1, hash: 'h' } });
  });

  it('лимит входов: понятная ошибка с кодом rate_limited', async () => {
    vi.stubGlobal('fetch', reply(429, { error: 'rate_limited' }));
    await expect(signInWithTelegram('x')).rejects.toMatchObject({ code: 'rate_limited', message: expect.stringContaining('Слишком много попыток') });
  });

  it('Э1/Э2: нет приглашения клуба — свой заголовок и текст, а не «Не удалось войти»', async () => {
    vi.stubGlobal('fetch', reply(403, { error: 'no_club_invite' }));
    const err = await signInWithTelegram('x').catch(e => e);
    expect(err).toMatchObject({ code: 'no_club_invite', title: 'Откройте приглашение клуба' });
    expect(err.message).toContain('ссылку-приглашение');
    expect(fake.calls.some(c => c.name === 'auth.verifyOtp')).toBe(false);
  });

  it('Э2: аккаунт уже в другом клубе — свой заголовок и текст', async () => {
    vi.stubGlobal('fetch', reply(403, { error: 'other_club' }));
    const err = await signInWithTelegram('x').catch(e => e);
    expect(err).toMatchObject({ code: 'other_club', title: 'Аккаунт уже в другом клубе' });
    expect(err.message).toContain('администратору');
  });

  it('прочие отказы без заголовка: экран покажет общий «Не получилось войти»', async () => {
    vi.stubGlobal('fetch', reply(401, { error: 'unauthorized' }));
    const err = await signInWithTelegram('x').catch(e => e);
    expect(err.title).toBeUndefined();
  });

  it('отказ сервера: ошибка с причиной, сессия не открывается', async () => {
    vi.stubGlobal('fetch', reply(401, { error: 'unauthorized', reason: 'bad_hash' }));
    const err = await signInWithWidget({ id: 1 }).catch(e => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(err.message).toBe('Не удалось войти. Закройте приложение и откройте его заново.'); // коды сервера пользователю не показываются
    expect(err.detail).toBe('unauthorized: bad_hash');
    expect(fake.calls.some(c => c.name === 'auth.verifyOtp')).toBe(false);
  });

  it('сессия есть или нет', async () => {
    expect(await hasSession()).toBe(true);
    fake.user = null;
    expect(await hasSession()).toBe(false);
  });
});

// docs/SESSION_RELOGIN_ACCEPTANCE.md: в открытом приложении скрытого повторного входа нет (решение Павла 18.12.2026, #1286)
describe('текущий пользователь и потеря сессии', () => {
  const tg = (data: string) => { (window as unknown as { Telegram?: unknown }).Telegram = { WebApp: { initData: data } }; };
  afterEach(() => { delete (window as unknown as { Telegram?: unknown }).Telegram; });
  const LOST = { error: 'Сессия закончилась. Закройте приложение и откройте снова.' };
  const answer = (error: unknown) => vi.spyOn(supabase.auth, 'getUser').mockResolvedValue({ data: { user: null }, error } as never);
  const start = () => {
    const f = reply(200, { token_hash: 'th' });
    vi.stubGlobal('fetch', f);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    tg('q=1&hash=x');
    return { f, out: vi.spyOn(supabase.auth, 'signOut') };
  };

  it('условие 1: сессия есть — id, ничего не сбрасывается', async () => {
    const { f, out } = start();
    expect(await currentUserId()).toEqual({ id: 'u' });
    expect(f).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
  });

  it.each([
    ['ответа нет, пользователя нет', null],
    ['AuthSessionMissingError', { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' }],
    ['401', { name: 'AuthApiError', status: 401, message: 'invalid JWT' }],
    ['403', { name: 'AuthApiError', status: 403, message: 'User from sub claim in JWT does not exist' }],
  ])('условия 2 и 4: сессия потеряна (%s) — входа нет, сессия этого устройства снята', async (_n, error) => {
    const { f, out } = start();
    answer(error);
    expect(await currentUserId()).toEqual(LOST);
    expect(f).not.toHaveBeenCalled(); // tg-auth не вызывается, хотя initData есть
    expect(out).toHaveBeenCalledWith({ scope: 'local' }); // только это устройство: SIGNED_OUT показывает «Войти снова»
  });

  it('условие 3: одновременные вызовы снимают сессию один раз', async () => {
    const { out } = start();
    answer(null);
    expect(await Promise.all([currentUserId(), currentUserId(), currentUserId()])).toEqual([LOST, LOST, LOST]);
    expect(out).toHaveBeenCalledTimes(1);
  });

  it('условие 5: сетевой сбой — «Нет связи», сессия остается', async () => {
    const { f, out } = start();
    answer({ name: 'AuthRetryableFetchError', status: 503, message: 'Service Unavailable' });
    expect((await currentUserId()).error).toMatch(/^Нет связи/);
    expect(f).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
  });

  it('условие 5: ответ без подтверждения потери (429) — «Попробуйте еще раз», сессия остается', async () => {
    const { out } = start();
    answer({ name: 'AuthApiError', status: 429, message: 'rate limit' });
    expect(await currentUserId()).toEqual({ error: 'Не удалось выполнить действие. Попробуйте еще раз.' });
    expect(out).not.toHaveBeenCalled();
  });
});

it('условие 6: в экранах нет getUser + «Нет сессии», id берется через currentUserId', () => {
  const screens = import.meta.glob(['../screens/*.tsx', '!../screens/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const bad = Object.entries(screens).filter(([, src]) => src.includes("tr('Нет сессии')")).map(([f]) => f);
  expect(bad).toEqual([]);
  for (const f of ['Home', 'LinkStatus', 'Payments', 'Matches', 'MyKids', 'Schedule', 'ParentCamps']) expect(screens[`../screens/${f}.tsx`]).toContain('currentUserId()');
});
