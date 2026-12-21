import { tr } from '../i18n';
import { buildCashDay, type CashDay, type CashDayData } from './cashDay';
import { supabase } from './supabase';

type Response = { data: unknown; error: unknown };

// Платежные источники определяют полноту отчета (#691). Остальные запросы
// дают только подписи. Пустой успешный ответ платежного источника — массив.
export async function loadCashDay(day: string): Promise<CashDay> {
  const failed: string[] = [];
  function rows<K extends keyof CashDayData>(key: K, response: Response, required?: string): CashDayData[K] {
    const data = response.data;
    if (response.error || !Array.isArray(data)) {
      if (required) failed.push(required);
      return [];
    }
    if (key === 'payments' || key === 'camps' || key === 'services') {
      if (data.some(x => !x || !['number', 'string'].includes(typeof x.amount) || String(x.amount).trim() === '' || !Number.isFinite(Number(x.amount)))) {
        throw new Error('Invalid payment amount');
      }
    }
    return data as CashDayData[K];
  }

  const payments = rows('payments', await supabase.from('payments')
    .select('id, amount, method, player_id, pay_month, cancels, recorded_at, players(full_name)')
    .eq('paid_on', day).limit(500), tr('оплаты абонементов'));
  const camps = rows('camps', await supabase.from('camp_payments')
    .select('id, amount, method, kind, player_id, recorded_at, players(full_name), camps(name), camp_participants(guest_name)')
    .eq('paid_on', day).limit(500), tr('оплаты сборов'));

  // Отмена может быть проведена в другой день.
  const payIds = payments.filter(x => Number(x.amount) > 0).map(x => x.id);
  const cancellations = payIds.length ? rows('cancellations', await supabase.from('payments')
    .select('cancels').in('cancels', payIds).limit(1000), tr('отметки об отменах оплат')) : [];
  const services = rows('services', await supabase.rpc('cash_day_service', { p_day: day }), tr('оплаты экипировки и занятий'));
  const ids = [...new Set([...payments, ...camps, ...services].map(x => x.player_id).filter((v): v is string => !!v))];
  const data: CashDayData = { payments, camps, cancellations, services, players: [], subscriptions: [], orders: [], staff: [] };
  if (ids.length) {
    data.players = rows('players', await supabase.from('players').select('id, groups(name)').in('id', ids).limit(1000));
    data.subscriptions = rows('subscriptions', await supabase.from('subscriptions')
      .select('player_id, month, groups(name)').in('player_id', ids).limit(5000));
    if (services.some(x => x.what === 'Экипировка')) {
      data.orders = rows('orders', await supabase.from('equipment_orders')
        .select('player_id, equipment_order_lines(kit)').in('player_id', ids).limit(2000));
    }
  }
  try {
    const report = await supabase.rpc('cash_report', { p_from: day, p_to: day, p_location: null, p_staff: null, p_method: null });
    const staff = (report.data as { rows?: unknown } | null)?.rows;
    data.staff = rows('staff', { data: staff, error: report.error });
  } catch { /* Необязательная подпись сотрудника. */ }
  return buildCashDay(day, data, failed);
}
