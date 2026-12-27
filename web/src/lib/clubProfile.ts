import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';

// Паспорт клуба (#1236 этап 1а, миграция 0359, docs/CLUB_PASSPORT_ACCEPTANCE.md):
// название, канал, чат администратора, контакт рассрочки и филиалы из данных клуба, а не из кода.
// Чего нет в паспорте, того нет на экране: значения Kickstart из кода не подставляются ни в каком состоянии (Э4).

export interface ClubBranch { name: string; map: string | null }
export interface ClubProfile {
  clubId: string;
  title: string;
  /** Короткое название для приветствия (0360); без него — полное. */
  shortTitle: string | null;
  /** Эмблема: https-ссылка или файл приложения /img/… (0360). */
  logoUrl: string | null;
  channelUrl: string | null;
  adminChatUrl: string | null;
  installmentChatUrl: string | null;
  /** Бот Telegram клуба без «@» (0361): ссылки t.me/<бот>. У каждого клуба свой бот. */
  botUsername: string | null;
  /** Код приглашения клуба в общем боте (0362): ссылка t.me/<бот>?startapp=club_<код>. */
  inviteCode: string | null;
  branches: ClubBranch[];
}
export type ClubProfileState =
  | { status: 'loading' }
  | { status: 'ready'; profile: ClubProfile }
  | { status: 'empty' }
  | { status: 'error' };

const safeUrl = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return /^https:\/\/\S+$/.test(s) ? s : null;
};

const safeLogo = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return /^\/img\/[a-z0-9][a-z0-9-]{0,60}\.(jpg|png|svg)$/.test(s) ? s : safeUrl(s);
};

const BOT_RE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
/** Имя бота без «@»; неверное — null. */
export const safeBot = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/^@/, '');
  return BOT_RE.test(s) ? s : null;
};
const INVITE_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
/** Код приглашения (строчные латинские буквы, цифры, «-», 3–40 знаков); неверный — null. */
export const safeInviteCode = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return INVITE_RE.test(s) ? s : null;
};
/** Общий бот всех клубов, кроме Kickstart: в него ведет одноразовая ссылка на создание клуба (0446). */
export const SHARED_BOT = 'myfcapp_bot';
/** Ссылка-приглашение клуба в бота: без бота или кода null. */
export const inviteLink = (bot: string | null | undefined, code: string | null | undefined): string | null => {
  const c = safeInviteCode(code);
  return c ? botLink(bot, `club_${c}`) : null;
};
/** Ссылка в бота клуба (с параметром запуска Mini App); без бота null — чужой бот не подставляется (#1236 Д7). */
export function botLink(bot: string | null | undefined, startapp?: string): string | null {
  const b = safeBot(bot);
  if (!b) return null;
  return startapp ? `https://t.me/${b}?startapp=${encodeURIComponent(startapp)}` : `https://t.me/${b}`;
}

/** Строка ответа club_profile() → паспорт; без названия строка считается неверной (null). */
export function parseClubProfile(row: Record<string, unknown> | null | undefined): ClubProfile | null {
  if (!row || typeof row.title !== 'string' || !row.title.trim() || typeof row.club_id !== 'string') return null;
  const branches = Array.isArray(row.branches)
    ? (row.branches as unknown[]).flatMap(b => {
      const o = b as { name?: unknown; map?: unknown } | null;
      return o && typeof o.name === 'string' && o.name.trim() ? [{ name: o.name.trim(), map: safeUrl(o.map) }] : [];
    })
    : [];
  return {
    clubId: row.club_id,
    title: row.title.trim(),
    shortTitle: typeof row.short_title === 'string' && row.short_title.trim() ? row.short_title.trim() : null,
    logoUrl: safeLogo(row.logo_url),
    channelUrl: safeUrl(row.channel_url),
    adminChatUrl: safeUrl(row.admin_chat_url),
    installmentChatUrl: safeUrl(row.installment_chat_url),
    botUsername: safeBot(row.bot_username),
    inviteCode: safeInviteCode(row.invite_code),
    branches,
  };
}

/** «@имя» для ссылки t.me/имя (подпись контакта); для других ссылок null. */
export function tmeHandle(url: string | null | undefined): string | null {
  const m = url ? /^https:\/\/t\.me\/([A-Za-z0-9_]{3,64})\/?$/.exec(url) : null;
  return m ? `@${m[1]}` : null;
}

// Общий ответ на все экраны: без повторного мигания между экранами (Э2).
let cache: ClubProfileState | undefined;
let inflight: Promise<void> | undefined;
let generation = 0;
const listeners = new Set<(s: ClubProfileState) => void>();

const publish = (s: ClubProfileState) => {
  cache = s;
  listeners.forEach(l => l(s));
};

async function load(): Promise<void> {
  const gen = generation;
  let next: ClubProfileState;
  try {
    const { data, error } = await supabase.rpc('club_profile');
    if (error || !Array.isArray(data)) next = { status: 'error' };
    else if (data.length === 0) next = { status: 'empty' };
    else {
      const profile = data.length === 1 ? parseClubProfile(data[0]) : null;
      next = profile ? { status: 'ready', profile } : { status: 'error' };
    }
  } catch {
    next = { status: 'error' };
  }
  // Поздний ответ прежнего пользователя не принимается (урок 2026-12-05).
  if (gen !== generation) return;
  // Сбой тихого перечитывания не стирает уже показанный паспорт.
  if (next.status === 'error' && cache?.status === 'ready') return;
  publish(next);
}

function ensureLoaded(force = false) {
  if (!force && cache && cache.status !== 'error') return;
  if (inflight) return;
  // Перечитывание готового паспорта тихое: экраны не мигают заглушкой.
  if (cache?.status !== 'ready') publish({ status: 'loading' });
  inflight = load().finally(() => { inflight = undefined; });
}

export function useClubProfile(): ClubProfileState & { retry: () => void } {
  const [state, setState] = useState<ClubProfileState>(() => cache && cache.status !== 'error' ? cache : { status: 'loading' });
  useEffect(() => {
    listeners.add(setState);
    if (cache) setState(cache);
    ensureLoaded();
    return () => { listeners.delete(setState); };
  }, []);
  const retry = useCallback(() => ensureLoaded(true), []);
  return { ...state, retry };
}

/** Перечитать паспорт (после сохранения в «Настройках клуба»): экраны сразу видят новое. */
export function reloadClubProfile(): Promise<void> {
  ensureLoaded(true);
  return inflight ?? Promise.resolve();
}

/** Паспорт, если он загружен; иначе null (загрузка, пусто, ошибка). */
export function useClub(): ClubProfile | null {
  const s = useClubProfile();
  return s.status === 'ready' ? s.profile : null;
}

/** Клуб, чьи утвержденные тексты, цены, реквизиты и согласие записаны в коде приложения (Kickstart): клуб этого бота (#1236 этап 4, Т). */
export const OWN_CONTENT_BOT = 'kicksapp';
export const isOwnContentBot = (bot: string | null | undefined): boolean => safeBot(bot)?.toLowerCase() === OWN_CONTENT_BOT;
/** own — тексты Kickstart показываем; other — другой клуб (или паспорта нет); unknown — паспорт еще не загружен, решать рано. */
export type ClubContent = 'own' | 'other' | 'unknown';
const contentOf = (s: ClubProfileState | undefined): ClubContent =>
  s?.status === 'ready' ? (isOwnContentBot(s.profile.botUsername) ? 'own' : 'other') : s?.status === 'empty' ? 'other' : 'unknown';
/** То же вне React: для подписей, которые читаются при показе. */
export const currentClubContent = (): ClubContent => contentOf(cache);
export function useClubContent(): ClubContent {
  return contentOf(useClubProfile());
}

/** Сброс запомненного паспорта: выход, смена пользователя, тесты. */
export function resetClubProfileCache(): void {
  generation += 1;
  cache = undefined;
  inflight = undefined;
  lastAuthUser = undefined;
}

/** Для тестов: паспорт уже загружен (как в проде у Kickstart после 0359) или подтвержденно пуст (null). */
export function seedClubProfile(profile: ClubProfile | null): void {
  generation += 1;
  inflight = undefined;
  lastAuthUser = undefined;
  cache = profile ? { status: 'ready', profile } : { status: 'empty' };
}

let lastAuthUser: string | undefined;
/** Подключается к onAuthStateChange в App.tsx: выход и смена пользователя сбрасывают паспорт. */
export function clubProfileAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  if (ev === 'SIGNED_OUT' || (id && lastAuthUser && id !== lastAuthUser)) {
    resetClubProfileCache();
    listeners.forEach(l => l({ status: 'loading' }));
    if (ev !== 'SIGNED_OUT' && listeners.size) ensureLoaded();
  }
  if (ev === 'SIGNED_OUT') lastAuthUser = undefined;
  else if (id) lastAuthUser = id;
}
