"use strict";

(async () => {
  const p = new URLSearchParams(location.search);
  const domain = p.get("domain") || "this site";
  const reason = p.get("reason");
  const url = p.get("url");
  const settings = await getSettings();

  document.getElementById("title").textContent = `${domain} is blocked`;
  const reasons = {
    block: "You chose to block this site.",
    schedule: "You chose to block this site at this time of day.",
    limit: `You've used your ${p.get("limit")} minutes on ${p.get("rule") || domain} for today.`,
    focus: `Focus mode is on until ${new Date(Number(p.get("until"))).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`,
  };
  document.getElementById("reason").textContent = reasons[reason] || "";

  const today = (await getDays([dayKey()]))[dayKey()];
  let wasted = 0;
  for (const [d, v] of Object.entries(today)) if (isDistracting(d, settings)) wasted += v.t;
  if (wasted > 0) document.getElementById("today").textContent = `You've already spent ${fmtDuration(wasted)} on distracting sites today.`;

  document.getElementById("back").onclick = async () => {
    const tab = await browser.tabs.getCurrent();
    browser.tabs.remove(tab.id);
  };

  // "Let me in" is deliberately slow: a short wait gives the impulse time to pass.
  const btn = document.getElementById("snooze");
  if (reason === "focus") { btn.hidden = true; return; }
  let left = settings.snoozeDelaySeconds;
  const label = `Let me in for ${settings.snoozeMinutes} min`;
  const tick = () => {
    if (left > 0) {
      btn.textContent = `${label} (${left}s)`;
      left--;
      setTimeout(tick, 1000);
    } else {
      btn.textContent = label;
      btn.disabled = false;
    }
  };
  tick();
  btn.onclick = async () => {
    await browser.runtime.sendMessage({ type: "snooze", domain });
    if (url) location.replace(url);
  };
})();
