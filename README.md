# FocusFlow

A productivity Chrome extension (Manifest V3) that combines a **native side-panel Pomodoro timer**, **site blocking**, and a **GitHub-style focus map** that grows every day you put in the work.

Click the toolbar icon and FocusFlow docks to the side of the browser, staying visible while you work. No accounts, no servers, no analytics. Everything lives in `chrome.storage.local`.

## Features

- **Native Chrome side panel** — the timer lives in the browser's own side panel, so it stays docked next to your tabs while you browse. No popup to reopen.
- **Pomodoro timer** — configurable focus and break lengths, start / pause / reset / skip, live badge countdown on the toolbar icon, desktop notifications when a phase ends.
- **Distraction blocking** — while a focus session is running, `linkedin.com`, `youtube.com`, `facebook.com`, `x.com`, `twitter.com` (and anything else you add) redirect to a calm “this one can wait” page. Blocking uses `declarativeNetRequest` rules, so it keeps working across tabs and page reloads.
- **Accurate daily progress** — focused time is accrued in real time, so ending a session early still saves the minutes you actually worked. Completed focus phases also count as a session.
- **Year-long focus map** — 53 weeks of squares coloured by how close you got to your daily goal, with streaks, best streak, active days, sessions, and total focus time. The panel map fits the width you give it; the dashboard shows the full year.
- **Popup-free workflow** — the panel keeps your current session visible; the dashboard tab holds settings, custom sites, and the full report.
- **Keyboard shortcut** — `Alt+Shift+P` starts or pauses a focus session anywhere in Chrome.
- **Custom sites** — add any domain in the dashboard. Chrome asks for host access only for the new sites you introduce.

## Install (unpacked)

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder.
4. Pin **FocusFlow** to the toolbar, click its icon, and the side panel opens. Press **Start focus**.

A ready-to-share package is included as `focusflow-1.1.0.zip` (unzip it first; Chrome loads the unpacked folder). Requires Chrome 116 or newer.

## How it works

1. Clicking the toolbar icon opens the **side panel** (`sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`). Pressing start creates a focus phase (default 25 minutes) and installs dynamic blocking rules for your site list.
2. The service worker keeps the timer state in `chrome.storage.local`, with `chrome.alarms` for phase completion and periodic accrual — so the timer survives panel closure and service-worker sleep.
3. Time is credited to the local calendar day as you go. Finishing a focus phase increments that day’s session count and queues up a break phase.
4. The map colours each day relative to your daily goal: 0%, 1–32%, 33–65%, 66–99%, 100%+.
5. Pausing, resetting, or ending a session immediately removes the blocking rules (unless “keep blocked during breaks” is enabled).

## Project structure

```
manifest.json        MV3 manifest (permissions, side panel, icons, options, commands)
background.js        Timer state machine, stats accrual, DNR blocking, alarms, badge, side panel setup
sidepanel.html/.css/.js  Native Chrome side panel: timer + auto-fitting heatmap + blocked sites
dashboard.html/.css/.js  Full-year heatmap, stats, settings, data reset, “open side panel”
blocked.html/.css/.js    Page shown instead of blocked sites
heatmap.js           Shared heatmap renderer + streak/total stats helpers
theme.css            Shared dark theme
icons/               Generated PNG icons
scripts/make-icons.py  Icon generator (no dependencies)
tests/background.test.js  Headless smoke test for the service worker
```

## Development

Regenerate icons:

```bash
python3 scripts/make-icons.py
```

Run the background smoke test (mocks the Chrome APIs, no browser needed):

```bash
node tests/background.test.js
```

## Permissions

- `storage` — save settings, timer state, and daily stats locally.
- `alarms` — phase completion and once-a-minute accrual while the service worker sleeps.
- `notifications` — optional end-of-phase notifications.
- `sidePanel` — show the timer in Chrome’s native side panel and open it from the toolbar icon.
- `declarativeNetRequest` / `declarativeNetRequestWithHostAccess` + host permissions — redirect blocked sites while a focus session runs.
- `optional_host_permissions` — lets the dashboard request access when you add a custom site.

## Notes / limitations

- Requires **Chrome 116+** for the side panel API (`sidePanel.open` / `setPanelBehavior`).
- Chrome does not let extensions block `chrome://` pages, the Chrome Web Store, or other extensions.
- A newly added custom domain needs host access before it can be blocked; the dashboard asks for it when you save.
- Stats are local to the Chrome profile. Uninstalling the extension deletes them.
- Accrual is bucketed by the local date at the moment time is credited; sessions that cross midnight credit the earlier portion to the starting day.
