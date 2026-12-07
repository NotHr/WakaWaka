// Shared helpers used by the background script and every extension page.
"use strict";

const CATEGORIES = {
  social: "Social media",
  video: "Video",
  entertainment: "Entertainment",
  news: "News",
  shopping: "Shopping",
  games: "Games",
  productive: "Productive",
  other: "Other",
};

// Built-in domain → category map. Users can override per domain in settings.
const DEFAULT_CATEGORY_MAP = {
  "facebook.com": "social", "instagram.com": "social", "twitter.com": "social",
  "x.com": "social", "reddit.com": "social", "tiktok.com": "social",
  "linkedin.com": "social", "snapchat.com": "social", "pinterest.com": "social",
  "tumblr.com": "social", "threads.net": "social", "bsky.app": "social",
  "mastodon.social": "social", "discord.com": "social", "quora.com": "social",
  "9gag.com": "social", "web.whatsapp.com": "social", "telegram.org": "social",
  "youtube.com": "video", "twitch.tv": "video", "netflix.com": "video",
  "primevideo.com": "video", "hotstar.com": "video", "disneyplus.com": "video",
  "vimeo.com": "video", "dailymotion.com": "video", "hulu.com": "video",
  "kick.com": "video", "crunchyroll.com": "video", "max.com": "video",
  "spotify.com": "entertainment", "imdb.com": "entertainment",
  "9anime.to": "entertainment", "imgur.com": "entertainment",
  "news.ycombinator.com": "news", "cnn.com": "news", "bbc.com": "news",
  "bbc.co.uk": "news", "nytimes.com": "news", "theguardian.com": "news",
  "timesofindia.indiatimes.com": "news", "ndtv.com": "news", "medium.com": "news",
  "amazon.com": "shopping", "amazon.in": "shopping", "flipkart.com": "shopping",
  "ebay.com": "shopping", "aliexpress.com": "shopping", "myntra.com": "shopping",
  "steampowered.com": "games", "store.steampowered.com": "games",
  "chess.com": "games", "lichess.org": "games", "roblox.com": "games",
  "github.com": "productive", "gitlab.com": "productive",
  "stackoverflow.com": "productive", "developer.mozilla.org": "productive",
  "docs.google.com": "productive", "notion.so": "productive",
  "claude.ai": "productive", "chatgpt.com": "productive",
  "localhost": "productive", "figma.com": "productive", "linear.app": "productive",
};

const DEFAULT_SETTINGS = {
  idleSeconds: 120,            // stop counting after this much inactivity…
  countAudibleWhenIdle: true,  // …unless the tab is playing audio (videos)
  distracting: ["social", "video", "entertainment", "news", "shopping", "games"],
  categoryOverrides: {},       // domain -> category
  excluded: [],                // domains never tracked
  focus: { until: 0, categories: null }, // focus mode; null = use `distracting`
  snoozeMinutes: 5,
  snoozeDelaySeconds: 15,
};

// ---------- dates ----------
function pad(n) { return String(n).padStart(2, "0"); }
function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function storageKeyForDay(day) { return "d:" + day; }
function lastNDays(n, end = Date.now()) {
  const out = [];
  const d = new Date(end);
  d.setHours(12, 0, 0, 0); // avoid DST edge cases
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d);
    x.setDate(d.getDate() - i);
    out.push(dayKey(x.getTime()));
  }
  return out;
}

// ---------- domains ----------
function domainFromUrl(url) {
  if (!url) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return normalizeDomain(u.hostname);
}
function normalizeDomain(host) {
  host = (host || "").trim().toLowerCase();
  host = host.replace(/^[a-z]+:\/\//, "").split("/")[0].split(":")[0];
  return host.replace(/^(www\d?|m|mobile)\./, "");
}
function domainMatches(domain, ruleDomain) {
  return domain === ruleDomain || domain.endsWith("." + ruleDomain);
}
function categoryOf(domain, settings) {
  const overrides = (settings && settings.categoryOverrides) || {};
  // Walk up the domain: music.youtube.com -> youtube.com -> com
  let d = domain;
  while (d) {
    if (overrides[d]) return overrides[d];
    if (DEFAULT_CATEGORY_MAP[d]) return DEFAULT_CATEGORY_MAP[d];
    const i = d.indexOf(".");
    if (i < 0) break;
    d = d.slice(i + 1);
  }
  return "other";
}
function isDistracting(domain, settings) {
  return settings.distracting.includes(categoryOf(domain, settings));
}

// ---------- storage ----------
async function getSettings() {
  const { settings } = await browser.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings || {}), focus: { ...DEFAULT_SETTINGS.focus, ...((settings && settings.focus) || {}) } };
}
async function saveSettings(patch) {
  const s = await getSettings();
  const next = { ...s, ...patch };
  await browser.storage.local.set({ settings: next });
  return next;
}
async function getRules() {
  const { rules } = await browser.storage.local.get("rules");
  return rules || [];
}
async function saveRules(rules) {
  await browser.storage.local.set({ rules });
}
// Returns { "YYYY-MM-DD": { domain: { t: seconds, h: { hour: seconds } } } }
async function getDays(days) {
  const keys = days.map(storageKeyForDay);
  const res = await browser.storage.local.get(keys);
  const out = {};
  for (const day of days) out[day] = res[storageKeyForDay(day)] || {};
  return out;
}

// ---------- formatting ----------
function fmtDuration(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return sec + "s";
  const m = Math.floor(sec / 60);
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}h ${rm}m` : `${h}h`;
}
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

async function getFavicons() {
  const { favicons } = await browser.storage.local.get("favicons");
  return favicons || {};
}
// <img> with the cached favicon, or a lettered placeholder.
function favicon(domain, favs) {
  const src = favs[domain];
  const fallback = () => el("span", { class: "favicon favicon-letter", "aria-hidden": "true" }, domain[0].toUpperCase());
  if (!src) return fallback();
  const img = el("img", { class: "favicon", src, alt: "" });
  img.addEventListener("error", () => img.replaceWith(fallback()));
  return img;
}
