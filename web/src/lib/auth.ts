import { SUPABASE_URL, supabase } from './supabase';
import { ERR_GENERIC, ERR_NETWORK } from './userError';
import { tr } from '../i18n';

export class AuthError extends Error {
  /** message — понятный текст для пользователя; detail (коды сервера) только для журнала. */
  readonly text: string; // то же, что message: явно «можно показать пользователю»
  constructor(message: string, public code: string, public detail = '', public title?: string) {
    super(message);
    this.text = message;
  }
}

/** Обмен подписанных данных Telegram на сессию Supabase через Edge Function: токен одноразовый, сессию выдает сам Supabase. */
async function signInVia(fn: 'tg-auth' | 'tg-login', body: object): Promise<string | undefined> {
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key },
    body: JSON.stringify(body),
  });
  const out = (await res.json().catch(() => ({}))) as { token_hash?: string; created_club_id?: string; error?: string; reason?: string; move?: boolean };
  if (res.status === 429) throw new AuthError(tr('Слишком много попыток входа. Подождите несколько минут и откройте приложение снова.'), 'rate_limited');
  // Общий бот клубов: отказ из-за клуба объясняется отдельным экраном (Э1/Э2, docs/SECOND_CLUB_BOTS_ACCEPTANCE.md).
  if (res.status === 403 && out.error === 'no_club_invite') {
    throw new AuthError(tr('Этот бот работает для нескольких клубов. Откройте ссылку-приглашение своего клуба: ее дает администратор клуба.'), 'no_club_invite', 'no_club_invite', tr('Откройте приглашение клуба'));
  }
  if (res.status === 403 && out.error === 'other_club') {
    throw new AuthError(tr('Этот аккаунт Telegram уже подключен к другому клубу. Напишите администратору своего клуба.'), 'other_club', 'other_club', tr('Аккаунт уже в другом клубе'));
  }
  // Одноразовая ссылка на создание клуба (0446, docs/CLUB_SELF_CREATE_ACCEPTANCE.md)
  // move: это гость Kickstart, он переходит в свой клуб только с подтверждением (0457)
  if (res.status === 403 && out.error === 'create_club') throw new AuthError(tr('Создайте свой клуб'), 'create_club', out.move === true ? 'move' : '');
  if (res.status === 403 && out.error === 'club_link_inactive') {
    throw new AuthError(tr('Клуб по этой ссылке уже создан, либо ее срок вышел. Попросите новую ссылку у того, кто ее прислал.'), 'club_link_inactive', 'club_link_inactive', tr('Ссылка больше не действует'));
  }
  if (res.status === 400 && out.error === 'bad_club') throw new AuthError(tr('Сервер не принял данные: проверьте поля.'), 'bad_club', out.reason);
  if (!res.ok && 'create_club' in body) throw new AuthError(tr('Не удалось создать клуб. Попробуйте еще раз, а если не поможет, закройте приложение и откройте ссылку заново.'), out.error ?? 'http', out.reason);
  if (!res.ok || !out.token_hash) {
    throw new AuthError(tr('Не удалось войти. Закройте приложение и откройте его заново.'), out.error ?? 'http', `${out.error ?? res.status}${out.reason ? ': ' + out.reason : ''}`);
  }
  const { error } = await supabase.auth.verifyOtp({ token_hash: out.token_hash, type: 'email' });
  if (error) throw new AuthError(tr('Не удалось открыть сессию. Закройте приложение и откройте его заново.'), 'verify', String(error));
  return out.created_club_id;
}

/** Вход через Telegram Mini App: initData → Edge Function tg-auth → token_hash → сессия Supabase. */
export const signInWithTelegram = (initData: string): Promise<void> => signInVia('tg-auth', { initData }).then(() => undefined);

export interface NewClub { title: string; short_title: string | null; currency: string; time_zone: string; move?: true }
/** Создание клуба по одноразовой ссылке и вход его владельцем: клуб создает tg-auth после проверки подписи (0446). */
export const createClubWithTelegram = (initData: string, club: NewClub): Promise<string | undefined> => signInVia('tg-auth', { initData, create_club: club });

/** Вход из обычного браузера: данные виджета Telegram Login → Edge Function tg-login (тот же пользователь, что в Mini App). */
export const signInWithWidget = (auth: Record<string, unknown>): Promise<void> => signInVia('tg-login', { auth }).then(() => undefined);

/** Есть ли уже сессия (повторное открытие приложения в пределах срока жизни). */
export async function hasSession(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session);
}

/** Текст, когда сессии нет и войти заново не получилось. */
export const ERR_SESSION = (): string => tr('Сессия закончилась. Закройте приложение и откройте снова.');

let dropping: Promise<void> | null = null;

/**
 * Сессия точно потеряна: снимаем ее на этом устройстве. SIGNED_OUT убирает старый экран, оболочка показывает «Войти снова».
 * Скрытого входа в открытом приложении нет (решение Павла 18.12.2026, #1286). Одновременные вызовы снимают ее один раз.
 */
function dropSession(): Promise<void> {
  dropping ??= supabase.auth.signOut({ scope: 'local' })
    .then(r => { if (r.error) console.error('сессия: снять на устройстве', r.error); }, e => { console.error('сессия: снять на устройстве', e); })
    .finally(() => { dropping = null; });
  return dropping;
}

type AuthFailure = { name?: string; status?: number; message?: string };
const isNetworkError = ({ name, status, message: text }: AuthFailure): boolean =>
  name === 'AuthRetryableFetchError' || (status ?? 0) >= 500 || text === ERR_NETWORK;
const isSessionGone = ({ name, status }: AuthFailure): boolean => name === 'AuthSessionMissingError' || status === 401 || status === 403;

/**
 * id текущего пользователя для экранов. Сессии нет — ERR_SESSION и «Войти снова» от оболочки; сетевой сбой — «Нет связи»,
 * прочий ответ без подтверждения потери — «Попробуйте еще раз»: в обоих случаях сессия остается.
 */
export async function currentUserId(): Promise<{ id: string; error?: undefined } | { id?: undefined; error: string }> {
  const { data, error } = await supabase.auth.getUser();
  const id = data.user?.id;
  if (id) return { id };
  if (error) {
    console.error('сессия: getUser', error);
    if (isNetworkError(error)) return { error: ERR_NETWORK };
    if (!isSessionGone(error)) return { error: ERR_GENERIC };
  }
  await dropSession();
  return { error: ERR_SESSION() };
}
