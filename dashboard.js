/* FocusFlow — dashboard controller */
const $ = (id) => document.getElementById(id);

let state = null;
const formInputs = {
  focusMinutes: $('focusMinutes'),
  breakMinutes: $('breakMinutes'),
  dailyGoal: $('dailyGoal'),
  blockDuringBreak: $('blockDuringBreak'),
  notifyOnComplete: $('notifyOnComplete'),
  sites: $('sites'),
};

init();

async function init() {
  bindEvents();
  state = await send('getState');
  if (state) {
    fillForm(state.settings);
    render();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.timer || changes.stats) {
      send('getState').then((next) => {
        if (!next) return;
        state = next;
        render();
      });
    }
  });
}

async function send(type) {
  try {
    return await chrome.runtime.sendMessage({ type });
  } catch (err) {
    console.error('FocusFlow dashboard:', err);
    return null;
  }
}

function bindEvents() {
  $('settingsForm').addEventListener('submit', saveSettings);
  $('resetDataBtn').addEventListener('click', resetData);
  $('openPanelBtn').addEventListener('click', openSidePanel);
}

async function openSidePanel() {
  try {
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: win.id });
  } catch (err) {
    console.warn('FocusFlow: could not open the side panel', err);
    showNote('Could not open the side panel here — click the toolbar icon instead.', true);
  }
}

/* ---------- rendering ---------- */
function render() {
  const { settings, timer, stats } = state;
  const days = stats.days || {};
  const summary = window.FocusStats.computeStats(days);
  const today = days[window.FocusStats.dayKey(new Date())] || { focusMs: 0, sessions: 0 };
  const goalMin = settings.dailyGoalMinutes || 120;

  const pill = $('statusPill');
  if (timer.running && timer.phase === 'focus') {
    pill.textContent = 'Focusing';
    pill.dataset.mode = 'focus';
  } else if (timer.running && timer.phase === 'break') {
    pill.textContent = 'On break';
    pill.dataset.mode = 'break';
  } else if (timer.phase === 'focus' || timer.phase === 'break') {
    pill.textContent = 'Paused';
    pill.dataset.mode = 'paused';
  } else {
    pill.textContent = 'Ready';
    pill.dataset.mode = 'idle';
  }

  $('statToday').textContent = formatDuration(today.focusMs);
  $('statTodaySub').textContent = `of ${formatGoal(goalMin)} goal`;
  $('statTodayBar').style.width = `${Math.min(100, (today.focusMs / (goalMin * 60000)) * 100).toFixed(1)}%`;

  $('statStreak').textContent = `${summary.streak} ${summary.streak === 1 ? 'day' : 'days'}`;
  $('statStreakSub').textContent =
    summary.streak > 0
      ? summary.streak === 1
        ? 'Focus tomorrow to keep it alive'
        : 'Keep the chain alive'
      : 'Focus today to start it';

  $('statBest').textContent = `${summary.longest} ${summary.longest === 1 ? 'day' : 'days'}`;
  $('statTotal').textContent = summary.totalMs ? formatDuration(summary.totalMs) : '0m';
  $('statTotalSub').textContent = `across ${summary.activeDays} active day${summary.activeDays === 1 ? '' : 's'}`;

  window.Heatmap.render($('heatmap'), days, {
    weeks: 53,
    cell: 12,
    gap: 3,
    showWeekdays: true,
    goalMinutes: goalMin,
  });

  $('mapSub').textContent = `Last 12 months · ${goalMin}m daily goal`;
  $('mapSummary').textContent = `${summary.activeDays} active day${
    summary.activeDays === 1 ? '' : 's'
  } · ${summary.totalSessions} session${summary.totalSessions === 1 ? '' : 's'} completed`;
}

function fillForm(settings) {
  formInputs.focusMinutes.value = settings.focusMinutes;
  formInputs.breakMinutes.value = settings.shortBreakMinutes;
  formInputs.dailyGoal.value = settings.dailyGoalMinutes;
  formInputs.blockDuringBreak.checked = !!settings.blockDuringBreak;
  formInputs.notifyOnComplete.checked = !!settings.notifyOnComplete;
  formInputs.sites.value = settings.sites.join('\n');
}

/* ---------- settings ---------- */
function parseSites(text) {
  const sites = [];
  for (const raw of String(text || '').split(/[\n,]+/)) {
    const site = raw
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, '')
      .replace(/^www\./, '')
      .split(/[/?#]/)[0]
      .replace(/\.+$/, '');
    if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(site) && !sites.includes(site)) {
      sites.push(site);
    }
  }
  return sites;
}

async function saveSettings(event) {
  event.preventDefault();
  const sites = parseSites(formInputs.sites.value);
  if (!sites.length) {
    showNote('Add at least one valid site (e.g. youtube.com)', true);
    return;
  }

  // Ask for host access before awaiting anything else so the user gesture is still valid.
  let granted = true;
  try {
    granted = await chrome.permissions.request({
      origins: sites.map((site) => `*://*.${site}/*`),
    });
  } catch (_) {
    granted = true; // already granted or not requestable; blocking falls back to granted sites
  }

  const settings = {
    focusMinutes: clampNumber(formInputs.focusMinutes.value, 1, 180, 25),
    shortBreakMinutes: clampNumber(formInputs.breakMinutes.value, 1, 60, 5),
    dailyGoalMinutes: clampNumber(formInputs.dailyGoal.value, 15, 720, 120),
    blockDuringBreak: formInputs.blockDuringBreak.checked,
    notifyOnComplete: formInputs.notifyOnComplete.checked,
    sites,
  };

  await chrome.storage.local.set({ settings });
  fillForm(settings);
  state = await send('getState');
  if (state) render();
  showNote(granted ? 'Settings saved' : 'Saved — Chrome blocked access to some new sites', !granted);
}

function clampNumber(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/* ---------- reset ---------- */
async function resetData() {
  const ok = confirm('Erase every recorded focus day and start fresh? This cannot be undone.');
  if (!ok) return;
  const next = await send('resetAll');
  if (next) {
    state = next;
    render();
    showNote('Progress erased');
  }
}

/* ---------- helpers ---------- */
function showNote(text, isError = false) {
  const note = $('saveNote');
  note.textContent = text;
  note.classList.toggle('error', isError);
  note.classList.add('show');
  clearTimeout(showNote.timer);
  showNote.timer = setTimeout(() => note.classList.remove('show'), 3500);
}

function formatDuration(ms) {
  const minutes = Math.floor((ms || 0) / 60000);
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function formatGoal(minutes) {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
