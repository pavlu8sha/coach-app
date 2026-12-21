const dataKey = "touchline.workspace.v1";
let workspace = { own: [], log: [] },
  previous = null,
  workspaceError = false,
  mineOnly = false;
const base = drills.slice();
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tbilisi" }).format(
    new Date(),
  );
function install(data, value) {
  workspace = data;
  previous = value;
  workspaceError = false;
  drills.splice(0, drills.length, ...data.own, ...base);
  for (const d of data.own) difficulty[d.id] = d.level;
}
function initWorkspace() {
  try {
    const value = localStorage.getItem(dataKey);
    install(readWorkspace(value, base), value);
  } catch {
    workspaceError = true;
  }
}
function persist(data) {
  try {
    if (workspaceError || localStorage.getItem(dataKey) !== previous)
      throw Error();
    const value = JSON.stringify(data);
    const checked = readWorkspace(value, base);
    localStorage.setItem(dataKey, value);
    install(checked, value);
    return true;
  } catch {
    dialog.querySelector("[role=alert]").textContent = t(
      "Не удалось сохранить. Проверьте место и изменения в другой вкладке.|Save failed. Check storage and changes in other tabs.",
    );
    return false;
  }
}
function journal() {
  return (
    `<p>${t("Проведённые занятия|Completed sessions")} · ${workspace.log.length}</p><input id="findLog" type="search" placeholder="${t("Дата, группа или упражнение|Date, group or exercise")}">` +
    workspace.log
      .map((e, i) => {
        const result = schedule(e.plan, drills);
        return `<article class="entry"><small>${e.day} · ${esc(e.team)} · U${e.plan.age} · ${mins(result.total)}</small><h3>${esc(e.plan.title)}</h3><p>${esc(e.plan.goal)}</p>
 ${result.rows.map((r) => `<details><summary>${r.start}–${r.end}　${r.d ? esc(t(r.d.name)) : t("Свой блок|Custom block")}</summary>${r.d ? pitch(r.d) + detail(r.d) : ""}<p>${esc(r.note)}</p></details>`).join("")}
 <p>${esc(e.review)}</p><div class="row">${btn("repeat:" + i, "В новый план|Reuse plan", "dark") + btn("forget:" + i, "Удалить|Delete")}</div></article>`;
      })
      .join("") +
    (workspace.log.length
      ? ""
      : `<article>${t("Соберите или откройте план и нажмите «Записать в журнал».|Build or open a plan and choose “Log session”.")}</article>`)
  );
}
function record() {
  if (!plan.blocks.length || !plan.title.trim())
    return notice(
      "Заполните название и добавьте блоки|Name the session and add blocks",
    );
  modal(`<h2>${t("Проведённая тренировка|Completed session")}</h2><form id="logForm">
 <label>${t("Дата|Date")}<input name="day" type="date" required max="${today()}" value="${today()}"></label>
 <label>${t("Команда / группа|Team / group")}<input name="team" required maxlength="70" value="U${plan.age}"></label>
 <p>${t("Фактические минуты. Поставьте 0 для пропущенных блоков.|Actual minutes. Enter 0 to skip a block.")}</p>
 ${stats()
   .rows.map(
     (r) =>
       `<label class="row">${esc(r.d ? t(r.d.name) : r.note || t("Свой блок|Custom block"))}<input type="number" min="0" max="180" required name="actual" value="${r.min}"></label>`,
   )
   .join("")}
 <label>${t("Что получилось и что повторить?|What worked and what to repeat?")}<textarea name="review"></textarea></label>
 <div role="alert"></div><button class="primary wide">${t("Записать факт|Log completed session")}</button></form>`);
  $("#logForm").onsubmit = (e) => {
    e.preventDefault();
    const fields = new FormData(e.target),
      minutes = fields.getAll("actual").map(Number);
    const team = fields.get("team").trim();
    if (!minutes.some(Boolean) || !team) {
      $("#logForm [role=alert]").textContent = t(
        "Нужны группа и хотя бы один блок|Enter a group and at least one block",
      );
      return;
    }
    const entry = {
      team,
      day: fields.get("day"),
      review: fields.get("review"),
      plan: actualPlan(plan, minutes),
    };
    const log = [entry, ...workspace.log].sort((a, b) =>
      b.day.localeCompare(a.day),
    );
    if (persist({ ...workspace, log })) {
      dialog.close();
      page = 3;
      browse();
      window.scrollTo(0, 0);
    }
  };
}
