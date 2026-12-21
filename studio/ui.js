const $ = (s) => document.querySelector(s);
let maxTime = 0,
  level = 0,
  toast;
let en = false,
  plan = blank(),
  page = 0,
  topic = 0,
  query = "",
  fits = false,
  dirty = false,
  active = -1,
  archive = [],
  raw = null,
  failed = false;
const key = "touchline.plans.v1";
const t = (s) => s.split("|")[+en] ?? s;
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const btn = (a, label, cls = "", tip = label) =>
  `<button type="button" data-a="${a}" class="${cls}" aria-label="${esc(t(tip))}" title="${esc(t(tip))}">${t(label)}</button>`;
const mins = (n) => n + " " + t("мин|min");
const dialog = $("dialog");
const stats = () => schedule(plan, drills);
const byId = (id) => drills.find((d) => d.id === id);
function notice(s) {
  clearTimeout(toast);
  $("#notice").textContent = t(s);
  if (s && s !== loadError)
    toast = setTimeout(() => ($("#notice").textContent = ""), 4500);
}
const loadError =
  "Не удалось открыть архив. Повторить загрузку можно в разделе планов.|Cannot open archive. Retry under Plans.";
function load() {
  try {
    const next = localStorage.getItem(key);
    archive = decode(next, drills);
    raw = next;
    failed = false;
    notice("");
  } catch {
    failed = true;
    notice(loadError);
  }
}
function storePlans(next) {
  try {
    if (failed || localStorage.getItem(key) !== raw) throw Error();
    const value = JSON.stringify(next);
    localStorage.setItem(key, value);
    raw = value;
    archive = next;
    return true;
  } catch {
    notice(
      "Сохранение не удалось. Проверьте место или изменения в другой вкладке. Черновик можно распечатать.|Save failed. Check storage or changes in another tab. You can still print the draft.",
    );
    return false;
  }
}
function pitch(d) {
  const dots = (str, color, r) =>
    !str
      ? ""
      : str
          .split(" ")
          .map((p) => {
            const [x, y] = p.split(",");
            return `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="white" stroke-width="2"/>`;
          })
          .join("");
  const paths = (str, dash) =>
    !str
      ? ""
      : str
          .split(";")
          .map((p) => {
            const [x, y] = p.split(" ").at(-1).split(",");
            const [a, b] = p.split(" ").at(-2).split(",");
            return `<polyline points="${p}" stroke="white" stroke-width="2.3" fill="none" stroke-dasharray="${dash ? "6 4" : "none"}"/><path transform="translate(${x} ${y}) rotate(${(Math.atan2(y - b, x - a) * 180) / Math.PI})" d="M0 0L-9 -5V5Z" fill="white"/>`;
          })
          .join("");
  return `<svg class="pitch" viewBox="0 0 300 150" role="img" aria-label="${esc(t(d.name))}"><rect width="300" height="150" fill="#288369"/>${[0, 60, 120, 180, 240].map((x) => `<rect x="${x}" width="30" height="150" fill="#20785e"/>`).join("")}<g stroke="#ffffff66" stroke-width="1.4" fill="none"><rect x="13" y="11" width="274" height="128"/><circle cx="150" cy="75" r="24"/><path d="M150 11V139M13 41H48V109H13M287 41H252V109H287"/></g>${paths(d.pass, false)}${paths(d.run, true)}${dots(d.markers, "#ffd14d", 4)}${dots(d.team, "#163259", 9)}${dots(d.opponents, "#ff613c", 9)}${dots(d.ball, "#111", 4)}${(
    d.nets || ""
  )
    .split(" ")
    .filter(Boolean)
    .map((p) => {
      const [x, y] = p.split(",");
      return `<rect x="${x - 6}" y="${y - 9}" width="12" height="18" stroke="white" stroke-width="2" fill="#ffffff40"/>`;
    })
    .join("")}</svg>`;
}
const meta = (d) =>
  `U${d.age}+　·　${d.size} ${t("игр.|players")}　·　${mins(d.min)}`;
const gear = (d) =>
  `${esc(d.field)} ${t("м|m")} · ${t("Мячи|Balls")} × ${d.balls} · ${t("Фишки|Cones")} × ${d.cones} · ${t("Манишки|Bibs")} × ${d.bibs}${d.goals ? t(" · Ворота × | · Goals × ") + d.goals : d.id === "match" ? t(" · Ворота × 2| · Goals × 2") : ""}`;
const detail = (d) =>
  `<b>${esc(t(d.goal))}</b><p>${esc(t(d.rules))}</p><p>${t("Вопрос|Question")} · ${esc(t(d.cue))}</p><p>− ${esc(t(d.easy))}<br>+ ${esc(t(d.hard))}</p>`;
const legend =
  "Сплошная линия — пас или удар, пунктир — движение. Размеры и инвентарь на одну площадку.|Solid line for pass or shot, dashed for movement. Dimensions and gear per grid.";
function modal(html) {
  dialog.innerHTML = btn("close", "×", "close", "Закрыть|Close") + html;
  dialog.showModal();
  dialog.scrollTop = 0;
}
function browse() {
  $("nav").innerHTML = [
    "Упражнения|Exercises",
    "Мои планы|My plans",
    "База знаний|Guides",
    "Журнал|History",
  ]
    .map((s, i) => btn("tab:" + i, s, i === page ? "on" : ""))
    .join("");
  $("#lang").textContent = en ? "RU" : "EN";
  const root = $("#browse");
  root.innerHTML = `<h1>${t(["Библиотека упражнений|Exercise library", "Мои планы|My plans", "База знаний|Guides", "Журнал|History"][page])}</h1>`;
  if (workspaceError)
    root.innerHTML += `<div class="warn">${t("Личные данные не загружены|Personal library unavailable")} ${btn("retry", "Повторить|Retry")}</div>`;
  if (page === 3) {
    if (!workspaceError) root.innerHTML += journal();
    return;
  }
  if (page === 1) {
    root.innerHTML += failed
      ? btn("retry", "Повторить|Retry")
      : `<p>${t("Сохранено в этом браузере|Saved in this browser")} · ${archive.length}</p>` +
        archive
          .map(
            (p, i) =>
              `<article><h3>${esc(p.title)}</h3><p>U${p.age} · ${p.players} ${t("игр.|players")} · ${mins(schedule(p, drills).total)}</p><div class="row">${btn("open:" + i, "Открыть|Open", "dark") + btn("copy:" + i, "Копия|Copy") + btn("delete:" + i, "Удалить|Delete")}</div></article>`,
          )
          .join("");
    return;
  }
  if (page === 2) {
    root.innerHTML += guides
      .map(
        ([title, body, id]) =>
          `<article><h3>${t(title)}</h3><p>${t(body)}</p>${btn("view:" + id, "К упражнению →|See exercise →")}</article>`,
      )
      .join("");
    return;
  }
  if (!workspaceError)
    root.innerHTML += `<div class="creation">${btn("create", "＋ Нарисовать упражнение|＋ Draw exercise", "primary")}${btn("mine", "Мои|Mine", mineOnly ? "dark" : "")}</div>`;
  root.innerHTML += `<div class="row"><input id="search" type="search" value="${esc(query)}" placeholder="${t("Поиск|Search")}" aria-label="${t("Поиск|Search")}">${btn("fit", "По составу и возрасту|Match squad", fits ? "dark" : "")}</div><div class="filters">${topics.map((s, i) => btn("topic:" + i, s, i === topic ? "dark" : "")).join("")}</div><div class="options"><select id="level" aria-label="${t("Уровень|Level")}">${levels.map((l, i) => `<option value="${i}" ${level === i ? "selected" : ""}>${t(l)}</option>`).join("")}</select><select id="duration" aria-label="${t("Время|Time")}">${[0, 10, 15, 20].map((n) => `<option value="${n}" ${maxTime === n ? "selected" : ""}>${n ? t("До |Up to ") + mins(n) : t("Любое время|Any duration")}</option>`).join("")}</select></div><div class="grid"></div>`;
  cards();
}
function cards() {
  if (page) return;
  $(".grid").innerHTML =
    drills
      .filter(
        (d) =>
          (!mineOnly || d.id.startsWith("mine-")) &&
          (!level || difficulty[d.id] === level) &&
          (!maxTime || d.min <= maxTime) &&
          (!topic || d.topic === topic) &&
          (!fits || (plan.age >= d.age && plan.players % d.size === 0)) &&
          [
            t(d.name),
            t(d.goal),
            t(d.rules),
            gear(d),
            meta(d),
            t(topics[d.topic]),
          ]
            .join(" ")
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      )
      .map(
        (d) =>
          `<article class="card"><button class="view" data-a="view:${d.id}">${pitch(d)}<small>${t(topics[d.topic])}</small><strong>${esc(t(d.name))}</strong><span>${meta(d)}</span></button>${btn("add:" + d.id, "+", "add", "Добавить|Add")}</article>`,
      )
      .join("") ||
    `<article>${t("Нет совпадений|No matches")}<p>${btn("reset", "Сбросить фильтры|Clear filters")}</p></article>`;
}
const guides = [
  [
    "Как выбрать размер поля|Choosing the grid",
    "Если игрок теряет мяч до первого решения, расширьте площадку на два шага. Если времени слишком много, сузьте её. Оставьте безопасный проход между полями. Меняйте одно условие за серию.|If possession ends before a decision, widen the grid by two steps. Narrow it if there is too much time. Leave safe gaps between grids. Change one condition per round.",
    "triangle",
  ],
  [
    "Когда добавить давление|Adding pressure",
    "Начните с защитника в коридоре. Когда игрок замечает свободную сторону, разрешите отбор после первого касания. Затем снимите ограничение и проверьте выбор в игре.|Start with a defender in a channel. Once players see the free side, allow tackles after the first touch. Then remove the constraint and observe choices in play.",
    "duel",
  ],
  [
    "Как оценить занятие|Reviewing a session",
    "Выберите одно действие, например открывание после паса. В конце уберите подсказки. В заметке к игре запишите, что повторилось самостоятельно и что стоит попробовать в следующий раз.|Choose one action such as moving after a pass. Stop prompting in the final game. Note what happened independently and what to try next.",
    "zones",
  ],
];
function warning(r) {
  if (!r.d) return "";
  return [
    r.extra ? t("Без роли|Unassigned") + " · " + r.extra : "",
    plan.age < r.d.age
      ? t("Рекомендовано с|Suggested from") + " U" + r.d.age
      : "",
  ]
    .filter(Boolean)
    .join(" / ");
}
const number = (k, label, max) =>
  `<label>${t(label)}<input type="number" required min="1" max="${max}" data-k="${k}" value="${plan[k]}"></label>`;
function panel() {
  $("aside").innerHTML =
    `<div class="row"><h2>${t("План занятия|Session plan")}</h2>${btn("new", "+ Новый|+ New")}</div>
 <input data-k="title" maxlength="100" placeholder="${t("Название тренировки|Session name")}" aria-label="${t("Название|Title")}" value="${esc(plan.title)}">
 <input data-k="goal" placeholder="${t("Цель занятия|Session goal")}" aria-label="${t("Цель|Goal")}" value="${esc(plan.goal)}">
 <div class="row numbers">${number("age", "Возраст|Age", 99) + number("players", "Игроков|Players", 100) + number("time", "Минут|Minutes", 360)}</div>
 <div id="progress"></div>
 <div id="blocks">${
   stats()
     .rows.map(
       (r, i) => `<div class="block">
 <div class="row"><b>${i + 1}. ${r.d ? esc(t(r.d.name)) : t("Свой блок|Custom block")}</b>${btn("remove:" + i, "×", "", "Убрать|Remove")}</div>
 <div class="row"><span class="stamp"></span><input type="number" value="${r.min}" min="1" max="180" required aria-label="${t("Минуты|Minutes")}" data-min="${i}"> ${t("мин|min")} ${i ? btn("up:" + i, "↑", "", "Выше|Move up") : ""}${i < plan.blocks.length - 1 ? btn("down:" + i, "↓", "", "Ниже|Move down") : ""}</div>
 ${r.d ? btn("redraw:" + i, "Схема и описание|Diagram and description", "diagramLink") : ""}<div class="warn"></div><textarea rows="1" data-note="${i}" aria-label="${t("Заметки|Notes")}" placeholder="${t("Заметки, роли, переходы|Notes, roles, transitions")}">${esc(r.note)}</textarea></div>`,
     )
     .join("") ||
   `<div class="empty"><b>${t("Начните с упражнения|Start with an exercise")}</b><p>${t("Нажмите + на карточке или загрузите пример на 60 минут.|Tap + on a card or load a 60-minute example.")}</p>${btn("demo", "Попробовать пример →|Try an example →")}</div>`
 }</div>
 ${btn("custom", "+ Свой блок или пауза|+ Custom block or break", "wide")}
 <div class="row actions">${btn("save", active < 0 ? "Сохранить|Save" : "Обновить|Update", "dark") + btn("print", "Конспект / PDF|Plan / PDF", "primary")}</div>${btn("record", "Записать в журнал|Log session", "wide")}<small id="state"></small>`;
  refresh();
}
function kit(rows) {
  const { balls, cones, bibs, goals } = equipment(rows);
  if (!balls && !cones && !bibs && !goals) return "";
  return `<p class="kit">${t("Для полных групп без своих блоков|Full grids, excluding custom blocks")}<br>${t("Мячи|Balls")} × ${balls} · ${t("Фишки|Cones")} × ${cones} · ${t("Манишки|Bibs")} × ${bibs}${goals ? t(" · Ворота| · Goals") + " × " + goals : ""}</p>`;
}
function refresh() {
  const { rows, total, left } = stats(),
    invalid = $("aside :invalid");
  $("#progress").innerHTML = invalid
    ? t("Проверьте числовые поля|Check numeric fields")
    : `<div class="row"><b>${total} / ${mins(plan.time)}</b><span class="${left < 0 ? "warn" : ""}">${left === 0 ? t("План собран|On target") : t(left < 0 ? "Превышение|Over" : "Осталось|Left") + " " + mins(Math.abs(left))}</span></div><progress value="${total}" max="${plan.time}"></progress>${kit(rows)}`;
  document.querySelectorAll(".block").forEach((el, i) => {
    el.querySelector(".stamp").textContent = rows[i].start + "–" + rows[i].end;
    el.querySelector(".warn").textContent = warning(rows[i]);
  });
  $("#state").textContent = t(
    dirty
      ? "Есть несохранённые изменения|Unsaved changes"
      : active < 0
        ? "Локальный черновик|Local draft"
        : "Сохранено в браузере|Saved in this browser",
  );
  mobileLabel();
}
function replace(p, index = -1) {
  if (
    dirty &&
    !confirm(t("Заменить несохранённый план?|Replace unsaved draft?"))
  )
    return;
  plan = structuredClone(p);
  active = index;
  dirty = index < 0 && !!plan.blocks.length;
  panel();
  cards();
  $("aside").scrollIntoView({ block: "nearest" });
}
const block = (id, min, note = "") => ({ id, min, note });
function printPlan() {
  const { rows, total, left } = stats();
  $("#paper").innerHTML =
    `<b>TOUCHLINE　 /　 U${plan.age} · ${plan.players} ${t("игроков|players")} · ${total} / ${mins(plan.time)}</b>
 <h1>${esc(plan.title) || t("План занятия|Session plan")}</h1><p>${esc(plan.goal)}</p><p>${t(legend)}</p>${kit(rows)}
 ${rows.map((r) => `<article><h2>${r.start}–${r.end}　${r.d ? esc(t(r.d.name)) : t("Свой блок|Custom block")}</h2>${r.d ? pitch(r.d) + "<p>" + r.groups + " × " + r.d.size + " · " + gear(r.d) + "</p>" + detail(r.d) : ""}<b>${warning(r)}</b><p class="note">${esc(r.note)}</p></article>`).join("")}`;
  window.print();
}
function action(cmd) {
  const [a, id] = cmd.split(":"),
    i = Number(id),
    d = byId(id);
  if (a === "mine") {
    mineOnly = !mineOnly;
    browse();
    return;
  }
  if (["create", "variant", "redraw"].includes(a)) {
    const bad = $("aside :invalid");
    if (bad) return bad.reportValidity();
    return a === "redraw" ? editor(byId(plan.blocks[i].id), i) : editor(d);
  }
  if (a === "record") {
    const bad = $("aside :invalid");
    if (bad) return bad.reportValidity();
    return record();
  }
  if (a === "repeat") return replace(workspace.log[i].plan);
  if (a === "forget") {
    if (confirm(t("Удалить запись журнала?|Delete history entry?"))) {
      modal('<div role="alert"></div>');
      if (
        persist({ ...workspace, log: workspace.log.filter((_, j) => j !== i) })
      ) {
        dialog.close();
        browse();
      }
    }
    return;
  }
  if (a === "close") return dialog.close();
  if (a === "view")
    return modal(
      `<small>${meta(d)} · ${t(levels[difficulty[d.id]])}</small><h2>${esc(t(d.name))}</h2>${pitch(d)}<p>${t(legend)}</p><p>${gear(d)}</p>${detail(d)}${btn("variant:" + id, "Изменить на доске · копия|Edit on board · copy", "wide")}${btn("add:" + id, "+ Добавить в план|+ Add to plan", "primary wide")}`,
    );
  if (a === "tab") {
    page = i;
    browse();
    mobileLabel();
    return;
  }
  if (a === "retry") {
    initWorkspace();
    load();
    browse();
    return;
  }
  if (a === "topic" || a === "fit" || a === "reset") {
    if (a === "topic") topic = i;
    else if (a === "fit") fits = !fits;
    else {
      mineOnly = false;
      topic = 0;
      level = 0;
      maxTime = 0;
      query = "";
      fits = false;
    }
    browse();
    return;
  }
  if (a === "new") return replace(blank());
  if (a === "open") return replace(archive[i], i);
  if (a === "copy")
    return replace({
      ...archive[i],
      title: archive[i].title + t(" (копия)| (copy)"),
    });
  if (a === "delete") {
    if (
      confirm(t("Удалить сохранённый план?|Delete saved plan?")) &&
      storePlans(archive.filter((_, j) => i !== j))
    ) {
      if (i === active) {
        active = -1;
        dirty = true;
      } else if (active > i) active--;
      browse();
      refresh();
    }
    return;
  }
  if (a === "demo")
    return replace({
      ...blank(),
      title: t("Открывание после паса|Moving after a pass"),
      goal: t("Предложить второй вариант паса|Offer a second passing lane"),
      blocks: [
        block(
          "custom",
          8,
          t("Проверка поля и разминка с мячом|Field check and ball warm-up"),
        ),
        block("triangle", 12),
        block("custom", 2, t("Вода|Water")),
        block("switch", 15),
        block("zones", 20),
        block("custom", 3, t("Итоги|Review")),
      ],
    });
  const invalid = $("aside :invalid");
  if (invalid && !(a === "remove" && invalid.dataset.min === id)) {
    invalid.reportValidity();
    return;
  }
  if (a === "save" || a === "print") {
    if (!plan.blocks.length)
      return notice("Добавьте хотя бы один блок|Add at least one block");
    if (a === "print") return printPlan();
    if (!plan.title.trim()) {
      notice("Укажите название|Add a title");
      return $("[data-k=title]").focus();
    }
    const next = archive.slice(),
      index = active < 0 ? next.length : active;
    next[index] = structuredClone(plan);
    if (storePlans(next)) {
      dirty = false;
      active = index;
      notice("План сохранён в этом браузере|Plan saved in this browser");
      panel();
      browse();
    }
    return;
  }
  if (a === "add" || a === "custom") {
    plan.blocks.push(d ? block(id, d.min) : block("custom", 3));
    dialog.close();
  } else if (a === "remove") plan.blocks.splice(i, 1);
  else if (a === "up" || a === "down")
    move(plan.blocks, i, a === "up" ? -1 : 1);
  else return;
  dirty = true;
  panel();
  if (a === "add") notice(t(d.name) + t(" · добавлено| · added"));
  if (a === "custom")
    Array.from(document.querySelectorAll("textarea")).at(-1).focus();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  notice("");
  if (b.id === "lang") {
    const invalid = $("aside :invalid");
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    en = !en;
    document.documentElement.lang = en ? "en" : "ru";
    query = "";
    browse();
    refreshLabels();
    return;
  }
  if (b.id === "mobile") {
    if ($("#mobile").textContent.startsWith("↑")) {
      page = 0;
      browse();
      window.scrollTo(0, 0);
    } else $("aside").scrollIntoView();
    return;
  }
  if (b.dataset.a) action(b.dataset.a);
});
function refreshLabels() {
  panel();
  if (failed) notice(loadError);
}
document.addEventListener("input", (e) => {
  const el = e.target,
    { k, min, note } = el.dataset;
  if (el.id === "level" || el.id === "duration") {
    if (el.id === "level") level = Number(el.value);
    else maxTime = Number(el.value);
    cards();
    return;
  }
  if (el.id === "search") {
    query = el.value;
    cards();
    return;
  }
  if (el.id === "findLog") {
    document
      .querySelectorAll(".entry")
      .forEach(
        (node) =>
          (node.hidden = !node.textContent
            .toLowerCase()
            .includes(el.value.trim().toLowerCase())),
      );
    return;
  }
  if (!el.closest("aside")) return;
  dirty = true;
  notice("");
  if (el.validity.valid) {
    if (k) plan[k] = el.type === "number" ? Number(el.value) : el.value;
    if (min !== undefined) plan.blocks[min].min = Number(el.value);
    if (note !== undefined) plan.blocks[note].note = el.value;
    if (fits && (k === "players" || k === "age")) cards();
  }
  refresh();
});
window.addEventListener("beforeunload", (e) => {
  if (dirty || (dialog.querySelector("form") && dialog.open)) {
    e.preventDefault();
    e.returnValue = true;
  }
});
initWorkspace();
load();
browse();
panel();

function mobileLabel() {
  if (window.innerWidth > 780) return;
  $("#mobile").textContent =
    $("aside").getBoundingClientRect().top < 110
      ? t("↑ К упражнениям|↑ Exercises")
      : t("↓ План|↓ Plan") + " · " + stats().total + "/" + mins(plan.time);
}
window.addEventListener("scroll", mobileLabel, { passive: true });
window.addEventListener("resize", mobileLabel);
