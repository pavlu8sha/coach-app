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
      const perGrid =
        k === "goals" ? (d.goals ?? (d.id === "match" ? 2 : 0)) : d[k];
      counts[k] = Math.max(counts[k], groups * perGrid);
    }
  }
  return counts;
}
export function validDay(s) {
  if (typeof s !== "string" || !/^\d{4}-\d\d-\d\d$/.test(s)) return false;
  const date = new Date(s + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === s;
}
export function readWorkspace(raw, base) {
  if (raw === null) return { own: [], log: [] };
  const { own, log } = JSON.parse(raw);
  const ids = new Set();
  const coords = (s, line) =>
    typeof s === "string" &&
    (!s ||
      s.split(line ? ";" : " ").every((group) => {
        const pairs = group.split(" ");
        return (
          (!line || pairs.length >= 2) &&
          pairs.every((p) => {
            if (!/^\d{1,3},\d{1,3}$/.test(p)) return false;
            const [x, y] = p.split(",").map(Number);
            return x <= 300 && y <= 150;
          })
        );
      }));
  if (!Array.isArray(own) || !Array.isArray(log))
    throw Error("Invalid workspace");
  for (const d of own) {
    if (
      typeof d.id !== "string" ||
      !/^mine-\d+$/.test(d.id) ||
      ids.has(d.id) ||
      !["name", "rules", "goal", "field", "cue", "easy", "hard"].every(
        (k) => typeof d[k] === "string" && !d[k].includes("|"),
      ) ||
      !["team", "opponents", "markers", "ball", "nets"].every((k) =>
        coords(d[k], false),
      ) ||
      !["pass", "run"].every((k) => coords(d[k], true)) ||
      !numberIn(d.min, 180) ||
      !numberIn(d.age, 99) ||
      !numberIn(d.size, 100) ||
      !numberIn(d.topic, 5) ||
      !numberIn(d.level, 3) ||
      !["balls", "cones", "bibs", "goals"].every((k) => numberIn(d[k] + 1, 101))
    )
      throw Error("Invalid exercise");
    ids.add(d.id);
  }
  for (const entry of log) {
    if (
      !validDay(entry.day) ||
      typeof entry.team !== "string" ||
      typeof entry.review !== "string"
    )
      throw Error("Invalid session");
  }
  decode(JSON.stringify(log.map((e) => e.plan)), [...base, ...own]);
  return { own, log };
}
export function actualPlan(p, minutes) {
  if (
    minutes.length !== p.blocks.length ||
    !minutes.some(Boolean) ||
    !minutes.every((n) => n === 0 || numberIn(n, 180))
  )
    throw Error("Invalid durations");
  const result = structuredClone(p);
  result.blocks = result.blocks
    .map((b, i) => ({ ...b, min: minutes[i] }))
    .filter((b) => b.min);
  return result;
}
