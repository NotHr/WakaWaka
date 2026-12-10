# WakaWaka

A Firefox extension that tracks where your browsing time goes (like WakaTime, but for websites), shows how much of it went to distractions, and blocks sites when you ask it to.

**[Add to Firefox](https://addons.mozilla.org/en-US/firefox/addon/wakawaka/)**

## Features

- **Time tracking**: counts time on the active tab only while Firefox is focused and you're not idle. If a tab is playing audio (e.g. a YouTube video), it keeps counting while you're idle. Time is split by hour and by day.
- **Wasted-time view**: sites are grouped into categories (social, video, news, shopping…). Time in the categories you mark as "distracting" counts as wasted. You can recategorize any site from the dashboard.
- **Popup**: today's total vs. distracted time, top sites, and one-click "block this site" or "set a daily limit" for the current tab.
- **Dashboard**: today / yesterday / 7 / 30 days, a chart by hour or by day, a category breakdown, your biggest time sinks, and every site.
- **Blocking**:
  - block a site completely, or only on certain days and hours (overnight ranges work)
  - set a daily time limit per site
  - **focus mode**: blocks every distracting site for 25 minutes to 4 hours
  - the blocked page has a "let me in for 5 min" button that unlocks after a short wait, so impulse visits get a pause first. It isn't offered during focus mode.
- **Private**: all data stays in `browser.storage.local`. Settings can export it to JSON and import it again.

## Install

Get it from [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/wakawaka/). Requires Firefox 142+.

## Run from source

```sh
# temporary install
about:debugging#/runtime/this-firefox → "Load Temporary Add-on…" → pick manifest.json

# or with web-ext
web-ext run
web-ext lint
```

## Layout

| File | Purpose |
|---|---|
| `common.js` | shared helpers: categories, domain normalisation, storage, formatting |
| `background.js` | tracking (event-driven + 1-min alarm) and blocking (redirect on navigation) |
| `popup/` | toolbar popup |
| `dashboard/` | full stats page, blocking rules, settings (also the add-on's options page) |
| `blocked/` | page shown in place of a blocked site |

Storage: `d:YYYY-MM-DD → { domain: { t: seconds, h: { hour: seconds } } }`, plus `settings`, `rules`, and `favicons`.

## License

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).
