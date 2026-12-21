import { test } from "node:test";
import assert from "node:assert/strict";
import { blank, decode, equipment, move, schedule } from "./model.js";
import { drills, difficulty } from "./catalog.js";
const p = {
  ...blank(),
  players: 9,
  time: 20,
  blocks: [
    { id: "triangle", min: 10, note: "" },
    { id: "custom", min: 2, note: "water" },
    { id: "zones", min: 12, note: "" },
  ],
};
test("timing includes breaks and flags overruns and spare players", () => {
  const { left, rows } = schedule(p, drills);
  assert.equal(left, -4);
  assert.deepEqual(
    rows.map((r) => [r.start, r.end, r.extra]),
    [
      [0, 10, 1],
      [10, 12, 0],
      [12, 24, 3],
    ],
  );
  assert.deepEqual(equipment(rows), { balls: 2, cones: 8, bibs: 3, goals: 0 });
});
test("changing copy preserves original, moving outside is ignored", () => {
  const copy = decode(JSON.stringify([p]), drills)[0];
  move(copy.blocks, 0, -1);
  move(copy.blocks, 0, 1);
  assert.equal(copy.blocks[0].id, "custom");
  assert.equal(p.blocks[0].id, "triangle");
});
test("damaged storage, obsolete IDs and invalid times fail explicitly", () => {
  for (const raw of [
    "bad",
    "null",
    "{}",
    JSON.stringify([p]).replace("triangle", "missing"),
    JSON.stringify([p]).replace('"min":10', '"min":0'),
  ])
    assert.throws(() => decode(raw, drills));
  assert.deepEqual(decode(null, drills), []);
});
test("each exercise has two translations and the illustrated player count", () => {
  assert.equal(new Set(drills.map((d) => d.id)).size, drills.length);
  for (const d of drills) {
    assert.ok(difficulty[d.id]);
    for (const k of ["name", "goal", "rules", "cue", "easy", "hard"])
      assert.equal(d[k].split("|").filter(Boolean).length, 2);
    assert.equal(
      [d.team, d.opponents].filter(Boolean).join(" ").split(" ").length,
      d.size,
    );
  }
});
