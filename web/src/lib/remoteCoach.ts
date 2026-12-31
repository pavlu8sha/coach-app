import { tr } from '../i18n';
import { clubClock, clubDay } from './clubTime';
import { fmtDate } from './coach';
import { maxAmount } from './currency';
import { hwRpc } from './homework';
import { genericKnown, userError } from './userError';

// Дистанционный тренер: подписка для внешних игроков (Issue #265, миграция 0430; условия: docs/REMOTE_COACH_ACCEPTANCE.md).
// Цена, лимит видео и срок ответа приходят из базы: на экране нет своих значений.
export interface RemoteOffer { price: number; video_limit: number; reply_hours: number }
export interface RemoteView {
  member_id: string; player_id: string; name: string; requested_at: string; state: 'waiting' | 'active' | 'ended';
  videos_used: number | null; video_limit: number | null; reply_hours: number | null; ends_at: string | null; paid_until: string | null;
}
export interface RemoteState { offer: RemoteOffer | null; members: RemoteView[] }
export interface RemoteSettings { enabled: boolean; price: number | null; video_limit: number | null; reply_hours: number | null }
export interface RemoteMember extends RemoteView {
  birth_year: number | null; about: string | null; coach_id: string | null; parent_name: string | null; parent_username: string | null; renew_from: string | null;
  last_period: { id: string; starts_at: string; ends_at: string; price: number; method: string | null; paid_on: string | null } | null; overdue: number;
}
export interface RemoteAdminData { settings: RemoteSettings; coaches: { id: string; name: string }[]; members: RemoteMember[] }
export interface RemoteStudent { player_id: string; name: string }

const known = (m: string): string | null => {
  const map: [string, string][] = [
    ['subscription is off', tr('Подписка сейчас не продается.')],
    ['bad name', tr('Укажите имя и фамилию ребенка.')],
    ['bad year', tr('Проверьте год рождения: ребенку должно быть от 2 до 18 лет.')],
    ['about too long', tr('Текст о ребенке длиннее 500 символов.')],
    ['consent required', tr('Нужно согласие. Отметьте его ниже.')],
    ['too many requests', tr('Уже есть три заявки без оплаты. Оплатите или удалите одну из них.')],
    ['subscription active', tr('Подписка еще действует. Сначала отмените оплату или дождитесь конца месяца.')],
    ['terms required', tr('Чтобы включить подписку, заполните цену, число видео и срок ответа.')],
    ['bad terms', tr('Проверьте условия: цена от 1 до {max} ₾, видео от 1 до 200, срок ответа от 1 до 336 часов.', { max: maxAmount() })],
    ['bad coach', tr('Этого тренера назначить нельзя: у него нет групп в клубе.')],
    ['price changed', tr('Цена изменилась, пока экран был открыт. Проверьте сумму и подтвердите еще раз.')],
    ['subscription changed', tr('Подписка изменилась, пока экран был открыт. Проверьте данные и подтвердите еще раз.')],
    ['already paid ahead', tr('Следующий месяц уже оплачен. Оплатить можно только один месяц вперед.')],
    ['bad method', tr('Выберите способ оплаты.')],
    ['bad date', tr('Проверьте дату оплаты: не позже сегодняшнего дня и не раньше 60 дней назад.')],
    ['reason required', tr('Напишите причину, от 3 до 300 символов.')],
    ['void later period first', tr('Сначала отмените более поздний оплаченный месяц.')],
    ['forbidden', tr('Нет доступа.')],
  ];
  return map.find(([k]) => m.includes(k))?.[1] ?? genericKnown(m);
};
export const remoteError = (e: unknown): string => userError(e, known);

/** Для входа в «О клубе»: миграция не применена или связи нет — null, входа нет. */
export async function loadRemoteState(): Promise<RemoteState | null> {
  try {
    const s = await hwRpc<RemoteState | null>('remote_state');
    return s && typeof s === 'object' && Array.isArray(s.members) ? s : null;
  } catch {
    return null;
  }
}

/** Функций 0430 еще нет в базе: раздела подписки нет, это не ошибка. */
export const remoteMissing = (e: unknown): boolean => {
  const err = (e ?? {}) as { message: string };
  return /Could not find the function|schema cache/.test(err.message);
};

/** Следующий месяц уже оплачен: оплатить можно только один месяц вперед (О4). */
export const remotePaidAhead = (m: RemoteMember): boolean => Boolean(m.renew_from && m.ends_at && m.renew_from !== m.ends_at);

/** Можно ли отправить видео: у игрока клуба ограничений подписки нет. */
export const remoteCanSend = (r: RemoteView | null | undefined): boolean => !r || (r.state === 'active' && videosLeft(r) > 0);
export const videosLeft = (r: RemoteView): number => Math.max(0, (r.video_limit ?? 0) - (r.videos_used ?? 0));

/** День и время по часам клуба из времени сервера. */
export const remoteDate = (ts: string) => fmtDate(clubDay(ts));
export const remoteDateTime = (ts: string) => `${remoteDate(ts)}, ${clubClock(ts)}`;
export const isOverdue = (due: string | null | undefined): boolean => Boolean(due) && new Date(due as string).getTime() < Date.now();
