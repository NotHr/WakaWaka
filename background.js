// WakaWaka background script: time tracking + blocking.
//
// Tracking model: at any moment at most one "segment" is open
// ({ domain, start }) in storage.session. Every browser event that could change
// what the user is looking at (tab switch, navigation, window focus, idle) calls
// refresh(), which closes the open segment — adding its time to the day's
// totals — and opens a new one if the user is actively on a website. An alarm
// calls refresh() every minute so totals stay fresh and limits are enforced
// even when nothing else happens.
"use strict";

const TICK_ALARM = "wakawaka-tick";
const MAX_SEGMENT_MS = 3 * 60 * 1000; // longer gaps mean sleep/suspend; don't count them
const BLOCK_PAGE = browser.runtime.getURL("blocked/blocked.html");

// Serialise all storage mutations so concurrent events can't lose time.
let queue = Promise.resolve();
function serial(fn) {
  const p = queue.then(fn, fn);
  queue = p.catch((e) => console.error("[wakawaka]", e));
  return p;
}

// ---------- recording time ----------
async function addTime(domain, start, end) {
  if (end - start > MAX_SEGMENT_MS) end = start + 60 * 1000;
  if (end <= start) return;
  // Split the segment on hour boundaries so the hourly breakdown is accurate.
  const updates = {};
  let t = start;
  while (t < end) {
    const d = new Date(t);
    const nextHour = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
    const sliceEnd = Math.min(end, nextHour);
    const key = storageKeyForDay(dayKey(t));
    if (!updates[key]) {
      updates[key] = (await browser.storage.local.get(key))[key] || {};
    }
    const site = (updates[key][domain] ||= { t: 0, h: {} });
    const secs = (sliceEnd - t) / 1000;
    site.t += secs;
    site.h[d.getHours()] = (site.h[d.getHours()] || 0) + secs;
    t = sliceEnd;
  }
  await browser.storage.local.set(updates);
}

async function currentTarget(settings) {
  const win = await browser.windows.getLastFocused().catch(() => null);
  if (!win || !win.focused) return null;
  const [tab] = await browser.tabs.query({ active: true, windowId: win.id });
  if (!tab) return null;
  const domain = domainFromUrl(tab.url);
  if (!domain) return null;
  if (settings.excluded.some((x) => domainMatches(domain, x))) return null;
  const state = await browser.idle.queryState(settings.idleSeconds);
  if (state === "locked") return null;
  if (state === "idle" && !(settings.countAudibleWhenIdle && tab.audible)) return null;
  return { domain, tab };
}

function refresh() {
  return serial(async () => {
    const now = Date.now();
    const settings = await getSettings();
    const { current } = await browser.storage.session.get("current");
    if (current) await addTime(current.domain, current.start, now);

    const target = await currentTarget(settings);
    await browser.storage.session.set({
      current: target ? { domain: target.domain, start: now } : null,
    });
    if (target) {
      await rememberFavicon(target.domain, target.tab.favIconUrl);
      await enforce(target.tab, settings);
    }
  });
}

// Cache each site's own favicon so pages can show it without third-party requests.
async function rememberFavicon(domain, url) {
  if (!url || url.length > 20000) return;
  const { favicons = {} } = await browser.storage.local.get("favicons");
  if (favicons[domain] === url) return;
  favicons[domain] = url;
  await browser.storage.local.set({ favicons });
}

// ---------- blocking ----------
function inSchedule(schedule, now = new Date()) {
  if (!schedule) return true;
  if (schedule.days && !schedule.days.includes(now.getDay())) return false;
  const mins = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = schedule.start.split(":").map(Number);
  const [eh, em] = schedule.end.split(":").map(Number);
  const s = sh * 60 + sm, e = eh * 60 + em;
  return s <= e ? mins >= s && mins < e : mins >= s || mins < e; // supports overnight
}

async function todaySecondsFor(ruleDomain) {
  const key = storageKeyForDay(dayKey());
  const day = (await browser.storage.local.get(key))[key] || {};
  let total = 0;
  for (const [d, v] of Object.entries(day)) if (domainMatches(d, ruleDomain)) total += v.t;
  return total;
}

// Returns null if allowed, or { reason, rule? } if the domain should be blocked.
async function blockReason(domain, settings) {
  const { snoozes = {} } = await browser.storage.session.get("snoozes");
  const now = Date.now();
  for (const [d, until] of Object.entries(snoozes)) {
    if (until > now && domainMatches(domain, d)) return null;
  }

  if (settings.focus.until > now) {
    const cats = settings.focus.categories || settings.distracting;
    if (cats.includes(categoryOf(domain, settings))) {
      return { reason: "focus", until: settings.focus.until };
    }
  }

  const rules = await getRules();
  for (const rule of rules) {
    if (!rule.enabled || !domainMatches(domain, rule.domain)) continue;
    if (rule.type === "block" && inSchedule(rule.schedule)) {
      return { reason: rule.schedule ? "schedule" : "block", rule };
    }
    if (rule.type === "limit" && inSchedule(rule.schedule)) {
      const used = await todaySecondsFor(rule.domain);
      if (used >= rule.limitMinutes * 60) return { reason: "limit", rule, used };
    }
  }
  return null;
}

async function enforce(tab, settings) {
  const domain = domainFromUrl(tab.url);
  if (!domain) return;
  const why = await blockReason(domain, settings || (await getSettings()));
  if (!why) return;
  const params = new URLSearchParams({
    domain,
    reason: why.reason,
    url: tab.url,
    rule: why.rule ? why.rule.domain : "",
    limit: why.rule && why.rule.limitMinutes ? why.rule.limitMinutes : "",
    until: why.until || "",
  });
  await browser.tabs.update(tab.id, { url: `${BLOCK_PAGE}?${params}` });
}

// Re-check every open tab (after rules change or focus mode starts).
async function enforceAll() {
  const settings = await getSettings();
  for (const tab of await browser.tabs.query({})) {
    if (domainFromUrl(tab.url)) await enforce(tab, settings).catch(() => {});
  }
}

// ---------- events ----------
browser.webNavigation.onBeforeNavigate.addListener(async (details) => {
  if (details.frameId !== 0) return;
  const domain = domainFromUrl(details.url);
  if (!domain) return;
  const settings = await getSettings();
  if (await blockReason(domain, settings)) {
    await enforce({ id: details.tabId, url: details.url }, settings);
  }
});

browser.tabs.onActivated.addListener(refresh);
browser.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (tab.active && (change.url || change.audible !== undefined || change.status === "complete")) refresh();
});
browser.tabs.onRemoved.addListener(refresh);
browser.windows.onFocusChanged.addListener(refresh);
browser.idle.onStateChanged.addListener(refresh);
browser.alarms.onAlarm.addListener((a) => { if (a.name === TICK_ALARM) refresh(); });

async function setup() {
  const settings = await getSettings();
  browser.idle.setDetectionInterval(Math.max(15, settings.idleSeconds));
  const existing = await browser.alarms.get(TICK_ALARM);
  if (!existing) browser.alarms.create(TICK_ALARM, { periodInMinutes: 1 });
  refresh();
}
browser.runtime.onInstalled.addListener(setup);
browser.runtime.onStartup.addListener(setup);
setup();

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.settings) {
    const s = changes.settings.newValue || {};
    if (s.idleSeconds) browser.idle.setDetectionInterval(Math.max(15, s.idleSeconds));
  }
  if (changes.rules || changes.settings) enforceAll();
});

// Messages from extension pages.
browser.runtime.onMessage.addListener(async (msg) => {
  switch (msg && msg.type) {
    case "flush":
      await refresh();
      return browser.storage.session.get("current");
    case "snooze": {
      const settings = await getSettings();
      const { snoozes = {} } = await browser.storage.session.get("snoozes");
      snoozes[msg.domain] = Date.now() + settings.snoozeMinutes * 60 * 1000;
      await browser.storage.session.set({ snoozes });
      return true;
    }
    case "focus": {
      const until = msg.minutes ? Date.now() + msg.minutes * 60 * 1000 : 0;
      const s = await getSettings();
      await saveSettings({ focus: { ...s.focus, until } });
      return until;
    }
  }
});
