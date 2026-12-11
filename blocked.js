/* FocusFlow — blocked page controller */
const $ = (id) => document.getElementById(id);

let state = null;
let wentBack = false;
let fallbackNote = '';

init();

async function init() {
  bindEvents();
  await load();
  setInterval(update, 500);
  setInterval(load, 10000);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.timer || changes.stats || changes.settings)) load();
  });
}

async function send(type) {
  try {
    return await chrome.runtime.sendMessage({ type });
  } catch (err) {
    console.error('FocusFlow blocked page:', err);
    return null;
  }
}

async function load() {
  const next = await send('getState');
  if (next) {
    state = next;
    update();
  }
}

function blockingActive() {
  if (!state) return false;
  const { timer, settings } = state;
  if (!timer.running) return false;
  return (
    timer.phase === 'focus' ||
    (timer.phase === 'break' && settings.blockDuringBreak)
  );
}

function bindEvents() {
  $('primaryBtn').addEventListener('click', async () => {
    if (blockingActive()) {
      const next = await send('pause');
      if (next) state = next;
      update();
      return;
    }
    goBack();
  });

  $('dashboardBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  });
}

function goBack() {
  if (wentBack) return;
  if (history.length > 1) {
    wentBack = true;
    history.back();
  } else {
    fallbackNote = 'Sites are unblocked — use your browser’s back button to keep browsing.';
    setText('note', fallbackNote);
  }
}

function update() {
  if (!state) return;
  const { timer, settings } = state;
  const active = blockingActive();

  const duration = timer.durationMs || settings.focusMinutes * 60000;
  const remaining = timer.running
    ? Math.max(0, timer.endTimestamp - Date.now())
    : timer.remainingMs;

  $('blockedTimer').textContent = formatClock(remaining);
  const fraction = duration > 0 ? Math.min(1, Math.max(0, remaining / duration)) : 1;
  $('blockedFill').style.width = `${(fraction * 100).toFixed(1)}%`;

  document.body.dataset.mode = active ? (timer.phase === 'break' ? 'break' : 'focus') : 'ended';

  if (active) {
    setText('badgeText', timer.phase === 'break' ? 'Break mode' : 'Focus mode');
    setText('blockedTitle', 'This one can wait.');
    setText(
      'blockedSub',
      'Distracting sites are paused while your timer runs. Finish the session — future you says thanks.'
    );
    setText(
      'blockedPhase',
      timer.phase === 'break' ? 'Break runs until the timer ends' : 'Focus session'
    );
    setText('primaryBtn', 'End focus & unblock');
    setText('note', 'Ending early still saves the minutes you’ve already focused.');
  } else {
    setText('badgeText', 'Session paused');
    setText('blockedTitle', 'You’re free to browse.');
    setText(
      'blockedSub',
      'Your focus timer is paused, so this site is no longer blocked. Resuming focus will pause it again.'
    );
    setText(
      'blockedPhase',
      timer.phase === 'break' ? 'Break paused' : timer.phase === 'focus' ? 'Focus paused' : 'No active timer'
    );
    setText('primaryBtn', 'Go back');
    setText('note', fallbackNote || `Today you’ve focused ${formatDuration(todayMs())}.`);
  }
}

function setText(id, text) {
  const el = $(id);
  if (el && el.textContent !== text) el.textContent = text;
}

function todayMs() {
  if (!state) return 0;
  const key = (() => {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  })();
  const entry = (state.stats.days || {})[key];
  return entry ? entry.focusMs : 0;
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
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
