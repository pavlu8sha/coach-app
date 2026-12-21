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
import { actualPlan, readWorkspace, validDay } from "./model.js";
test("history is independent, skipped blocks excluded, actual durations retained", () => {
  const result = actualPlan(p, [13, 0, 10]);
  assert.deepEqual(
    result.blocks.map((b) => b.min),
    [13, 10],
  );
  result.blocks[0].note = "New";
  assert.equal(p.blocks[0].note, "");
  for (const bad of [[0, 0, 0], [2], [-2, 0, 1]])
    assert.throws(() => actualPlan(p, bad));
});
test("history rejects invalid dates and unknown drill references", () => {
  assert.equal(validDay("2024-02-29"), true);
  assert.equal(validDay("2025-02-29"), false);
  const raw = JSON.stringify({
    own: [],
    log: [{ plan: p, day: "2026-01-01", review: "", team: "Test" }],
  });
  assert.equal(readWorkspace(raw, drills).log.length, 1);
  assert.throws(() => readWorkspace(raw, []));
});
test("saved diagrams accept coordinates only", () => {
  const drill = {
    ...drills[0],
    id: "mine-1",
    markers: "",
    nets: "",
    ball: "",
    goals: 0,
    level: 1,
  };
  for (const k of ["name", "rules", "goal", "cue", "easy", "hard"])
    drill[k] = drill[k].split("|")[0];
  const encode = () => JSON.stringify({ own: [drill], log: [] });
  assert.equal(readWorkspace(encode(), drills).own.length, 1);
  for (const invalid of ["302,45", '"', "1,1;2,2", "1,1 2,3 html"]) {
    drill.pass = invalid;
    assert.throws(() => readWorkspace(encode(), drills));
  }
});
