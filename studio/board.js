const toolsBoard = {
  team: "Синие|Blue",
  opponents: "Красные|Red",
  markers: "Фишка|Cone",
  ball: "Мяч|Ball",
  nets: "Ворота|Goal",
  pass: "↗ Пас|↗ Pass",
  run: "⇢ Бег|⇢ Run",
  move: "Перенос|Move",
  erase: "Ластик|Erase",
};
const pointKeys = ["team", "opponents", "markers", "ball", "nets"];
function editor(source, index = -1) {
  const shape = Object.fromEntries(
    [...pointKeys, "pass", "run"].map((k) => [
      k,
      source?.[k]?.split(pointKeys.includes(k) ? " " : ";") || [],
    ]),
  );
  if (source && !source.id.startsWith("mine-")) {
    shape.ball = ["30,30"];
    if (source.id === "match") shape.nets = ["12,75", "288,75"];
    const defaults = [
      "15,13",
      "285,13",
      "15,137",
      "285,137",
      "48,17",
      "48,133",
      "252,17",
      "252,133",
    ];
    for (const pt of defaults)
      if (shape.markers.length < source.cones && !shape.markers.includes(pt))
        shape.markers.push(pt);
  }
  const stack = [];
  let tool = "team",
    start = null,
    drag = null;
  const input = (key, label, value = "", max = 0, min = 1) =>
    `<label>${t(label)}<input name="${key}" value="${esc(value)}" required ${max ? `type="number" min="${min}" max="${max}"` : 'maxlength="100"'}></label>`;
  const select = (k, options, v) =>
    `<select name="${k}">${options.map((o, i) => (i ? `<option value="${i}" ${i === v ? "selected" : ""}>${t(o)}</option>` : "")).join("")}</select>`;
  modal(`<h2>${t(source ? "Свой вариант|Make a variation" : "Новое упражнение|New exercise")}</h2><form id="draw">
 <div class="canvas"><div id="tools">${Object.entries(toolsBoard)
   .map(([k, s]) => btn("tool:" + k, s))
   .join("")}${btn("undo", "↶", "", "Отменить|Undo")}</div>
 <div id="field"></div><small id="hint"></small></div>
 <div class="description">
 ${input("name", "Название|Name", source ? (index >= 0 ? t(source.name) : t(source.name).slice(0, 85) + t(" · вариант| · variant")) : "")}
 <label>${t("Описание и правила|Description and rules")}<textarea name="rules" required rows="3">${source ? esc(t(source.rules)) : ""}</textarea></label>
 ${input("goal", "Цель|Goal", source ? t(source.goal) : "")}
 <div class="pair"><label>${t("Тема|Topic")}${select("topic", topics, source?.topic)}</label><label>${t("Уровень|Level")}${select("level", levels, difficulty[source?.id])}</label>
 ${input("field", "Поле, м|Pitch, m", source?.field || "20 × 15") + input("age", "Возраст от|Min age", source?.age || plan.age, 99) + input("min", "Минут|Minutes", index >= 0 ? plan.blocks[index].min : source?.min || 10, 180) + input("bibs", "Манишек|Bibs", source?.bibs ?? 0, 100, 0)}
 </div>
 <details><summary>${t("Подсказки и варианты|Cues and variations")}</summary>${[
   ["cue", "Вопрос|Question"],
   ["easy", "Проще|Easier"],
   ["hard", "Сложнее|Harder"],
 ]
   .map(([k, s]) =>
     input(k, s, source ? t(source[k]) : "").replace(" required ", " "),
   )
   .join("")}</details></div>
 <footer><div role="alert"></div>${btn("saveDrill", "В каталог|Save to library")}${btn("useDrill", index >= 0 ? "Заменить в плане|Replace in plan" : "Сохранить и добавить в план|Save and add to plan", "primary")}</footer></form>`);
  const field = $("#field"),
    form = $("#draw");

  form.oninput = () => (form.querySelector("[role=alert]").textContent = "");
  const serialize = () =>
    Object.fromEntries(
      Object.entries(shape).map(([k, v]) => [
        k,
        v.join(pointKeys.includes(k) ? " " : ";"),
      ]),
    );
  const redraw = () => {
    field.innerHTML = pitch({ name: "Pitch", ...serialize() });
    for (const b of form.querySelectorAll("[data-a]"))
      b.classList.toggle("dark", b.dataset.a === "tool:" + tool);
    $("#hint").textContent =
      shape.team.length +
      shape.opponents.length +
      " " +
      t("игр.|players") +
      " · " +
      t("Мячи|Balls") +
      " × " +
      shape.ball.length +
      " · " +
      t("Фишки|Cones") +
      " × " +
      shape.markers.length +
      " · " +
      t(
        tool === "move"
          ? "Перетащите объект|Drag an object"
          : tool === "pass" || tool === "run"
            ? start
              ? "Укажите конец стрелки|Select end"
              : "Укажите начало стрелки|Select start"
            : "Нажмите на поле|Tap the pitch",
      );
  };
  const pos = (e) => {
    const r = field.getBoundingClientRect();
    return [
      Math.max(
        9,
        Math.min(291, Math.round(((e.clientX - r.left) * 300) / r.width)),
      ),
      Math.max(
        9,
        Math.min(141, Math.round(((e.clientY - r.top) * 150) / r.height)),
      ),
    ];
  };
  function nearest([x, y]) {
    let hit,
      dist = 16;
    for (const k of Object.keys(shape))
      shape[k].forEach((item, i) =>
        item.split(" ").forEach((p) => {
          const [a, b] = p.split(",");
          const v = Math.hypot(x - a, y - b);
          if (v < dist) {
            dist = v;
            hit = { k, i };
          }
        }),
      );
    return hit;
  }
  field.onpointerdown = (e) => {
    if (!e.isPrimary) return;
    const p = pos(e),
      hit = nearest(p);
    if (tool === "move" || tool === "erase") {
      if (!hit) return;
      const { k, i } = hit;
      stack.push(structuredClone(shape));
      if (tool === "erase") shape[k].splice(i, 1);
      else {
        field.setPointerCapture(e.pointerId);
        drag = { k, i, p, original: shape[k][i] };
      }
    } else if (pointKeys.includes(tool)) {
      stack.push(structuredClone(shape));
      shape[tool].push(p.join(","));
    } else if (!start) {
      start = p;
      redraw();
      field.firstChild.insertAdjacentHTML(
        "beforeend",
        `<circle cx="${p[0]}" cy="${p[1]}" r="5" fill="white"/>`,
      );
      return;
    } else if (String(start) !== String(p)) {
      stack.push(structuredClone(shape));
      shape[tool].push(start + " " + p);
      start = null;
    }
    redraw();
  };
  field.onpointermove = (e) => {
    if (!drag || !e.isPrimary) return;
    const { k, i, p, original } = drag,
      next = pos(e);
    shape[k][i] = original
      .split(" ")
      .map((v) =>
        v
          .split(",")
          .map((n, j) =>
            Math.max(9, Math.min(j ? 141 : 291, +n + next[j] - p[j])),
          )
          .join(","),
      )
      .join(" ");
    redraw();
  };
  field.onlostpointercapture = () => (drag = null);
  function save(add) {
    if (!form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form));
    for (const k of ["min", "age", "topic", "level", "bibs"])
      d[k] = Number(d[k]);
    for (const k of ["name", "rules", "goal", "field", "cue", "easy", "hard"])
      d[k] = d[k].replaceAll("|", "/").trim();
    const size = shape.team.length + shape.opponents.length;
    if (
      !size ||
      !d.name ||
      !d.rules ||
      !d.goal ||
      !d.field ||
      start ||
      Object.values(shape).some((v) => v.length > 100) ||
      size > 100
    ) {
      $("#draw [role=alert]").textContent = t(
        "Заполните поля, завершите стрелку и добавьте 1–100 игроков. До 100 объектов каждого типа.|Fill fields, finish arrows and place 1–100 players. Max 100 objects per type.",
      );
      return;
    }
    const id = "mine-" + Date.now();
    const own = [
      {
        ...d,
        ...serialize(),
        id,
        size,
        balls: shape.ball.length,
        cones: shape.markers.length,
        goals: shape.nets.length,
      },
      ...workspace.own,
    ];
    if (!persist({ ...workspace, own })) return;
    dialog.close();
    if (add && index >= 0) {
      plan.blocks[index] = { ...plan.blocks[index], id, min: d.min };
      dirty = true;
      panel();
      browse();
      notice(
        "Новая версия добавлена в каталог и план|New version saved to library and plan",
      );
      return;
    }
    page = 0;
    topic = level = maxTime = 0;
    query = "";
    fits = false;
    mineOnly = true;
    browse();
    if (add) action("add:" + id);
    else notice("Сохранено в каталоге|Saved to library");
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    save(false);
  };
  form.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    e.stopPropagation();
    const [cmd, k] = b.dataset.a.split(":");
    if (cmd === "tool") {
      start = null;
      tool = k;
    }
    if (cmd === "undo") {
      if (start) start = null;
      else if (stack.length) Object.assign(shape, stack.pop());
    }
    if (cmd === "saveDrill" || cmd === "useDrill")
      return save(cmd === "useDrill");
    redraw();
  };
  redraw();
}
