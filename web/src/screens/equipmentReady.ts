import { supabase } from '../lib/supabase';
import { ORDER_COLS, type Order } from './equipmentOrder';

export type NumberHint = Pick<Order, 'id' | 'player_id' | 'number' | 'ordered_on'>;
const PAGE = 200;

// Only the ready orders load their complete detail. The existing number suggestion
// uses the same latest 500 order boundary and ordering, but needs only this projection.
export async function readReadyEquipment(active: () => boolean): Promise<{ orders: Order[]; hints: NumberHint[] } | null> {
  let loading = true;
  const current = () => loading && active();
  async function readOrders(): Promise<Order[] | null> {
    const rows: Order[] = [];
    const seen = new Set<string>();
    let total: number | undefined;
    while (current()) {
      const r = await supabase.from('equipment_orders')
        .select(`${ORDER_COLS}, players(full_name, groups(name))`, { count: 'exact' })
        .eq('status', 'ready')
        .order('ordered_on', { ascending: false, nullsFirst: false }).order('id')
        .range(rows.length, rows.length + PAGE - 1);
      if (!current()) return null;
      if (r.error) throw new Error(r.error.message);
      if (!Array.isArray(r.data) || typeof r.count !== 'number' || !Number.isSafeInteger(r.count) || r.count < 0 ||
        (total !== undefined && r.count !== total) || rows.length + r.data.length > r.count ||
        (!r.data.length && rows.length < r.count)) throw new Error('Incomplete ready orders');
      total = r.count;
      for (const row of r.data as unknown as Order[]) {
        const totalValue = Number(row?.total), paidValue = Number(row?.paid);
        if (!row || typeof row.id !== 'string' || !row.id || row.status !== 'ready' || seen.has(row.id) ||
          !Array.isArray(row.equipment_order_lines) || !Array.isArray(row.equipment_issues) ||
          !Array.isArray(row.equipment_order_status_history) ||
          row.total == null || row.paid == null || !Number.isFinite(totalValue) || !Number.isFinite(paidValue)) {
          throw new Error('Inconsistent ready orders');
        }
        seen.add(row.id);
        rows.push({ ...row, total: totalValue, paid: paidValue });
      }
      if (rows.length === total) return rows;
    }
    return null;
  }

  async function readHints(): Promise<NumberHint[] | null> {
    const r = await supabase.from('equipment_orders').select('id, player_id, number, ordered_on')
      .order('ordered_on', { ascending: false, nullsFirst: false }).limit(500);
    if (!current()) return null;
    if (r.error) throw new Error(r.error.message);
    if (!Array.isArray(r.data) || r.data.some(row => !row || typeof row.id !== 'string' ||
      (row.player_id !== null && typeof row.player_id !== 'string') ||
      (row.number !== null && typeof row.number !== 'string') ||
      (row.ordered_on !== null && typeof row.ordered_on !== 'string'))) throw new Error('Incomplete number hints');
    return r.data as unknown as NumberHint[];
  }

  try {
    const [orders, hints] = await Promise.all([readOrders(), readHints()]);
    return current() && orders && hints ? { orders, hints } : null;
  } finally { loading = false; }
}
