import { fallbackError, genericKnown, userError } from './userError';
import { tr, trn } from '../i18n';

// Общее для экранов тренера и администратора.
export interface CoachGroup { id: string; name: string; plays_matches?: boolean | null }

/** Команда матча: название группы без суффикса -A/-B/-C (U10-A → U10). */
export const matchTeam = (groupName: string) => groupName.replace(/-[A-Z]$/, '');
/** Команда игрока для номера (миграция 0279): U7-A/U7-B → U7; U13-A отдельно; U13-B/U13-C вместе; прочие группы (Isani, weekends, Ortachala…) — сама группа в верхнем регистре; индивидуальные и вратарские без команды. */
export const playerTeam = (groupName: string | null | undefined): string | null => {
  const raw = (groupName ?? '').trim();
  const n = raw.toUpperCase();
  if (!n) return null;
  if (/^U13-[BC]$/.test(n)) return 'U13-B/C';
  if (/^U13-A$/.test(n)) return 'U13-A';
  if (/^U[0-9]+-[A-Z]$/.test(n)) return n.replace(/-[A-Z]$/, '');
  if (/^U[0-9]+$/.test(n)) return n;
  if (/^[Ии]ндивидуальн/.test(raw) || /[Вв]ратарск/.test(raw)) return null;
  return n;
};
/** Группы, которые не играют матчи: индивидуальные, вратарские, выходного дня, Isani. */
export const playsMatches = (groupName: string) => !/индивидуальн|вратарск|weekends|isani/i.test(groupName);

type MatchGroup = Pick<CoachGroup, 'name' | 'plays_matches'>;
/** Играет ли группа матчи по признаку groups.plays_matches (#1008, 0477). Признак сильнее названия в обе стороны; пока он не задан, действует правило по названию. */
export const groupPlaysMatches = (g: MatchGroup) => (typeof g.plays_matches === 'boolean' ? g.plays_matches : playsMatches(g.name));
/** Группы команды: у «U10-B» только она сама, у «U10» группа с этим именем и все «U10-A», «U10-B». */
const teamGroups = <G extends MatchGroup>(team: string, groups: readonly G[]) => groups.filter(g => g.name === team || matchTeam(g.name) === team);
/** Группы команды матча, чьих детей берем в состав: те из них, которые играют матчи. Один отбор для списка команд, результата, первого и повторного заполнения (#1656). */
export const rosterGroups = <G extends MatchGroup>(team: string, groups: readonly G[]) => teamGroups(team, groups).filter(groupPlaysMatches);
/** Играет ли команда матча или события: играет хоть одна ее группа; команда без группы — по названию. */
export const teamPlaysMatches = (team: string, groups: readonly MatchGroup[]) =>
  teamGroups(team, groups).length ? rosterGroups(team, groups).length > 0 : playsMatches(team);
/** Группа, от которой открывается сохраненный матч: играющая, а если таких больше нет, прежняя (матч остается виден). */
export const matchGroupOf = <G extends MatchGroup>(team: string, groups: readonly G[]): G | undefined => {
  const playing = rosterGroups(team, groups), own = playing.length ? playing : teamGroups(team, groups);
  return own.find(g => g.name === team) ?? own[0];
};

/** Есть ли у группы абонемент. У «Индивидуальные / Вратарские» его нет: платят за занятия. Регистр, пробелы и опечатка во второй половине названия не важны. */
export const hasSubscription = (groupName: string | null | undefined) => !/^индивидуальн/i.test((groupName ?? '').trim());

/** Есть ли абонемент у группы по признаку groups.has_subscription (#1008, 0349). Признак сильнее названия в обе стороны;
 *  пока он не задан (null, или колонку не прочитали), действует прежнее правило по названию, как в функциях базы. */
export const groupHasSubscription = (g: { name?: string | null; has_subscription?: boolean | null } | null | undefined) =>
  typeof g?.has_subscription === 'boolean' ? g.has_subscription : hasSubscription(g?.name);

export const DAYS = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const fmtDate = (iso: string) => iso.split('-').reverse().join('.');
export const fmtShort = (iso: string) => iso.split('-').reverse().slice(0, 2).join('.');
export const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD по местному времени телефона
export const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};
/** День недели 1 (пн) … 7 (вс), как weekday в расписании. */
export const isoDow = (iso: string) => ((new Date(iso + 'T12:00:00').getDay() + 6) % 7) + 1;
export const hm = (t: string | null) => (t ? t.slice(0, 5) : '');
export const plural = (n: number) => trn(n, ['балл', 'балла', 'баллов'], ['point', 'points'], 'ქულა');

/** Понятный текст по ошибке функций базы (миграции 0018–0020); неизвестная ошибка — «Нет связи» или общий текст, сырое сообщение не показывается. */
export function coachError(m: string): string {
  const map: [string, string][] = [
    ['forbidden', tr('Нет прав на это действие для выбранной группы.')],
    ['visit price not set', tr('В клубе не задана цена разового визита. Администратор задает ее в «Настройках клуба».')],
    ['match is a draft', tr('Матч еще не опубликован: результат вносится после публикации.')],
    ['match is cancelled', tr('Матч отменен: результат не вносится.')],
    ['no training scheduled', tr('В этот день нет занятия по расписанию группы.')],
    // #1020: перенесенное и внеплановое занятие
    ['training_moved', tr('Тренировка этого дня перенесена: отметки ставятся в перенесенном занятии («Другая группа» → «Перенос»).')],
    ['original already marked', tr('По этой тренировке уже есть отметки: перенести ее нельзя. Выберите другой день или отметьте занятие как внеплановое.')],
    ['original already moved', tr('Эта тренировка уже перенесена на другой день или время.')],
    ['original day required', tr('Выберите, вместо какой тренировки перенос.')],
    ['original day equals session day', tr('Перенос должен быть на другой день: в тот же день измените время через «Изменить время на этот день».')],
    ['original day too far', tr('Переносить можно только тренировку в пределах месяца от даты занятия.')],
    ['no training scheduled on original day', tr('В выбранный день у группы нет тренировки по расписанию.')],
    ['original day only for moved', tr('Исходный день указывается только для переноса.')],
    ['date and time required', tr('Укажите время начала занятия.')],
    ['invalid class', tr('Выберите тип занятия: перенос или внеплановое.')],
    ['session has marks', tr('На занятии уже есть отметки, гости или визиты: удалить его нельзя. Если перенос привязан не к той тренировке, нажмите «Другой день».')],
    ['session changed', tr('Занятие уже изменили или удалили в другом окне. Список обновлен: проверьте и повторите.')],
    ['only moved sessions', tr('Привязать к другому дню можно только перенос.')],
    ['only special sessions', tr('Этим действием удаляются только перенесенные и внеплановые занятия.')],
    ['training_cancelled', tr('Тренировка в этот день отменена. Верните обычное время в «Изменить время на этот день», чтобы отмечать посещаемость.')],
    ['already_marked', tr('По этой тренировке уже есть отметки: отменить ее нельзя.')],
    ['date in the past', tr('Изменить время можно только на сегодня и на будущие дни.')],
    ['weekday does not match slot', tr('В этот день недели у группы нет такой тренировки.')],
    ['only group trainings can be changed', tr('Этим экраном меняются только групповые тренировки.')],
    ['only the first group training of the day can be changed', tr('На один день меняется только первая групповая тренировка дня.')],
    ['end before start', tr('Окончание должно быть позже начала.')],
    ['new time or cancel required', tr('Укажите новое время начала или отмените тренировку.')],
    ['date in the future', tr('Нельзя отметить занятие, которое еще не прошло.')],
    ['result for future match', tr('Счет нельзя внести для матча, который еще не прошел.')],
    ['score incomplete', tr('Укажите оба числа счета или оставьте оба пустыми.')],
    ['goals exceed team score', tr('Голов у игроков больше, чем забила команда.')],
    ['goals without playing', tr('Гол записан игроку, который не играл.')],
    ['player not in group', tr('Игрок не из этой группы.')],
    ['roster incomplete', tr('Отметьте всех игроков группы, затем сохраните.')],
    ['player not in match', tr('Игрока уже нет в составе этого матча.')],
    ['fee is managed in match details', tr('Укажите взнос в разделе «Состав и ответы» → «Изменить данные матча».')],
    ['match not found', tr('Матч не найден.')],
    ['player not in club', tr('Игрок не из этого клуба.')],
    ['only one best player', tr('Лучший игрок может быть только один.')],
    ['invalid rating', tr('Оценка должна быть от D до A+.')],
    ['rating without playing', tr('Оценку можно выставить только тому, кто играл.')],
    ['ratings incomplete', tr('Выставьте оценку каждому, кто играл.')],
    ['best player required', tr('Выберите лучшего игрока матча.')],
    ['best player must have played', tr('Лучшим может быть только тот, кто играл.')],
    ['only draft can be deleted', tr('Удалить можно только черновик')],
    ['draft has related data', tr('У черновика уже есть связанные данные: удалить его нельзя.')],
    ['published match cannot be deleted', tr('Опубликованный или отмененный матч удалить нельзя.')],
    ['match has fees', tr('У матча есть взносы: удалить его нельзя.')],
    ['group required', tr('Выберите группу для нового матча.')],
    ['match is not of this group', tr('Этот матч принадлежит другой группе.')],
    ['points must be between', tr('Баллы: от 1 до 5.')],
    ['note required', tr('Напишите, за что баллы.')],
    ['note too long', tr('Комментарий слишком длинный (до 200 знаков).')],
    ['bonus not found', tr('Начисление не найдено или уже отменено.')],
    ['monthly limit reached', tr('В этом месяце такое начисление уже использовано максимальное число раз. Выберите другое значение.')],
    ['monthly cap reached', tr('В этом месяце игроку уже начислено максимум ручных баллов.')],
    ['points rules not active', tr('Новые правила баллов еще не действуют.')],
    ['points value not allowed', tr('Такого значения баллов нет в правилах.')],
    ['reason required', tr('Напишите причину отмены.')],
    ['reason too long', tr('Причина слишком длинная (до 200 знаков).')],
    ['entry not found', tr('Начисление не найдено.')],
    ['fee already paid', tr('Взнос уже оплачен: убрать игрока нельзя.')],
    ['event not found', tr('Событие не найдено.')],
    ['event cancelled', tr('Турнир отменен: изменить его нельзя. Верните турнир, если отмена была ошибкой.')],
    ['event not empty', tr('В событии есть игры или платежи: удалить его нельзя. Используйте «Отменить турнир».')],
    ['reason required', tr('Напишите причину отмены.')],
    ['reason too long', tr('Причина слишком длинная (до 200 знаков).')],
    ['already cancelled', tr('Турнир уже отменен.')],
    ['not cancelled', tr('Турнир не отменен.')],
    ['player not found', tr('Игрок не найден.')],
    ['invalid return date', tr('Неверная дата возвращения: она нужна только для паузы и не раньше ее начала.')],
    ['invalid status', tr('Неизвестный статус.')],
    ['not found', tr('Не настроено правило начисления баллов. Сообщите администратору.')],
    ['Could not find the function', tr('Эта функция еще не установлена в базе. Сообщите администратору.')],
    ['schema cache', tr('Эта функция еще не установлена в базе. Сообщите администратору.')],
  ];
  return map.find(([k]) => m.includes(k))?.[1] ?? fallbackError(m);
}

// Единый порядок групп во всем приложении: сначала возрастные (U7-A, U7-B, U9-A … U13-C), затем
// Ortachala, затем Isani, затем новые группы, weekends и индивидуальные, «без группы» в самом конце.
function groupRank(name: string): [number, number, string] {
  const n = name.trim();
  const u = /^U(\d+)(?:-(.+))?$/i.exec(n);
  if (u) return [0, Number(u[1]), (u[2] ?? '').toLowerCase()];
  const o = /^Ortachala(?:\s+U(\d+))?/i.exec(n);
  if (o) return [1, Number(o[1] ?? 0), n.toLowerCase()];
  if (/^Isani$/i.test(n)) return [2, 0, n.toLowerCase()];
  if (/^weekends$/i.test(n)) return [4, 0, n.toLowerCase()];
  if (/^индивидуальн/i.test(n)) return [5, 0, n.toLowerCase()];
  if (/^без группы$/i.test(n)) return [6, 0, ''];
  return [3, 0, n.toLowerCase()];
}
// Свой порядок групп из настроек клуба («Порядок групп»): группы из списка идут первыми в заданном порядке, остальные после них в обычном.
export function createGroupOrder(list = '') {
  const customOrder = list.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  const customRank = (name: string) => { const i = customOrder.indexOf(name.trim().toLowerCase()); return i < 0 ? Infinity : i; };
  function compareGroups(a: string, b: string): number {
    const ca = customRank(a), cb = customRank(b);
    if (ca !== cb) return ca < cb ? -1 : 1; // оба вне списка: Infinity === Infinity, идем дальше
    const x = groupRank(a), y = groupRank(b);
    return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2], 'ru', { numeric: true });
  }
  function sortGroups<T extends { name: string }>(groups: T[]): T[] {
    return [...groups].sort((p, q) => compareGroups(p.name, q.name));
  }

  // То же, что groupInOrder, но группы идут в едином порядке (compareGroups).
  function groupByGroupName<T>(items: T[], key: (x: T) => string): [string, T[]][] {
    return groupInOrder(items, key).sort((p, q) => compareGroups(p[0], q[0]));
  }
  return { compareGroups, sortGroups, groupByGroupName };
}

export const defaultGroupOrder = createGroupOrder();
export const { compareGroups, sortGroups, groupByGroupName } = defaultGroupOrder;

// Группирует по ключу, сохраняя порядок первого появления: для списков по дню или группе.
export function groupInOrder<T>(items: T[], key: (x: T) => string): [string, T[]][] {
  const map = new Map<string, T[]>();
  items.forEach(x => { const k = key(x); map.set(k, [...(map.get(k) ?? []), x]); });
  return [...map.entries()];
}

/**
 * Текст ошибки для пользователя по ответу { error } или исключению: единая точка вместо «r.error.message».
 * Общие случаи (права, сессия, функция не установлена, сеть) переводит сама, остальное — общий текст; доменные тексты задают мапперы экранов.
 */
export const errMsg = (e: unknown): string => userError(e, genericKnown);
