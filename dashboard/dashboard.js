"use strict";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
let range = "today";
let settings;

// ---------- navigation ----------
document.querySelectorAll(".tabs button").forEach((b) => {
  b.onclick = () => showView(b.dataset.view);
});
function showView(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.view === name)));
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== "view-" + name));
  location.hash = name;
  ({ overview: renderOverview, blocking: renderBlocking, settings: renderSettings })[name]();
}
document.querySelectorAll("#range button").forEach((b) => {
  b.onclick = () => {
    range = b.dataset.range;
    document.querySelectorAll("#range button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    renderOverview();
  };
});

function rangeDays() {
  if (range === "today") return [dayKey()];
  if (range === "yesterday") return [dayKey(Date.now() - 86400000)];
  return lastNDays(Number(range));
}

// ---------- tooltip ----------
const tip = document.getElementById("tooltip");
function showTip(e, title, rows) {
  tip.replaceChildren(el("div", { class: "t" }, title),
    ...rows.map(([color, label, value]) => el("div", { class: "r" },
      el("span", {}, color ? el("i", { style: `background:var(${color})` }) : null, label),
      el("span", { class: "num" }, value))));
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
  tip.style.left = x + "px";
  tip.style.top = y + "px";
}
function hideTip() { tip.hidden = true; }

// ---------- overview ----------
async function renderOverview() {
  await browser.runtime.sendMessage({ type: "flush" }).catch(() => {});
  settings = await getSettings();
  const days = rangeDays();
  const data = await getDays(days);
  const favs = await getFavicons();

  // Aggregate
  const sites = {};
  const perDay = days.map((d) => ({ day: d, w: 0, p: 0 }));
  const perHour = Array.from({ length: 24 }, (_, h) => ({ h, w: 0, p: 0 }));
  days.forEach((day, i) => {
    for (const [domain, v] of Object.entries(data[day])) {
      const waste = isDistracting(domain, settings);
      sites[domain] = (sites[domain] || 0) + v.t;
      perDay[i][waste ? "w" : "p"] += v.t;
      for (const [h, s] of Object.entries(v.h || {})) perHour[h][waste ? "w" : "p"] += s;
    }
  });
  const list = Object.entries(sites).map(([domain, t]) => ({
    domain, t, cat: categoryOf(domain, settings), waste: isDistracting(domain, settings),
  })).sort((a, b) => b.t - a.t);
  const total = list.reduce((s, x) => s + x.t, 0);
  const wasted = list.filter((x) => x.waste).reduce((s, x) => s + x.t, 0);
  const activeDays = perDay.filter((d) => d.w + d.p > 0).length || 1;
  const topSink = list.find((x) => x.waste);

  document.getElementById("range-label").textContent =
    days.length === 1 ? new Date(days[0] + "T12:00").toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })
      : `${fmtDate(days[0])} – ${fmtDate(days[days.length - 1])}`;

  // Stat tiles
  const stats = document.getElementById("stats");
  stats.replaceChildren(
    stat("Total browsing", fmtDuration(total), `${list.length} sites`),
    stat("Wasted on distractions", fmtDuration(wasted), total ? `${Math.round((wasted / total) * 100)}% of your time` : "—", "waste"),
    days.length > 1
      ? stat("Daily average", fmtDuration(total / activeDays), `${fmtDuration(wasted / activeDays)} distracted per day`)
      : stat("Focused time", fmtDuration(total - wasted), "everything not distracting"),
    stat("Biggest time sink", topSink ? topSink.domain : "—", topSink ? `${fmtDuration(topSink.t)} · ${CATEGORIES[topSink.cat]}` : "nothing yet"),
  );

  // Column chart
  if (days.length === 1) {
    document.getElementById("chart-title").textContent = "Time by hour";
    drawColumns(perHour.map((x) => ({
      label: x.h % 3 === 0 ? `${x.h}:00` : "",
      title: `${x.h}:00 – ${x.h + 1}:00`, w: x.w, p: x.p,
    })));
  } else {
    document.getElementById("chart-title").textContent = "Time by day";
    drawColumns(perDay.map((x, i) => {
      const d = new Date(x.day + "T12:00");
      const every = days.length > 10 ? 5 : 1;
      return {
        label: (days.length - 1 - i) % every === 0 ? (days.length > 10 ? fmtDate(x.day) : DAY_NAMES[d.getDay()]) : "",
        title: d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }), w: x.w, p: x.p,
      };
    }));
  }

  // Categories
  const cats = {};
  for (const s of list) cats[s.cat] = (cats[s.cat] || 0) + s.t;
  const catList = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  barList(document.getElementById("categories"), catList.map(([c, t]) => ({
    label: el("span", {}, CATEGORIES[c]), t, waste: settings.distracting.includes(c), total,
  })), "No browsing tracked in this range.");

  // Sinks
  barList(document.getElementById("sinks"), list.filter((s) => s.waste).slice(0, 8).map((s) => ({
    label: [favicon(s.domain, favs), el("span", {}, s.domain)], t: s.t, waste: true, total,
  })), "No distracting sites in this range. Nice.");

  // Table
  const tbody = document.getElementById("sites");
  tbody.replaceChildren();
  const rules = await getRules();
  const max = list[0] ? list[0].t : 1;
  for (const s of list.slice(0, 100)) {
    const sel = el("select", { "aria-label": `Category for ${s.domain}` },
      Object.entries(CATEGORIES).map(([k, v]) => el("option", { value: k, selected: k === s.cat }, v)));
    sel.onchange = async () => {
      const overrides = { ...settings.categoryOverrides, [s.domain]: sel.value };
      await saveSettings({ categoryOverrides: overrides });
      renderOverview();
    };
    const rule = rules.find((r) => domainMatches(s.domain, r.domain));
    tbody.append(el("tr", {},
      el("td", { class: "site" }, favicon(s.domain, favs), el("span", {}, s.domain)),
      el("td", {}, sel),
      el("td", { class: "r" }, fmtDuration(s.t)),
      el("td", { class: "share" }, el("div", { class: "bar-track" },
        el("div", { class: "bar-fill" + (s.waste ? " waste" : ""), style: `width:${(s.t / max) * 100}%` }))),
      el("td", { class: "acts" }, rule
        ? el("span", { class: "pill" }, rule.type === "limit" ? `limit ${rule.limitMinutes}m` : "blocked")
        : el("button", { onclick: () => prefillRule(s.domain) }, "Limit / block"))));
  }
  if (!list.length) tbody.append(el("tr", {}, el("td", { colspan: 5, class: "empty" }, "Nothing tracked in this range yet.")));
}

function fmtDate(day) {
  return new Date(day + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
function stat(label, value, sub, cls = "") {
  return el("div", { class: "card stat " + cls },
    el("div", { class: "label" }, label), el("div", { class: "value" }, value), el("div", { class: "sub" }, sub));
}
function barList(root, items, emptyText) {
  root.replaceChildren();
  if (!items.length) return root.append(el("div", { class: "empty" }, emptyText));
  const max = Math.max(...items.map((i) => i.t));
  for (const i of items) {
    root.append(el("div", { class: "bar-row" },
      el("div", { class: "label" }, i.label),
      el("div", { class: "value" }, `${fmtDuration(i.t)} · ${Math.round((i.t / i.total) * 100)}%`),
      el("div", { class: "bar-track" }, el("div", { class: "bar-fill" + (i.waste ? " waste" : ""), style: `width:${(i.t / max) * 100}%` }))));
  }
}

function niceMax(sec) {
  const steps = [300, 900, 1800, 3600, 7200, 10800, 14400, 21600, 28800, 43200, 86400];
  return steps.find((s) => s >= sec) || Math.ceil(sec / 3600) * 3600;
}
function drawColumns(cols) {
  const root = document.getElementById("chart");
  root.replaceChildren();
  const max = niceMax(Math.max(60, ...cols.map((c) => c.w + c.p)));
  const yAxis = el("div", { class: "y-axis" });
  const plot = el("div", { class: "plot" });
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    yAxis.append(el("span", { style: `bottom:${frac * 100}%` }, i === 0 ? "0" : fmtDuration(max * frac)));
    if (i > 0) plot.append(el("div", { class: "gridline", style: `bottom:${frac * 100}%` }));
  }
  const colsEl = el("div", { class: "cols" });
  for (const c of cols) {
    const col = el("div", { class: "col" });
    if (c.w > 0) col.append(el("div", { class: "seg-w", style: `height:${(c.w / max) * 100}%` }));
    if (c.p > 0) col.append(el("div", { class: "seg-p", style: `height:${(c.p / max) * 100}%` }));
    // Distracting sits at the base so it's always comparable across columns.
    col.append(...[...col.children].reverse());
    col.addEventListener("mousemove", (e) => showTip(e, c.title, [
      ["--waste", "Distracting", fmtDuration(c.w)],
      ["--accent", "Everything else", fmtDuration(c.p)],
      [null, "Total", fmtDuration(c.w + c.p)],
    ]));
    col.addEventListener("mouseleave", hideTip);
    colsEl.append(col);
  }
  plot.append(colsEl);
  const xAxis = el("div", { class: "x-axis" }, cols.map((c) => el("span", {}, c.label)));
  root.append(yAxis, plot, el("div"), xAxis);
  plot.style.height = "200px";
}

// ---------- blocking ----------
const form = document.getElementById("rule-form");
const scheduleBox = form.querySelector(".schedule");
const daysBox = document.getElementById("days");
DAY_NAMES.forEach((name, i) => {
  const b = el("button", { type: "button", "aria-pressed": String(i >= 1 && i <= 5), "data-day": i }, name);
  b.onclick = () => b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
  daysBox.append(b);
});
form.useSchedule.onchange = () => (scheduleBox.hidden = !form.useSchedule.checked);
form.type.onchange = () => (form.querySelector(".limit-only").hidden = form.type.value !== "limit");

form.onsubmit = async (e) => {
  e.preventDefault();
  const domain = normalizeDomain(form.domain.value);
  if (!domain) return;
  const rule = {
    id: crypto.randomUUID(), domain, type: form.type.value, enabled: true,
    limitMinutes: form.type.value === "limit" ? Math.max(1, Number(form.limitMinutes.value) || 30) : undefined,
    schedule: form.useSchedule.checked ? {
      days: [...daysBox.querySelectorAll('[aria-pressed="true"]')].map((b) => Number(b.dataset.day)),
      start: form.start.value || "00:00", end: form.end.value || "23:59",
    } : null,
  };
  const rules = (await getRules()).filter((r) => !(r.domain === domain && r.type === rule.type));
  rules.push(rule);
  await saveRules(rules);
  form.domain.value = "";
  renderBlocking();
};

function prefillRule(domain) {
  showView("blocking");
  form.domain.value = domain;
  form.domain.focus();
}

async function renderBlocking() {
  settings = await getSettings();
  const rules = await getRules();
  const today = (await getDays([dayKey()]))[dayKey()];
  const root = document.getElementById("rules");
  root.replaceChildren();
  if (!rules.length) root.append(el("div", { class: "empty" }, "No rules yet. Add one above, or use “Limit / block” on the Overview."));
  for (const r of rules) {
    let used = 0;
    for (const [d, v] of Object.entries(today)) if (domainMatches(d, r.domain)) used += v.t;
    const desc = r.type === "limit" ? `Max ${r.limitMinutes} min per day` : "Always blocked";
    const when = r.schedule
      ? ` · ${r.schedule.days.length === 7 ? "every day" : r.schedule.days.map((d) => DAY_NAMES[d]).join(", ")} ${r.schedule.start}–${r.schedule.end}`
      : "";
    const toggle = el("input", { type: "checkbox", checked: r.enabled, "aria-label": `Enable rule for ${r.domain}` });
    toggle.onchange = async () => {
      const rs = await getRules();
      rs.find((x) => x.id === r.id).enabled = toggle.checked;
      await saveRules(rs);
      renderBlocking();
    };
    root.append(el("div", { class: "rule" + (r.enabled ? "" : " disabled") },
      toggle,
      el("div", { class: "what" }, el("strong", {}, r.domain), el("span", { class: "muted" }, desc + when)),
      r.type === "limit" ? el("div", { class: "usage" },
        el("div", { class: "muted num", style: "font-size:12px" }, `${fmtDuration(used)} of ${r.limitMinutes}m today`),
        el("div", { class: "bar-track" }, el("div", { class: "bar-fill waste", style: `width:${Math.min(100, (used / (r.limitMinutes * 60)) * 100)}%` })))
        : null,
      el("button", { class: "danger", onclick: async () => {
        await saveRules((await getRules()).filter((x) => x.id !== r.id));
        renderBlocking();
      } }, "Remove")));
  }
  renderFocusCard();
}

function renderFocusCard() {
  const card = document.getElementById("focus-card");
  card.replaceChildren();
  const active = settings.focus.until > Date.now();
  const cats = settings.distracting.map((c) => CATEGORIES[c]).join(", ");
  if (active) {
    card.append(
      el("div", {}, el("h2", {}, "Focus mode is on"),
        el("div", { class: "muted" }, `Until ${new Date(settings.focus.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · blocking ${cats}`)),
      el("button", { onclick: async () => { await browser.runtime.sendMessage({ type: "focus", minutes: 0 }); renderBlocking(); } }, "Stop focus mode"));
  } else {
    const sel = el("select", {}, [25, 50, 90, 120, 240].map((m) => el("option", { value: m }, m < 60 ? `${m} minutes` : `${m / 60} hours`)));
    card.append(
      el("div", {}, el("h2", {}, "Focus mode"), el("div", { class: "muted" }, `Blocks every distracting site (${cats}) for a while.`)),
      el("div", { class: "row" }, sel, el("button", { class: "primary", onclick: async () => {
        await browser.runtime.sendMessage({ type: "focus", minutes: Number(sel.value) });
        renderBlocking();
      } }, "Start")));
  }
}

// ---------- settings ----------
async function renderSettings() {
  settings = await getSettings();
  const $ = (id) => document.getElementById(id);
  $("idle").value = settings.idleSeconds;
  $("audible").checked = settings.countAudibleWhenIdle;
  $("excluded").value = settings.excluded.join("\n");
  $("snooze").value = settings.snoozeMinutes;
  $("snooze-delay").value = settings.snoozeDelaySeconds;
  const cats = $("distracting");
  cats.replaceChildren(...Object.entries(CATEGORIES).map(([k, v]) => {
    const cb = el("input", { type: "checkbox", value: k, checked: settings.distracting.includes(k) });
    cb.onchange = () => save({ distracting: [...cats.querySelectorAll("input:checked")].map((x) => x.value) });
    return el("label", {}, cb, v);
  }));
}
async function save(patch) {
  settings = await saveSettings(patch);
  const s = document.getElementById("saved");
  s.textContent = "Saved.";
  setTimeout(() => (s.textContent = ""), 1500);
}
document.getElementById("idle").onchange = (e) => save({ idleSeconds: Math.max(15, Number(e.target.value) || 120) });
document.getElementById("audible").onchange = (e) => save({ countAudibleWhenIdle: e.target.checked });
document.getElementById("excluded").onchange = (e) =>
  save({ excluded: e.target.value.split("\n").map(normalizeDomain).filter(Boolean) });
document.getElementById("snooze").onchange = (e) => save({ snoozeMinutes: Math.max(1, Number(e.target.value) || 5) });
document.getElementById("snooze-delay").onchange = (e) => save({ snoozeDelaySeconds: Math.max(0, Number(e.target.value) || 0) });

document.getElementById("export").onclick = async () => {
  const all = await browser.storage.local.get(null);
  delete all.favicons;
  const blob = new Blob([JSON.stringify(all, null, 2)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `wakawaka-${dayKey()}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
};
document.getElementById("import").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const clean = {};
    for (const [k, v] of Object.entries(data)) if (k.startsWith("d:") || k === "settings" || k === "rules") clean[k] = v;
    await browser.storage.local.set(clean);
    save({});
    alert(`Imported ${Object.keys(clean).filter((k) => k.startsWith("d:")).length} days of data.`);
  } catch (err) {
    alert("That file couldn't be imported: " + err.message);
  }
  e.target.value = "";
};
document.getElementById("clear").onclick = async () => {
  if (!confirm("Delete all tracked time? Your rules and settings are kept. This can't be undone.")) return;
  const all = await browser.storage.local.get(null);
  await browser.storage.local.remove(Object.keys(all).filter((k) => k.startsWith("d:")));
  await browser.storage.session.set({ current: null });
  save({});
};

// ---------- boot ----------
showView((location.hash.slice(1) in { overview: 1, blocking: 1, settings: 1 }) ? location.hash.slice(1) : "overview");
setInterval(() => { if (!document.hidden && !document.getElementById("view-overview").hidden) renderOverview(); }, 60000);
