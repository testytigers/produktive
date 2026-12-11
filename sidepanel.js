/* FocusFlow — side panel controller */
const $ = (id) => document.getElementById(id);
const RING_R = 84;
const CIRC = 2 * Math.PI * RING_R;

let state = null;
let loading = false;
let reloadTimer = null;
let mapResizeTimer = null;
let chipSignature = '';

init();

async function init() {
  $('ringProgress').style.strokeDasharray = String(CIRC);
  bindEvents();
  await load();
  setInterval(renderTimer, 500);
  setInterval(load, 30000);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.timer || changes.stats || changes.settings)) load();
  });
  window.addEventListener('resize', () => {
    clearTimeout(mapResizeTimer);
    mapResizeTimer = setTimeout(renderMap, 120);
  });
}

async function send(type) {
  try {
    return await chrome.runtime.sendMessage({ type });
  } catch (err) {
    console.error('FocusFlow panel:', err);
    return null;
  }
}

async function load() {
  if (loading) return;
  loading = true;
  const next = await send('getState');
  loading = false;
  if (next) {
    state = next;
    render();
  }
}

function openDashboard(hash = '') {
  chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') + hash });
}

function bindEvents() {
  $('startPauseBtn').addEventListener('click', async () => {
    if (!state) return;
    const next = await send(state.timer.running ? 'pause' : 'start');
    if (next) {
      state = next;
      render();
    }
  });

  $('resetBtn').addEventListener('click', async () => {
    const next = await send('reset');
    if (next) {
      state = next;
      render();
    }
  });

  $('skipBtn').addEventListener('click', async () => {
    const next = await send('skip');
    if (next) {
      state = next;
      render();
    }
  });

  $('settingsBtn').addEventListener('click', () => openDashboard('#settings'));
  $('openDashboardBtn').addEventListener('click', () => openDashboard());
  $('manageSitesBtn').addEventListener('click', () => openDashboard('#settings'));
}

function isBlocking() {
  if (!state || !state.timer.running) return false;
  return (
    state.timer.phase === 'focus' ||
    (state.timer.phase === 'break' && state.settings.blockDuringBreak)
  );
}

function render() {
  const { settings, timer, stats } = state;
  const days = stats.days || {};
  const todayKey = window.FocusStats.dayKey(new Date());
  const today = days[todayKey] || { focusMs: 0, sessions: 0 };
  const summary = window.FocusStats.computeStats(days);
  const goalMin = settings.dailyGoalMinutes || 120;

  /* header status */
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

  /* controls */
  const mainBtn = $('startPauseBtn');
  if (timer.running) mainBtn.textContent = 'Pause';
  else if (timer.phase === 'break') mainBtn.textContent = 'Start break';
  else if (timer.phase === 'focus') mainBtn.textContent = 'Resume focus';
  else mainBtn.textContent = 'Start focus';
  $('skipBtn').disabled = timer.phase === 'idle';
  $('resetBtn').disabled = timer.phase === 'idle';

  /* goal */
  const goalMs = goalMin * 60000;
  const pct = Math.min(100, (today.focusMs / goalMs) * 100);
  $('goalFill').style.width = `${pct.toFixed(1)}%`;
  $('goalText').textContent = `${formatDuration(today.focusMs)} / ${formatDuration(goalMs)}`;
  $('streakText').textContent =
    summary.streak > 0 ? `🔥 ${summary.streak}-day streak` : 'Start your streak';
  $('statSessions').textContent = String(today.sessions || 0);
  $('statBest').textContent = `${summary.longest}d`;
  $('statActive').textContent = String(summary.activeDays);

  /* blocking state */
  const active = isBlocking();
  $('blockDot').dataset.active = active ? 'true' : 'false';
  $('blockState').textContent = active
    ? 'Blocking now — sites are paused'
    : 'Blocking when timer runs';

  renderMap();
  renderSites(active);

  renderTimer();
}

function renderMap() {
  if (!state) return;
  const container = $('heatmap');
  const width = container.clientWidth || 300;
  const cell = 10;
  const gap = 3;
  const weeks = Math.max(10, Math.min(53, Math.floor((width + gap) / (cell + gap))));
  window.Heatmap.render(container, state.stats.days || {}, {
    weeks,
    cell,
    gap,
    goalMinutes: state.settings.dailyGoalMinutes || 120,
  });
  $('mapWeeksLabel').textContent = `Last ${weeks} week${weeks === 1 ? '' : 's'}`;
}

function renderSites(active) {
  const sites = state.settings.sites || [];
  const signature = `${sites.join('|')}::${active}`;
  if (signature === chipSignature) return;
  chipSignature = signature;

  const wrap = $('siteChips');
  wrap.innerHTML = '';
  for (const site of sites) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.dataset.active = active ? 'true' : 'false';
    chip.title = site;

    const dot = document.createElement('span');
    dot.className = 'chip-dot';
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(site));
    wrap.appendChild(chip);
  }
}

function renderTimer() {
  if (!state) return;
  const { timer, settings } = state;
  const duration = timer.durationMs || settings.focusMinutes * 60000;
  const remaining = timer.running
    ? Math.max(0, timer.endTimestamp - Date.now())
    : timer.remainingMs;

  $('timeDisplay').textContent = formatClock(remaining);
  const fraction = duration > 0 ? Math.min(1, Math.max(0, remaining / duration)) : 1;
  $('ringProgress').style.strokeDashoffset = String(CIRC * (1 - fraction));

  const card = $('timerCard');
  card.dataset.mode = timer.phase === 'break' ? 'break' : 'focus';
  card.dataset.running = timer.running ? 'true' : 'false';

  $('phaseLabel').textContent =
    timer.phase === 'break'
      ? timer.running
        ? 'Break time'
        : 'Break paused'
      : timer.phase === 'focus'
        ? timer.running
          ? 'Focus mode'
          : 'Paused'
        : 'Ready to focus';

  if (timer.running && remaining <= 0 && !reloadTimer) {
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      load();
    }, 900);
  }
}

function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return h > 0 ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`;
}

function formatDuration(ms) {
  const minutes = Math.floor((ms || 0) / 60000);
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
