/* FocusFlow — background service worker
 * Owns the timer state machine, stats accrual, blocking rules, alarms and badge.
 */

const DEFAULT_SETTINGS = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  dailyGoalMinutes: 120,
  blockDuringBreak: false,
  notifyOnComplete: true,
  sites: ['linkedin.com', 'youtube.com', 'facebook.com', 'x.com', 'twitter.com'],
};

const RULE_ID_START = 5000;
const RULE_ID_SPAN = 200;

/* ---------- tiny async mutex so multi-step state changes never interleave ---------- */
let mutex = Promise.resolve();
function withLock(task) {
  const result = mutex.then(task, task);
  mutex = result.then(() => {}, () => {});
  return result;
}

/* ---------- helpers ---------- */
function dayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function ensureDay(stats, key) {
  if (!stats.days) stats.days = {};
  if (!stats.days[key]) stats.days[key] = { focusMs: 0, sessions: 0 };
  return stats.days[key];
}

function idleTimer(settings) {
  const dur = Math.max(1, Number(settings.focusMinutes) || 25) * 60000;
  return {
    phase: 'idle',
    running: false,
    durationMs: dur,
    remainingMs: dur,
    endTimestamp: 0,
    lastAccrual: 0,
  };
}

function normalizeSite(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#]/)[0]
    .replace(/\.+$/, '');
}

function normalizeSites(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const site = normalizeSite(raw);
    if (site && !out.includes(site)) out.push(site);
  }
  return out;
}

function isBlockingActive(settings, timer) {
  if (!timer.running) return false;
  return timer.phase === 'focus' || (timer.phase === 'break' && settings.blockDuringBreak);
}

/* ---------- state IO ---------- */
async function readState() {
  const data = await chrome.storage.local.get(['settings', 'timer', 'stats']);
  const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  settings.sites = normalizeSites(settings.sites && settings.sites.length ? settings.sites : DEFAULT_SETTINGS.sites);
  const timer = { ...idleTimer(settings), ...(data.timer || {}) };
  const stats = data.stats && data.stats.days ? data.stats : { days: {} };
  return { settings, timer, stats };
}

async function writeState(state) {
  await chrome.storage.local.set({ timer: state.timer, stats: state.stats });
}

/* ---------- stats accrual ---------- */
// Adds focused milliseconds from timer.lastAccrual up to `until` (capped at phase end).
function accrue(state, until, minDelta = 0) {
  const t = state.timer;
  if (t.phase !== 'focus' || !t.running) return 0;
  const start = t.lastAccrual || until;
  const end = Math.min(until, t.endTimestamp || until);
  const delta = Math.max(0, end - start);
  if (delta <= minDelta) return 0;
  ensureDay(state.stats, dayKey(new Date(end))).focusMs += delta;
  t.lastAccrual = end;
  return delta;
}

/* ---------- transitions ---------- */
function startTimer(state, now) {
  const t = state.timer;
  if (t.running) return;
  if (t.phase === 'idle' || !t.remainingMs) {
    t.phase = 'focus';
    t.durationMs = state.settings.focusMinutes * 60000;
    t.remainingMs = t.durationMs;
  }
  if (t.remainingMs <= 0) t.remainingMs = t.durationMs;
  t.endTimestamp = now + t.remainingMs;
  t.lastAccrual = now;
  t.running = true;
}

function pauseTimer(state, now) {
  const t = state.timer;
  if (!t.running) return;
  if (t.endTimestamp && now >= t.endTimestamp) {
    finishPhase(state, now);
    return;
  }
  accrue(state, now);
  t.remainingMs = Math.max(0, t.endTimestamp - now);
  t.running = false;
  t.endTimestamp = 0;
  t.lastAccrual = 0;
}

function finishPhase(state, now, { countSession = true } = {}) {
  const t = state.timer;
  const settings = state.settings;
  const from = t.phase;
  if (from === 'idle') return { from };

  if (from === 'focus') {
    accrue(state, now);
    if (countSession) {
      const stamp = Math.min(now, t.endTimestamp || now);
      ensureDay(state.stats, dayKey(new Date(stamp))).sessions += 1;
    }
    t.phase = 'break';
    t.durationMs = settings.shortBreakMinutes * 60000;
    t.remainingMs = t.durationMs;
  } else {
    t.phase = 'idle';
    t.durationMs = settings.focusMinutes * 60000;
    t.remainingMs = t.durationMs;
  }
  t.running = false;
  t.endTimestamp = 0;
  t.lastAccrual = 0;
  return { from };
}

function resetTimer(state, now) {
  const t = state.timer;
  if (t.running) accrue(state, now);
  const fresh = idleTimer(state.settings);
  Object.assign(t, fresh);
}

/* ---------- side effects ---------- */
async function updateBadge(state) {
  const { timer } = state;
  try {
    if (timer.running) {
      const rem = Math.max(0, timer.endTimestamp - Date.now());
      const mins = Math.max(1, Math.ceil(rem / 60000));
      await chrome.action.setBadgeText({ text: String(mins) });
      await chrome.action.setBadgeBackgroundColor({
        color: timer.phase === 'break' ? '#0369a1' : '#15803d',
      });
      await chrome.action.setTitle({
        title: `FocusFlow — ${timer.phase === 'break' ? 'break' : 'focusing'} · ${mins} min left`,
      });
    } else if (timer.phase === 'focus' || timer.phase === 'break') {
      await chrome.action.setBadgeText({ text: '⏸' });
      await chrome.action.setBadgeBackgroundColor({ color: '#475569' });
      await chrome.action.setTitle({ title: 'FocusFlow — paused' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setTitle({ title: 'FocusFlow' });
    }
  } catch (_) {
    /* badge not critical */
  }
}

async function syncAlarms(state) {
  const t = state.timer;
  await chrome.alarms.clear('tick');
  await chrome.alarms.clear('phaseEnd');
  if (!t.running) return;
  chrome.alarms.create('tick', { periodInMinutes: 1 });
  if (t.endTimestamp) {
    chrome.alarms.create('phaseEnd', { when: Math.max(Date.now() + 1000, t.endTimestamp) });
  }
}

async function syncBlocking(state) {
  try {
    const active = isBlockingActive(state.settings, state.timer);
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = existing
      .map((rule) => rule.id)
      .filter((id) => id >= RULE_ID_START && id < RULE_ID_START + RULE_ID_SPAN);

    const addRules = active
      ? state.settings.sites.slice(0, RULE_ID_SPAN).map((site, index) => ({
          id: RULE_ID_START + index,
          priority: 1,
          action: {
            type: 'redirect',
            redirect: { extensionPath: '/blocked.html' },
          },
          condition: {
            urlFilter: `||${site}^`,
            resourceTypes: ['main_frame'],
          },
        }))
      : [];

    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (err) {
    console.warn('FocusFlow: could not update blocking rules', err);
  }
}

async function applySideEffects(state) {
  await updateBadge(state);
  await syncAlarms(state);
  await syncBlocking(state);
}

function notifyFinished(from, state) {
  if (!state.settings.notifyOnComplete) return;
  try {
    if (from === 'focus') {
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: 'Focus session complete 🎉',
        message: `Nice work. Your ${state.settings.shortBreakMinutes}-minute break is ready.`,
        priority: 1,
      });
    } else if (from === 'break') {
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: 'Break finished',
        message: 'Ready for another focus round?',
        priority: 1,
      });
    }
  } catch (_) {
    /* notifications are optional */
  }
}

/* ---------- reconciliation ---------- */
// Completes expired phases / accrues pending time. Safe to call any time.
async function ensureFresh() {
  return withLock(async () => {
    const state = await readState();
    const now = Date.now();
    let changed = false;

    if (state.timer.running) {
      if (state.timer.endTimestamp && now >= state.timer.endTimestamp) {
        const { from } = finishPhase(state, now);
        changed = true;
        notifyFinished(from, state);
      } else {
        const delta = accrue(state, now, 1000);
        if (delta > 0) changed = true;
      }
    } else if (state.timer.phase === 'idle') {
      const dur = state.settings.focusMinutes * 60000;
      if (state.timer.durationMs !== dur || state.timer.remainingMs !== dur) {
        state.timer.durationMs = dur;
        state.timer.remainingMs = dur;
        changed = true;
      }
    }

    if (changed) {
      await writeState(state);
      await applySideEffects(state);
    }
    return state;
  });
}

/* ---------- message API ---------- */
const handlers = {
  async getState() {
    return ensureFresh();
  },
  async start() {
    return withLock(async () => {
      const state = await readState();
      startTimer(state, Date.now());
      await writeState(state);
      await applySideEffects(state);
      return state;
    });
  },
  async pause() {
    return withLock(async () => {
      const state = await readState();
      pauseTimer(state, Date.now());
      await writeState(state);
      await applySideEffects(state);
      return state;
    });
  },
  async reset() {
    return withLock(async () => {
      const state = await readState();
      resetTimer(state, Date.now());
      await writeState(state);
      await applySideEffects(state);
      return state;
    });
  },
  async skip() {
    return withLock(async () => {
      const state = await readState();
      if (state.timer.phase !== 'idle') {
        finishPhase(state, Date.now(), { countSession: false });
        await writeState(state);
        await applySideEffects(state);
      }
      return state;
    });
  },
  async toggle() {
    return withLock(async () => {
      const state = await readState();
      if (state.timer.running) pauseTimer(state, Date.now());
      else startTimer(state, Date.now());
      await writeState(state);
      await applySideEffects(state);
      return state;
    });
  },
  async resetAll() {
    return withLock(async () => {
      const state = await readState();
      state.stats = { days: {} };
      state.timer = idleTimer(state.settings);
      await chrome.storage.local.set({ stats: state.stats, timer: state.timer });
      await applySideEffects(state);
      return state;
    });
  },
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = handlers[message && message.type];
  if (!handler) return false;
  handler()
    .then((state) => sendResponse(state))
    .catch((err) => {
      console.error('FocusFlow handler failed', err);
      sendResponse(null);
    });
  return true; // keep the message channel open for the async response
});

/* ---------- side panel ---------- */
function configureSidePanel() {
  if (!chrome.sidePanel || !chrome.sidePanel.setPanelBehavior) return;
  try {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => console.warn('FocusFlow: side panel behavior not set', err));
  } catch (err) {
    console.warn('FocusFlow: side panel unavailable', err);
  }
}

// Clicking the toolbar icon docks the panel on the side of the browser and keeps it
// open while you browse. The onClicked fallback covers browsers where the persisted
// behavior was not applied yet.
chrome.action.onClicked.addListener((tab) => {
  if (!chrome.sidePanel || !chrome.sidePanel.open) return;
  try {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  } catch (_) {
    /* ignore */
  }
});

/* ---------- lifecycle ---------- */
chrome.runtime.onInstalled.addListener(async () => {
  configureSidePanel();
  const data = await chrome.storage.local.get(['settings', 'timer', 'stats']);
  const updates = {};
  if (!data.settings) updates.settings = DEFAULT_SETTINGS;
  if (!data.timer) updates.timer = idleTimer({ ...DEFAULT_SETTINGS, ...(data.settings || {}) });
  if (!data.stats) updates.stats = { days: {} };
  if (Object.keys(updates).length) await chrome.storage.local.set(updates);
  await ensureFresh();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanel();
  ensureFresh();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'tick' && alarm.name !== 'phaseEnd') return;
  ensureFresh()
    .then((state) => updateBadge(state))
    .catch((err) => console.error('FocusFlow alarm failed', err));
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-focus') handlers.toggle();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  ensureFresh().then((state) => applySideEffects(state));
});

// Recover gracefully after the service worker is revived.
configureSidePanel();
ensureFresh().catch((err) => console.error('FocusFlow init failed', err));
