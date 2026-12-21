export const numberIn = (n, hi) => Number.isInteger(n) && n > 0 && n <= hi;
export const blank = () => ({
  title: "",
  goal: "",
  age: 12,
  players: 12,
  time: 60,
  blocks: [],
});
export function schedule(plan, drills) {
  let total = 0;
  const rows = plan.blocks.map((b) => {
    const d = drills.find((x) => x.id === b.id);
    const start = total;
    total += b.min;
    return {
      ...b,
      d,
      start,
      end: total,
      groups: Math.floor(plan.players / (d?.size || 1)),
      extra: plan.players % (d?.size || 1),
    };
  });
  return { rows, total, left: plan.time - total };
}
export function move(items, i, by) {
  if (i >= 0 && i < items.length && i + by >= 0 && i + by < items.length)
    items.splice(i + by, 0, ...items.splice(i, 1));
}
export function decode(raw, drills) {
  if (raw === null) return [];
  const plans = JSON.parse(raw);
  const valid = (p) =>
    typeof p.title === "string" &&
    typeof p.goal === "string" &&
    numberIn(p.age, 99) &&
    numberIn(p.players, 100) &&
    numberIn(p.time, 360) &&
    Array.isArray(p.blocks) &&
    p.blocks.every(
      (b) =>
        (b.id === "custom" || drills.some((d) => d.id === b.id)) &&
        numberIn(b.min, 180) &&
        typeof b.note === "string",
    );
  if (!Array.isArray(plans) || !plans.every(valid))
    throw Error("Invalid library");
  return plans;
}
export function equipment(rows) {
  const counts = { balls: 0, cones: 0, bibs: 0, goals: 0 };
  for (const { d, groups } of rows) {
    if (!d) continue;
    for (const k of Object.keys(counts)) {
      const perGrid = k === "goals" ? (d.id === "match" ? 2 : 0) : d[k];
      counts[k] = Math.max(counts[k], groups * perGrid);
    }
  }
  return counts;
}
