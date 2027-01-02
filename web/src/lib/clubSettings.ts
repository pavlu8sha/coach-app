import { settingsClub } from './settingWrite';
import { useCallback, useEffect, useState } from 'react';
import { BRAND_COLOR_KEY } from './clubColor';
import { currentClubContent } from './clubProfile';
import { clubCity, clubClock, clubDay } from './clubTime';
import { currency, maxAmount } from './currency';
import { supabase } from './supabase';
import { tr } from '../i18n';

// Общие настройки клуба (#339): таблица club_settings, читает и пишет администратор.
// Если записи нет, доступа нет (тренер, родитель) или база не ответила, действует значение по умолчанию из этого файла.

export const CHAMP_FEE_KEY = 'matches.champFee';
export const GUEST_FEE_KEY = 'matches.guestFee';
export const MATCH_DURATION_KEY = 'matches.durationMin';
export const CAMPS_NOTIFY_KEY = 'camps.notify';
export const CAMPS_SIGNUP_NOTIFY_KEY = 'camps.notifySignup';
export const CASH_NOTIFY_KEY = 'cash.notify';
export const PAYMENTS_THANKS_KEY = 'payments.thanks';
export const BOOKING_NOTIFY_KEY = 'booking.notify';
export const SCHEDULE_NOTIFY_KEY = 'schedule.notify';
export const BOOKING_WEEKEND_KEY = 'booking.weekend_reminder';
export const COMPETITIONS_NOTIFY_KEY = 'competitions.notify';
export const COACH_NOTIFY_CHANGES_KEY = 'coach.notify_changes';
export const COACH_NOTIFY_MARKS_KEY = 'coach.notify_marks';
export const EQUIPMENT_DIGEST_KEY = 'equipment.digest';
export const EQUIPMENT_NOTIFY_EACH_KEY = 'equipment.notify_each';
export const EQUIPMENT_NOTIFY_PARENT_KEY = 'equipment.notify_parent';
export const EQUIPMENT_PARENT_ORDER_KEY = 'equipment.parent_order';
/** Длительность матча, если настройка не задана, не читается или недопустима. */
export const MATCH_DURATION_DEFAULT = 90;

// Подсказки Kickstart называют его группы и город; другому клубу показывается общий текст. Сводка (eq-digest) уходит в 05:00 UTC.
const ownClub = () => currentClubContent() !== 'other';
// НК11: 15, 20 и 25 это цены в GEL; клубу с другой валютой число не подставляется, база в таком случае отказывает (0451).
const inLari = () => currency() === 'GEL';

export interface SettingDef {
  key: string;
  title: string;
  group: string;
  kind: 'number' | 'list' | 'flag';
  /** Значение по умолчанию; пустая строка — «не задано» (для чисел: без ограничения, для списков: утвержденный порядок). */
  def: string;
  /** Как называть пустое значение по умолчанию. */
  emptyLabel?: string;
  hint?: string;
  min?: number;
  max?: number;
  /** Только целое число (места, день месяца). */
  integer?: boolean;
  /** Видит и меняет только владелец клуба. */
  ownerOnly?: boolean;
  /** Подпись переключателя у флажка; по умолчанию «Включить уведомления». */
  flagLabel?: string;
}

// Ключи совпадают с теми, что пришли из листа «НАСТРОЙКИ» старого приложения (stats.lowPct, ind.capIndividual, ind.capGoalkeepers, equip.discNeedOwn/All, matches.champFee),
// чтобы прежние значения подхватывались сами. Остальные названия новые.
export const SETTINGS: SettingDef[] = [
  { key: 'stats.lowPct', title: tr('Порог низкой посещаемости, %'), group: tr('Посещаемость'), kind: 'number', def: '50', min: 0, max: 100, hint: tr('Ниже этого процента посещаемость в статистике красная, выше и до порога хорошей желтая.') },
  { key: 'stats.highPct', title: tr('Порог хорошей посещаемости, %'), group: tr('Посещаемость'), kind: 'number', def: '80', min: 0, max: 100, hint: tr('От этого процента посещаемость в статистике зеленая. Не ниже порога низкой посещаемости.') },
  { key: 'groups.order', title: tr('Порядок групп в листе посещаемости и в списке сбора (через запятую)'), group: tr('Посещаемость'), kind: 'list', def: '', get emptyLabel() { return ownClub() ? tr('U7→U13, Ortachala, Isani, затем новые группы, weekends, индивидуальные') : tr('U7→U13, затем остальные группы по алфавиту'); }, get hint() { return ownClub() ? tr('Новые группы идут после Isani и не теряются. Свой список полностью заменяет этот порядок.') : tr('Новые группы встают в конец и не теряются. Свой список полностью заменяет этот порядок.'); } },
  { key: 'payments.nextMonthDay', title: tr('С какого числа в «Оплатах» предлагать следующий месяц'), group: tr('Оплаты'), kind: 'number', def: '22', min: 1, max: 31, integer: true, hint: tr('С этого числа экран «Оплаты за месяц» открывается на следующем месяце.') },
  { key: 'ind.capIndividual', title: tr('Мест на индивидуальном занятии'), group: tr('Занятия'), kind: 'number', def: '6', min: 1, max: 100, integer: true, hint: tr('По умолчанию 6, как в старом приложении. Пустое поле возвращает это значение.') },
  { key: 'ind.capGoalkeepers', title: tr('Мест на вратарском занятии'), group: tr('Занятия'), kind: 'number', def: '7', min: 1, max: 100, integer: true, hint: tr('По умолчанию 7, как в старом приложении. Пустое поле возвращает это значение.') },
  { key: 'extra.cap', title: tr('Мест на дополнительной тренировке'), group: tr('Занятия'), kind: 'number', def: '', emptyLabel: tr('без ограничения'), min: 1, max: 100, integer: true, hint: tr('Пусто — без ограничения. Работает при записи родителями и администратором.') },
  { key: 'equip.fullPrice', title: tr('Без скидки, по полной цене (через запятую)'), group: tr('Экипировка'), kind: 'list', def: 'Носки, Гетры' },
  { key: 'equip.discNeedOwn', title: tr('Скидка: у игрока в итоге есть каждая из позиций, в этом заказе или в прошлых (через запятую; «или» — любая из)'), group: tr('Экипировка'), kind: 'list', def: 'Игровая форма или Вратарская форма, Тренировочная форма, Спортивный костюм, Дождевик' },
  { key: 'equip.discNeedAll', title: tr('Скидка: в этом заказе есть каждая из позиций (через запятую; «или» — любая из)'), group: tr('Экипировка'), kind: 'list', def: 'Игровая форма или Вратарская форма или Тренировочная форма или Спортивный костюм или Дождевик' },
  { key: 'equip.discPct', title: tr('Скидка на комплект, % (0 — без скидки)'), group: tr('Экипировка'), kind: 'number', def: '15', min: 0, max: 90 },
  { key: 'equip.discRound', get title() { return tr('Сумма со скидкой округляется до, ₾'); }, group: tr('Экипировка'), kind: 'number', def: '5', min: 1, max: 100000, integer: true, hint: tr('До ближайшего значения, минимум 1 — как в старом приложении.') },
  { key: CHAMP_FEE_KEY, get title() { return tr('Взнос за чемпионат, ₾ — общий'); }, group: tr('Матчи'), kind: 'number', def: '', emptyLabel: tr('не задан'), min: 0, get max() { return maxAmount(); }, hint: tr('Подставляется в новый чемпионат, если у команды нет своего значения (ниже). Пусто — взнос вводится вручную.') },
  { key: GUEST_FEE_KEY, get title() { return tr('Разовый взнос гостя за матч чемпионата, ₾'); }, group: tr('Матчи'), kind: 'number', get def() { return inLari() ? '25' : ''; }, emptyLabel: tr('не задана'), min: 0, get max() { return maxAmount(); }, get hint() { return inLari() ? tr('Игроку, отмеченному в матче чемпионата или фестиваля, но не входящему в заявку события, при сохранении матча назначается этот взнос. По умолчанию 25.') : tr('Игроку, отмеченному в матче чемпионата или фестиваля, но не входящему в заявку события, при сохранении матча назначается этот взнос.'); } },
  { key: 'visit.fee', get title() { return tr('Разовый визит гостя на тренировку, ₾'); }, group: tr('Цены'), kind: 'number', get def() { return inLari() ? '15' : ''; }, emptyLabel: tr('не задана'), min: 0, get max() { return maxAmount(); }, hint: tr('Действует для новых визитов.') },
  { key: 'own_visit.fee', get title() { return tr('Визит игрока без абонемента, ₾'); }, group: tr('Цены'), kind: 'number', get def() { return inLari() ? '20' : ''; }, emptyLabel: tr('не задана'), min: 0, get max() { return maxAmount(); }, hint: tr('Действует для новых визитов.') },
  { key: 'booking.cancelHours', title: tr('За сколько часов до занятия родитель может отменить запись'), group: tr('Занятия'), kind: 'number', def: '0', min: 0, max: 168, integer: true, hint: tr('Целое число часов. 0 — в любое время до начала. Действует для индивидуальных, вратарских и дополнительных занятий. Администратор может отменить запись всегда.') },
  { key: MATCH_DURATION_KEY, title: tr('Длительность матча, минут — общая'), group: tr('Матчи'), kind: 'number', def: String(MATCH_DURATION_DEFAULT), min: 10, max: 600, integer: true, hint: tr('Столько минут после начала матч без счета показывается родителям как «Идет», потом как «Прошел, результат не внесен». Свои значения команд ниже.') },
  // 0487 (#1108): значения по умолчанию совпадают с match_hours_setting в базе
  { key: 'matches.rsvpHours', title: tr('За сколько часов до матча родитель отвечает, придет ли ребенок'), group: tr('Матчи'), kind: 'number', integer: true, def: '24', min: 0, max: 168, hint: tr('Действует для матчей, опубликованных после сохранения. У опубликованных раньше срок прежний. 0: ответ принимается до начала матча.') },
  { key: 'matches.remindFirstHours', title: tr('Первое напоминание о матче, за сколько часов'), group: tr('Матчи'), kind: 'number', integer: true, def: '48', min: 1, max: 168, hint: tr('Получают только семьи без ответа. Не чаще одного напоминания в сутки.') },
  { key: 'matches.remindLastHours', title: tr('Последнее напоминание о матче, за сколько часов'), group: tr('Матчи'), kind: 'number', integer: true, def: '24', min: 1, max: 168, hint: tr('Если ответы закрываются раньше, напоминание уйдет за час до закрытия.') },
  { key: 'matches.remindPauseHours', title: tr('Сколько часов после публикации или переноса не напоминать'), group: tr('Матчи'), kind: 'number', integer: true, def: '3', min: 0, max: 48, hint: tr('Чтобы напоминание не пришло сразу за приглашением.') },
  { key: PAYMENTS_THANKS_KEY, title: tr('Спасибо за оплату абонемента'), group: tr('Оплаты'), kind: 'flag', def: 'off', flagLabel: tr('Включить «Спасибо» за оплату'), hint: tr('При включении родители получают одно сообщение, когда абонемент за месяц оплачен полностью. Частичная оплата сообщения не отправляет. При выключении неотправленные сообщения снимаются.') },
  { key: COMPETITIONS_NOTIFY_KEY, title: tr('Приглашения на соревнования'), group: tr('Соревнования'), kind: 'flag', def: 'off', flagLabel: tr('Включить сообщения о соревнованиях'), hint: tr('При включении родители приглашенных детей получают сообщение в Telegram о приглашении, изменении условий, отзыве приглашения и отмене соревнования. Прежние приглашения заново не рассылаются.') },
  { key: CASH_NOTIFY_KEY, title: tr('Уведомления о передаче наличных'), group: tr('Передача наличных'), kind: 'flag', def: 'off', flagLabel: tr('Включить уведомления о передаче наличных'), hint: tr('При включении получатель наличных получает сообщение в Telegram о новой передаче и просьбу подтвердить, а отправитель сообщение о подтверждении или отклонении.') },
  { key: CAMPS_SIGNUP_NOTIFY_KEY, title: tr('Уведомления о новых записях на кэмпы'), group: tr('Кэмпы'), kind: 'flag', def: 'off', hint: tr('При включении администраторы клуба получают сообщение в Telegram только о новой записи родителя. Отмены, гостевые заявки, документы и рассылки настраиваются отдельно.') },
  { key: CAMPS_NOTIFY_KEY, title: tr('Прочие уведомления по кэмпам'), group: tr('Кэмпы'), kind: 'flag', def: 'off', flagLabel: tr('Включить прочие уведомления по кэмпам'), hint: tr('При включении администраторы получают сообщения об отмене записи родителем, гостевых заявках и документах, а рассылки по кэмпу можно отправлять. Если уведомления о новых записях не заданы отдельно, они тоже следуют этой настройке.') },
  { key: BOOKING_NOTIFY_KEY, title: tr('Уведомления о записи на занятия'), group: tr('Запись на занятия'), kind: 'flag', def: 'off', flagLabel: tr('Включить уведомления о записи на занятия'), hint: tr('При включении родители получают сообщения о записи на индивидуальные, вратарские и дополнительные тренировки (подтверждение, лист ожидания, отмена), а администраторы об отмене записи. Родитель может отключить сообщения у себя.') },
  { key: BOOKING_WEEKEND_KEY, title: tr('Напоминание о местах на выходные'), group: tr('Запись на занятия'), kind: 'flag', def: 'off', flagLabel: tr('Включить напоминание о местах на выходные'), hint: tr('При включении в пятницу в 18:00 родители, которые включили сообщения о записи на субботу, воскресенье или вратарские, получают список занятий со свободными местами. Если ребенок уже записан на эти выходные или мест нет, сообщение не приходит.') },
  { key: SCHEDULE_NOTIFY_KEY, title: tr('Уведомления об изменении тренировки'), group: tr('Расписание'), kind: 'flag', def: 'off', flagLabel: tr('Включить уведомления об изменении тренировки'), hint: tr('При включении кнопка «Изменить и оповестить» отправляет родителям группы сообщение о новом времени или отмене тренировки на один день.') },
  { key: COACH_NOTIFY_CHANGES_KEY, title: tr('Тренерам: изменения расписания и матчей'), group: tr('Тренеры'), kind: 'flag', def: 'off', flagLabel: tr('Включить сообщения тренерам об изменениях'), hint: tr('При включении тренер получает сообщение, когда у его группы перенесли или отменили тренировку, появился новый матч, изменилось его время или место. Нужна привязка аккаунта в карточке тренера.') },
  { key: COACH_NOTIFY_MARKS_KEY, title: tr('Тренерам: напоминание об отметках'), group: tr('Тренеры'), kind: 'flag', def: 'off', flagLabel: tr('Включить напоминание тренерам об отметках'), hint: tr('При включении тренер получает сообщение в 21:00, если сегодняшняя тренировка его группы осталась без отметок.') },
  { key: EQUIPMENT_PARENT_ORDER_KEY, title: tr('Заказ экипировки родителями'), group: tr('Экипировка'), kind: 'flag', ownerOnly: true, def: 'off', flagLabel: tr('Разрешить родителям заказывать экипировку'), hint: tr('При включении родитель сам оформляет заказ в приложении. При выключении заказы создает только администратор, прежние заказы остаются.') },
  { key: EQUIPMENT_DIGEST_KEY, title: tr('Ежедневная сводка по заказам экипировки'), group: tr('Экипировка'), kind: 'flag', def: 'off', flagLabel: tr('Включить ежедневную сводку по заказам'), get hint() { return ownClub() ? tr('При включении администраторы каждый день в 09:00 по Тбилиси получают в Telegram сводку новых заказов родителей: позиция и размер.') : tr('При включении администраторы каждый день в {t} ({city}) получают в Telegram сводку новых заказов родителей: позиция и размер.', { t: clubClock(`${clubDay()}T05:00:00Z`), city: clubCity() }); } },
  { key: EQUIPMENT_NOTIFY_EACH_KEY, title: tr('Сообщение о каждом заказе экипировки'), group: tr('Экипировка'), kind: 'flag', def: 'off', flagLabel: tr('Включить сообщение о каждом заказе'), hint: tr('При включении администраторы получают сообщение сразу после каждого заказа экипировки от родителя.') },
  { key: EQUIPMENT_NOTIFY_PARENT_KEY, title: tr('Сообщения родителям о заказе экипировки'), group: tr('Экипировка'), kind: 'flag', def: 'off', flagLabel: tr('Включить сообщения родителям о заказе'), hint: tr('При включении родитель получает сообщение, когда заказ принят, передан в пошив, готов, выдан, отменен, восстановлен или изменен.') },
];

export const settingDef = (key: string) => SETTINGS.find(s => s.key === key);

export type SettingValues = Record<string, string>;

/** Значение настройки или значение по умолчанию. */
export const settingText = (values: SettingValues, key: string) => {
  const v = values[key];
  return v !== undefined && v !== null && v.trim() !== '' ? v.trim() : (settingDef(key)?.def ?? '');
};

// Сервер понимает on, true, 1 и «да» без учета регистра и пробелов по краям.
const FLAG_ON_VALUES = ['on', 'true', '1', '\u0434\u0430'];
const FLAG_VALUES = ['on', 'off', 'true', 'false', '1', '0', '\u0434\u0430', '\u043d\u0435\u0442'];

/** Флажок включен по тем же значениям, что понимает сервер. */
export const settingFlagOn = (raw: string | null | undefined) => {
  if (raw === undefined || raw === null) return false;
  return FLAG_ON_VALUES.includes(raw.trim().toLowerCase());
};

export const campSignupNotifyOn = (values: SettingValues) =>
  settingFlagOn(values[CAMPS_SIGNUP_NOTIFY_KEY] ?? values[CAMPS_NOTIFY_KEY]);

export function settingNumber(values: SettingValues, key: string): number {
  const def = settingDef(key);
  const raw = values[key];
  if (raw === undefined || raw === null || raw.trim() === '') return def?.def ? Number(def.def.replace(',', '.')) : NaN;
  if (def && settingError(def, raw) !== null) return NaN;
  const n = Number(raw.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

/** Ошибка сохраненного числового значения; null — значения нет или оно подходит. */
export function settingNumberError(values: SettingValues, key: string): string | null {
  const def = settingDef(key);
  const raw = values[key];
  if (!def || def.kind !== 'number' || raw === undefined || raw === null || raw.trim() === '') return null;
  return settingError(def, raw);
}

/** Проверка значения перед сохранением; null — значение подходит. */
export function settingError(def: SettingDef, raw: string): string | null {
  const v = raw.trim();
  if (v === '' && def.def === '') return null; // пустое значение допустимо: настройка не задана
  if (def.kind === 'list') return v === '' ? tr('Список не может быть пустым.') : null;
  if (def.kind === 'flag') return FLAG_VALUES.includes(v.toLowerCase()) ? null : tr('Неверное значение.');
  if (v === '') return null; // пустое поле возвращает значение по умолчанию
  const n = Number(v.replace(',', '.'));
  if (!Number.isFinite(n)) return tr('Нужно число.');
  if (def.integer && !Number.isInteger(n)) return tr('Нужно целое число.');
  if (def.min !== undefined && n < def.min) return tr('Не меньше {n}.', { n: def.min });
  if (def.max !== undefined && n > def.max) return tr('Не больше {n}.', { n: def.max });
  return null;
}

/** Значение для записи: целое число уходит цифрами («24,0» → «24»), как его ждет база (0445). Вызывать после settingError. */
export function settingToSave(def: SettingDef, raw: string): string {
  const v = raw.trim();
  return def.integer && v !== '' ? String(Number(v.replace(',', '.'))) : v;
}

/** Значения по командам: ключ → (команда → значение). Так хранятся взнос за чемпионат (matches.champFee) и длительность матча (matches.durationMin). */
export type ScopedValues = Record<string, Record<string, string>>;

export interface ClubSettings { values: SettingValues; scoped: ScopedValues; clubId: string | null; loaded: boolean; error: boolean; reload: () => void }

/** Взнос за чемпионат команды: свое значение команды, иначе общее; null — не задан. */
export function champFeeFor(values: SettingValues, scoped: ScopedValues, team: string): number | null {
  const own = Number((scoped[CHAMP_FEE_KEY]?.[team] ?? '').replace(',', '.'));
  if ((scoped[CHAMP_FEE_KEY]?.[team] ?? '').trim() !== '' && Number.isFinite(own) && own >= 0) return own;
  const all = settingNumber(values, CHAMP_FEE_KEY);
  return Number.isFinite(all) ? all : null;
}

/** Длительность матча команды в минутах: свое значение команды, иначе общее, иначе 90. Недопустимое значение пропускается. */
export function matchDurationFor(values: SettingValues, scoped: ScopedValues, team: string): number {
  const def = settingDef(MATCH_DURATION_KEY)!;
  const valid = (raw: string | null | undefined): number | null => {
    const v = (raw ?? '').trim();
    if (v === '' || settingError(def, v) !== null) return null;
    return Number(v.replace(',', '.'));
  };
  // название команды сравнивается без учета регистра и пробелов по краям: «u8 » и «U8» — одна команда
  const norm = (t: string) => t.trim().toLowerCase();
  const own = Object.entries(scoped[MATCH_DURATION_KEY] ?? {}).find(([t]) => norm(t) === norm(team))?.[1];
  return valid(own) ?? valid(values[MATCH_DURATION_KEY]) ?? MATCH_DURATION_DEFAULT;
}

/** Читает все настройки клуба одним запросом. Ошибка чтения сохраняется в error: пустые values нельзя принимать за выключенные флажки. */
export function useClubSettings(targetClubId?: string, requireCurrentClub = false): ClubSettings {
  const [state, setState] = useState<{ values: SettingValues; scoped: ScopedValues; clubId: string | null; loaded: boolean; error: boolean }>({ values: {}, scoped: {}, clubId: null, loaded: false, error: false });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const values: SettingValues = {};
      const scoped: ScopedValues = {};
      let cid: string | null = null;
      let error = false;
      try {
        cid = targetClubId ?? null;
        if (!cid && requireCurrentClub) {
          const club = await settingsClub();
          if (club.error || !club.id) throw new Error('club context');
          cid = club.id;
        }
        if (!cid) {
          const c = await supabase.from('clubs').select('id').limit(1);
          if (c.error) throw new Error('club context');
          cid = ((c.data ?? []) as { id: string }[])[0]?.id ?? null;
        }
        if (cid) {
          const r = await supabase.from('club_settings').select('key, scope, value').eq('club_id', cid).in('key', [...SETTINGS.map(s => s.key), CAMPS_NOTIFY_KEY, BRAND_COLOR_KEY]);
          if (r.error) error = true;
          else {
            for (const x of (r.data ?? []) as { key: string; scope: string | null; value: string | null }[]) {
              if ((x.scope ?? '') === '') values[x.key] = x.value ?? '';
              else (scoped[x.key] ??= {})[x.scope as string] = x.value ?? '';
            }
          }
        }
      } catch {
        error = true;
      }
      if (!alive) return;
      setState({ values, scoped, clubId: cid, loaded: true, error });
    })();
    return () => { alive = false; };
  }, [tick, targetClubId, requireCurrentClub]);
  const reload = useCallback(() => setTick(t => t + 1), []);
  return { ...state, reload };
}
