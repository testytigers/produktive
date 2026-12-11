/* FocusFlow — heatmap + stats helpers (plain script shared by the side panel and dashboard) */
(function () {
  const DAY_MS = 86400000;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WEEKDAY_LABELS = ['', 'Mon', '', 'Wed', '', 'Fri', ''];

  function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function dayKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function levelFor(minutes, goalMinutes) {
    if (!minutes || minutes <= 0) return 0;
    const ratio = minutes / Math.max(1, goalMinutes);
    if (ratio >= 1) return 4;
    if (ratio >= 0.66) return 3;
    if (ratio >= 0.33) return 2;
    return 1;
  }

  function computeStats(days, endDate = new Date()) {
    const source = days || {};
    let totalMs = 0;
    let totalSessions = 0;
    let activeDays = 0;

    for (const value of Object.values(source)) {
      const ms = (value && value.focusMs) || 0;
      totalMs += ms;
      totalSessions += (value && value.sessions) || 0;
      if (ms > 0) activeDays += 1;
    }

    // current streak (today counts if it has focus; otherwise start from yesterday)
    const cursor = startOfDay(endDate);
    if (!(source[dayKey(cursor)] && source[dayKey(cursor)].focusMs > 0)) {
      cursor.setDate(cursor.getDate() - 1);
    }
    let streak = 0;
    while (true) {
      const entry = source[dayKey(cursor)];
      if (entry && entry.focusMs > 0) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }

    // longest streak across all recorded days
    const keys = Object.keys(source)
      .filter((key) => source[key] && source[key].focusMs > 0)
      .sort();
    let longest = 0;
    let run = 0;
    let prev = null;
    for (const key of keys) {
      const time = Date.parse(`${key}T00:00:00Z`);
      run = prev !== null && time - prev === DAY_MS ? run + 1 : 1;
      longest = Math.max(longest, run);
      prev = time;
    }

    return { totalMs, totalSessions, activeDays, streak, longest };
  }

  function render(container, days, options = {}) {
    if (!container) return;
    const {
      weeks = 53,
      cell = 10,
      gap = 3,
      showWeekdays = false,
      goalMinutes = 120,
      endDate = new Date(),
    } = options;

    container.innerHTML = '';
    container.classList.add('hm');
    container.style.setProperty('--cell', `${cell}px`);
    container.style.setProperty('--gap', `${gap}px`);

    const today = startOfDay(endDate);
    const currentSunday = new Date(today);
    currentSunday.setDate(today.getDate() - today.getDay());
    const gridStart = new Date(currentSunday);
    gridStart.setDate(currentSunday.getDate() - (weeks - 1) * 7);

    /* month labels: one per month, spaced so they never collide */
    const months = document.createElement('div');
    months.className = 'hm-months';
    const seen = new Set();
    const labels = [];
    for (let w = 0; w < weeks; w += 1) {
      const mid = new Date(gridStart);
      mid.setDate(gridStart.getDate() + w * 7 + 3);
      const key = `${mid.getFullYear()}-${mid.getMonth()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push({ week: w, month: mid.getMonth() });
    }
    let lastLabelWeek = -99;
    for (const info of labels) {
      if (info.week - lastLabelWeek < 3) continue;
      lastLabelWeek = info.week;
      const label = document.createElement('span');
      label.textContent = MONTHS[info.month];
      label.style.gridColumn = `${info.week + 1} / span 3`;
      months.appendChild(label);
    }
    container.appendChild(months);

    /* body: optional weekday gutter + grid */
    const body = document.createElement('div');
    body.className = 'hm-body';

    if (showWeekdays) {
      const gutter = document.createElement('div');
      gutter.className = 'hm-weekdays';
      WEEKDAY_LABELS.forEach((text) => {
        const cellEl = document.createElement('span');
        cellEl.textContent = text;
        gutter.appendChild(cellEl);
      });
      body.appendChild(gutter);
    }

    const grid = document.createElement('div');
    grid.className = 'hm-grid';

    for (let w = 0; w < weeks; w += 1) {
      for (let d = 0; d < 7; d += 1) {
        const date = new Date(gridStart);
        date.setDate(gridStart.getDate() + w * 7 + d);
        const cellEl = document.createElement('div');
        cellEl.className = 'hm-cell';

        if (date > today) {
          cellEl.classList.add('is-future');
        } else {
          const key = dayKey(date);
          const entry = days ? days[key] : null;
          const minutes = entry ? Math.round((entry.focusMs || 0) / 60000) : 0;
          const sessions = entry ? entry.sessions || 0 : 0;
          const level = levelFor(minutes, goalMinutes);
          if (level) cellEl.classList.add(`l${level}`);
          if (key === dayKey(today)) cellEl.classList.add('is-today');
          const readable = date.toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          });
          const label = minutes
            ? `${readable} — ${minutes} min focused${sessions ? ` · ${sessions} session${sessions === 1 ? '' : 's'}` : ''}`
            : `${readable} — no focus yet`;
          cellEl.title = label;
          cellEl.setAttribute('aria-label', label);
        }
        grid.appendChild(cellEl);
      }
    }

    body.appendChild(grid);
    container.appendChild(body);
  }

  window.FocusStats = { dayKey, computeStats, startOfDay, levelFor };
  window.Heatmap = { render };
})();
