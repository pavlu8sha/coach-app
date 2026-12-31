// Обмен файлами с Touchline (#271): занятие уходит файлом coach.session/1, готовый план возвращается файлом touchline.plan/1.
// Условия приемки: docs/COACH_TOUCHLINE_ACCEPTANCE.md. Имен детей и внутренних id в файлах нет, на сервер план не пишется.
export type SessionSlot = { name: string; day: string; time: string; total: number };
export type TouchlinePlan = { title: string; blocks: { name: string; min: number; rules: string }[] };
export type PlanProblem = 'invalid' | 'mismatch';

export const PLAN_MAX_BYTES = 512_000;
const MAX_BLOCKS = 100;

/** Touchline принимает состав от 1 до 100 игроков; пустой или неизвестный состав не передаем. */
export const squadFits = (total: number | null): total is number => total !== null && total >= 1 && total <= 100;

export const sessionFile = (slot: SessionSlot): File => new File([JSON.stringify({
  format: 'coach.session/1', team: slot.name.trim(), date: slot.day, time: slot.time, players: slot.total,
})], `coach-${slot.day}.json`, { type: 'application/json' });

/** Разбор вернувшегося файла. Текст плана показывается как есть, поэтому наружу отдаются только проверенные поля. */
export function readPlan(text: string, slot: SessionSlot): { plan: TouchlinePlan } | { problem: PlanProblem } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { problem: 'invalid' }; }
  const p = raw as { format?: unknown; team?: unknown; date?: unknown; time?: unknown; players?: unknown; title?: unknown; blocks?: unknown } | null;
  if (p?.format !== 'touchline.plan/1' || typeof p.team !== 'string' || typeof p.title !== 'string' || !p.title.trim() ||
      !Array.isArray(p.blocks) || !p.blocks.length || p.blocks.length > MAX_BLOCKS) return { problem: 'invalid' };
  const blocks: TouchlinePlan['blocks'] = [];
  for (const b of p.blocks as ({ name?: unknown; min?: unknown; rules?: unknown } | null)[]) {
    if (typeof b?.name !== 'string' || typeof b.rules !== 'string' || typeof b.min !== 'number' ||
        !Number.isInteger(b.min) || b.min < 1 || b.min > 180) return { problem: 'invalid' };
    blocks.push({ name: b.name, min: b.min, rules: b.rules });
  }
  if (p.team.trim() !== slot.name.trim() || p.date !== slot.day || p.time !== slot.time || p.players !== slot.total) return { problem: 'mismatch' };
  return { plan: { title: p.title, blocks } };
}
