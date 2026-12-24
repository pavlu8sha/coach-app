import { ratingLetter } from './rating';
import { supabase } from './supabase';
import { errMsg } from './coach';
import { tr } from '../i18n';
// Новый журнал баллов (#18): подписи начислений, месячные итоги. Чистые функции, чтобы родитель, ребенок и тренер видели одинаковый текст.
export interface LedgerRow {
  id: string;
  event_date: string;
  points: number;
  source_type: string;
  reason_code: string;
  components: Record<string, unknown> | null;
  status?: string;
}

export interface Label { title: string; detail?: string }

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const num = (v: unknown) => (typeof v === 'number' ? v : 0);

export const monthOf = (iso: string) => iso.slice(0, 7);
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1] ? tr(MONTHS[Number(ym.slice(5, 7)) - 1]) : ym} ${ym.slice(0, 4)}`;
export const shiftMonth = (ym: string, d: number) => {
  const n = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) + d;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
};

export function ledgerLabel(r: LedgerRow): Label {
  const c = r.components ?? {};
  switch (r.source_type) {
    case 'group_session':
      return { title: c.class === 'moved' ? tr('Перенесенная тренировка — посещение') : c.class === 'unscheduled' ? tr('Внеплановая тренировка — посещение') : tr('Тренировка — посещение') };
    case 'individual':
      return { title: tr('Индивидуальная тренировка — посещение') };
    case 'goalkeeper':
      return { title: tr('Вратарская тренировка — посещение') };
    case 'extra':
      return { title: tr('Дополнительная тренировка — посещение') };
    case 'match': {
      // Баллы за матч: оценка тренера (в базе 1-5, буквы D…A+) и +1 лучшему игроку (с 0223). Победа, ничья, поражение и голы основанием не бывают.
      if (c.model === 'rating') {
        const bonus = num(c.best_bonus);
        const capped = num(c.before_cap) > r.points && num(c.cap) > 0 ? tr('ограничено максимумом {cap} за матч', { cap: num(c.cap) }) : '';
        const detail = [bonus > 0 ? tr('лучший игрок +{bonus}', { bonus }) : '', capped].filter(Boolean).join(' · ');
        return { title: (ratingLetter(c.rating as number | null | undefined) ? tr('Матч — оценка тренера {r}', { r: ratingLetter(c.rating as number) }) : tr('Матч — нет оценки тренера')), detail: detail || undefined };
      }
      // записи тестового периода, посчитанные по прежним правилам: основание не расшифровываем
      return { title: tr('Матч (по прежним правилам)') };
    }
    case 'series_bonus':
      return { title: tr('Серия: {n} тренировок подряд', { n: num(c.threshold) }) };
    case 'manual':
      return { title: tr('От тренера: {note}', { note: typeof c.note === 'string' && c.note ? c.note : tr('без комментария') }) };
    case 'homework':
      return { title: typeof c.title === 'string' && c.title ? tr('Домашнее задание: {title}', { title: c.title }) : tr('Домашнее задание') };
    default:
      return { title: tr('Начисление') };
  }
}

export const monthTotal = (rows: LedgerRow[], ym: string) => rows.filter(r => monthOf(r.event_date) === ym).reduce((s, r) => s + r.points, 0);
export const grandTotal = (rows: LedgerRow[]) => rows.reduce((s, r) => s + r.points, 0);
export const latestMonth = (rows: LedgerRow[], fallback: string) => rows.reduce((m, r) => (monthOf(r.event_date) > m ? monthOf(r.event_date) : m), rows.length ? monthOf(rows[0].event_date) : fallback);

// Суммы действующих баллов игроков по новому журналу; ошибка загрузки возвращается строкой
export async function fetchLedgerTotals(ids: string[]): Promise<{ totals: Record<string, number>; error: string | null }> {
  const totals: Record<string, number> = {};
  for (let i = 0; i < ids.length; i += 100) {
    // по ключу (id), а не по смещению: запись, добавленная между страницами, не сдвигает границу и не задваивает сумму
    let after: string | null = null;
    for (;;) {
      let q = supabase.from('points_ledger').select('id, player_id, points').eq('status', 'active').in('player_id', ids.slice(i, i + 100));
      if (after) q = q.gt('id', after);
      const e = await q.order('id', { ascending: true }).limit(1000);
      if (e.error) return { totals, error: errMsg(e.error) };
      const page = (e.data ?? []) as { id: string; player_id: string; points: number }[];
      for (const r of page) totals[r.player_id] = (totals[r.player_id] ?? 0) + r.points;
      if (page.length < 1000) break;
      after = page[page.length - 1].id;
    }
  }
  return { totals, error: null };
}
