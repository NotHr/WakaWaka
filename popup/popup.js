"use strict";

async function render() {
  // Ask the background to flush the open segment so numbers are up to date.
  await browser.runtime.sendMessage({ type: "flush" }).catch(() => {});
  const settings = await getSettings();
  const today = dayKey();
  const data = (await getDays([today]))[today];

  const sites = Object.entries(data).map(([d, v]) => ({ domain: d, t: v.t, waste: isDistracting(d, settings) }))
    .sort((a, b) => b.t - a.t);
  const total = sites.reduce((s, x) => s + x.t, 0);
  const wasted = sites.filter((x) => x.waste).reduce((s, x) => s + x.t, 0);

  document.getElementById("total").textContent = fmtDuration(total);
  document.getElementById("wasted").textContent = fmtDuration(wasted);
  document.getElementById("wasted-label").textContent =
    total ? `on distractions (${Math.round((wasted / total) * 100)}%)` : "on distractions";
  const split = document.getElementById("split");
  split.querySelector(".w").style.flex = String(wasted || 0);
  split.querySelector(".p").style.flex = String(total - wasted || (total ? 0 : 1));

  // Top sites
  const top = document.getElementById("top");
  top.replaceChildren();
  const max = sites[0] ? sites[0].t : 1;
  const favs = await getFavicons();
  for (const s of sites.slice(0, 6)) {
    top.append(el("div", { class: "bar-row" },
      el("div", { class: "label" },
        favicon(s.domain, favs),
        el("span", {}, s.domain)),
      el("div", { class: "value" }, fmtDuration(s.t)),
      el("div", { class: "bar-track" },
        el("div", { class: "bar-fill" + (s.waste ? " waste" : ""), style: `width:${(s.t / max) * 100}%` }))));
  }
  if (!sites.length) top.append(el("div", { class: "muted" }, "Nothing tracked yet today."));

  // Current tab
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const domain = tab && domainFromUrl(tab.url);
  const cur = document.getElementById("current");
  cur.hidden = !domain;
  if (domain) {
    const cat = categoryOf(domain, settings);
    document.getElementById("cur-domain").textContent = domain;
    document.getElementById("cur-icon").replaceChildren(favicon(domain, { [domain]: tab.favIconUrl }));
    const pill = document.getElementById("cur-cat");
    pill.textContent = CATEGORIES[cat];
    pill.className = "pill" + (settings.distracting.includes(cat) ? " waste" : "");
    const secs = data[domain] ? data[domain].t : 0;
    const rules = await getRules();
    const rule = rules.find((r) => r.enabled && domainMatches(domain, r.domain));
    let line = `${fmtDuration(secs)} here today`;
    if (rule && rule.type === "limit") line += ` · limit ${rule.limitMinutes}m/day`;
    if (rule && rule.type === "block") line += " · blocked" + (rule.schedule ? " on schedule" : "");
    document.getElementById("cur-time").textContent = line;

    document.getElementById("cur-block").onclick = async () => {
      const rs = (await getRules()).filter((r) => r.domain !== domain);
      rs.push({ id: crypto.randomUUID(), domain, type: "block", enabled: true, schedule: null });
      await saveRules(rs);
      window.close();
    };
    const limitSel = document.getElementById("cur-limit");
    limitSel.onchange = async () => {
      if (!limitSel.value) return;
      const rs = (await getRules()).filter((r) => r.domain !== domain);
      rs.push({ id: crypto.randomUUID(), domain, type: "limit", limitMinutes: Number(limitSel.value), enabled: true, schedule: null });
      await saveRules(rs);
      render();
    };
  }

  renderFocus(settings);
}

function renderFocus(settings) {
  const box = document.getElementById("focus");
  box.replaceChildren();
  const active = settings.focus.until > Date.now();
  if (active) {
    const left = Math.ceil((settings.focus.until - Date.now()) / 60000);
    box.append(
      el("div", {}, el("strong", {}, "Focus mode on"), el("div", { class: "muted" }, `${left} min left · distractions blocked`)),
      el("button", { onclick: async () => { await browser.runtime.sendMessage({ type: "focus", minutes: 0 }); render(); } }, "Stop"));
  } else {
    const sel = el("select", {},
      [25, 50, 90, 180].map((m) => el("option", { value: m }, m < 60 ? `${m} min` : `${m / 60} h`)));
    box.append(
      el("div", {}, el("strong", {}, "Focus mode"), el("div", { class: "muted" }, "Block all distracting sites")),
      el("div", { class: "actions" }, sel,
        el("button", { class: "primary", onclick: async () => {
          await browser.runtime.sendMessage({ type: "focus", minutes: Number(sel.value) });
          render();
        } }, "Start")));
  }
}

document.getElementById("open-dashboard").onclick = () => {
  browser.tabs.create({ url: browser.runtime.getURL("dashboard/dashboard.html") });
  window.close();
};

render();
