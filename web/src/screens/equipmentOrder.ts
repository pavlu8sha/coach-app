import { currencySign } from '../lib/currency';
import { useEffect, useState } from 'react';
import { coachError } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { type StatusEvent } from '../lib/equipment';
import { tr } from '../i18n';

export interface Line { id?: string; kit: string; size: string | null; quantity: number; unit_price?: number | string | null }
export interface Order {
  id: string; player_id: string | null; ordered_on: string | null; total: number; paid: number; installment: boolean; number: string | null; inscription: string | null; location: string | null;
  status: string; cancel_reason?: string | null; cancelled_at?: string | null; equipment_order_status_history: StatusEvent[];
  players: { full_name: string; groups?: { name: string } | null } | null; equipment_order_lines: Line[]; equipment_issues: { kit: string; issued_on: string; issued_by: string | null }[];
}
export const ORDER_COLS = 'id, player_id, ordered_on, total, paid, installment, number, inscription, location, status, cancel_reason, cancelled_at, equipment_order_status_history(status, changed_at, changed_by_name), equipment_order_lines(id, kit, size, quantity, unit_price), equipment_issues(kit, issued_on, issued_by)';
export const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
export const num = (s: string) => Number(s.replace(',', '.'));
export const errText = (m: string) =>
  m.includes('request id reused') ? tr('Этот заказ уже был отправлен с другим составом. Закройте форму и создайте заказ заново: прежний мог сохраниться.') : m.includes('bad quantity') ? tr('Количество вещи: целое число от 1 до 10.') :
  m.includes('paid above total') ? tr('Оплата больше суммы заказа.') : m.includes('paid below zero') ? tr('Оплачено не может быть меньше нуля.') :
  m.includes('order has payments') ? tr('По заказу есть записи об оплате (в том числе отмена оплаты или возврат): удалить его нельзя, его можно отменить.') : m.includes('order has issues') ? tr('У заказа есть выданные вещи: сначала снимите выдачу.') : m.includes('item issued') ? tr('Вещь уже выдана: сначала снимите выдачу (размер менять можно).') : m.includes('last line') ? tr('Это последняя вещь в заказе: удалите весь заказ.') : m.includes('bad quantity') ? tr('Количество от 1 до 10.') : m.includes('bad date') ? tr('Дата не может быть в будущем.') : m.includes('kit not in catalog') ? tr('Позиции нет в каталоге.') : m.includes('no items') ? tr('Выберите хотя бы одну вещь.') : m.includes('bad amount') ? tr('Сумма указана неверно.') :
  m.includes('use reversal or refund') ? tr('Сумма должна быть больше нуля. Ошибочную оплату отменяет «Отменить оплату», деньги клиенту возвращает «Возврат».') : m.includes('already reversed') ? tr('Эта оплата уже отменена.') : m.includes('not a payment') ? tr('Отменить можно только оплату.') : m.includes('note required') ? tr('Укажите причину.') : m.includes('refund above paid') ? tr('Возврат больше оплаченной суммы.') : m.includes('request id reused') ? tr('Эта отправка уже была с другими данными. Обновите экран и повторите.') :
  m.includes('order cancelled') ? tr('Заказ отменен: менять его нельзя. Сначала восстановите заказ.') : m.includes('already cancelled') ? tr('Заказ уже отменен.') : m.includes('not cancelled') ? tr('Заказ не отменен.') : m.includes('reason required') ? tr('Укажите причину отмены.') :
  m.includes('parent order') ? tr('Заказ оформил родитель: удалить его нельзя, можно только отменить.') : m.includes('order has events') ? tr('У заказа есть история (отмена, восстановление или правки): удалить его нельзя, его можно отменить.') :
  m.includes('bad transition') ? tr('Статус можно менять только на один шаг вперед (назад — администратору).') : m.includes('bad status') ? tr('Такого статуса нет.') : m.includes('not all issued') ? tr('Статус «Выдан» можно поставить, только когда выданы все вещи заказа.') :
  m.includes('bad size list') ? tr('Размеры указаны неверно: до 20 размеров, каждый не длиннее 12 знаков, без повторов.') :
  m.includes('bundle freeze not applied') ? tr('Скидка на комплект еще не включена в базе (нужна заморозка прежних скидок, шаг 2c). Обратитесь к администратору.') : m.includes('preview changed') ? tr('Данные заказов игрока изменились после расчета. Ничего не применено: нажмите кнопку еще раз, проверьте новые суммы и подтвердите.') : m.includes('confirm required') ? tr('Нужно подтверждение: обновите экран и повторите.') : m.includes('discount fields are managed') ? tr('Скидка на комплект считается системой: править ее вручную нельзя.') :
  m.includes('Could not find the function') || m.includes('equipment_issues') ? tr('Модуль еще не установлен в базе (миграция 0036).') : coachError(m);
// Номер игрока: берем из его самого свежего заказа, где номер указан.
// Номер уже у другого игрока той же возрастной группы («U10-A» и «U10-B» считаются одной группой U10)? Только подсказка: заказ это не блокирует (#339).
const family = (n: string | null | undefined) => (n ?? '').toLowerCase().replace(/-.*$/, '');
const normNumber = (n: string | null | undefined) => (n ?? '').replace(/\//g, ',').replace(/\s+/g, '');
export function useNumberNote(playerId: string | undefined, number: string): string | null {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const t = number.trim();
    if (!playerId || !t) return setNote(null);
    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        const g = await supabase.from('players').select('groups(name)').eq('id', playerId).maybeSingle();
        const mine = family((g.data as unknown as { groups?: { name: string } | null } | null)?.groups?.name);
        const groupName = (g.data as unknown as { groups?: { name: string } | null } | null)?.groups?.name ?? '';
        if (mine === '') return alive && setNote(null);
        const o = await supabase.from('equipment_orders').select('player_id, number, players(full_name, groups(name))').ilike('number', `%${t}%`).neq('player_id', playerId).limit(200);
        type Who = { players: { full_name: string; groups: { name: string } | null } | null; number: string | null };
        const who = [...new Set(((o.data ?? []) as unknown as Who[])
          .filter(x => x.players && normNumber(x.number) === normNumber(t) && family(x.players.groups?.name) === mine)
          .map(x => `${x.players!.full_name} (${x.players!.groups?.name})`))].slice(0, 3);
        if (alive) setNote(who.length ? tr('Номер {t} уже есть в группе {groupName}: {x}.', { t, groupName, x: who.join(', ') }) : null);
      })();
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [playerId, number]);
  return note;
}

export const knownNumbers = (orders: Pick<Order, 'player_id' | 'number' | 'ordered_on'>[]) => {
  const m = new Map<string, string>();
  [...orders].sort((a, b) => (b.ordered_on ?? '').localeCompare(a.ordered_on ?? '')).forEach(o => {
    const n = (o.number ?? '').trim();
    if (o.player_id && n && !m.has(o.player_id)) m.set(o.player_id, n);
  });
  return m;
};
