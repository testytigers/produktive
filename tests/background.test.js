/* Headless smoke test for FocusFlow background service worker. Run: node tests/background.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const realNow = Date.now();
let fakeNow = realNow;
const realDateNow = Date.now;

const storage = {};
const listeners = { message: [], installed: [], startup: [], alarms: [], command: [], changed: [], actionClicked: [] };
let rules = [];
const notifications = [];
const sidePanelBehavior = { openPanelOnActionClick: false };

function makeEvent(list) {
  return {
    addListener(fn) {
      list.push(fn);
    },
  };
}

const chrome = {
  storage: {
    local: {
      async get(keys) {
        if (keys == null) return { ...storage };
        const list = Array.isArray(keys) ? keys : [keys];
        const out = {};
        for (const key of list) if (key in storage) out[key] = JSON.parse(JSON.stringify(storage[key]));
        return out;
      },
      async set(values) {
        const changes = {};
        for (const [key, value] of Object.entries(values)) {
          changes[key] = { oldValue: storage[key], newValue: value };
          storage[key] = JSON.parse(JSON.stringify(value));
        }
        for (const fn of listeners.changed) fn(changes, 'local');
      },
    },
    onChanged: makeEvent(listeners.changed),
  },
  alarms: {
    async clear() {
      return true;
    },
    create() {},
    onAlarm: makeEvent(listeners.alarms),
  },
  action: {
    onClicked: makeEvent(listeners.actionClicked),
    async setBadgeText() {},
    async setBadgeBackgroundColor() {},
    async setBadgeTextColor() {},
    async setTitle() {},
  },
  sidePanel: {
    async setPanelBehavior(opts) {
      Object.assign(sidePanelBehavior, opts);
    },
    async open() {},
  },
  declarativeNetRequest: {
    async getDynamicRules() {
      return rules.map((rule) => ({ ...rule }));
    },
    async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
      rules = rules.filter((rule) => !removeRuleIds.includes(rule.id)).concat(addRules);
    },
  },
  notifications: {
    create(options) {
      notifications.push(options);
      return 'id';
    },
  },
  runtime: {
    onMessage: makeEvent(listeners.message),
    onInstalled: makeEvent(listeners.installed),
    onStartup: makeEvent(listeners.startup),
  },
  commands: { onCommand: makeEvent(listeners.command) },
  tabs: { create() {} },
};

const context = vm.createContext({
  chrome,
  console,
  Date,
  Promise,
  setTimeout,
  clearTimeout,
  JSON,
  Math,
  Object,
  Array,
  String,
  Number,
  Boolean,
  Error,
  parseInt,
  parseFloat,
});

// fake clock for Date.now only
const RealDate = Date;
const FakeDate = new Proxy(RealDate, {
  get(target, prop, receiver) {
    if (prop === 'now') return () => fakeNow;
    return Reflect.get(target, prop, receiver);
  },
});
context.Date = FakeDate;

const code = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
vm.runInContext(code, context, { filename: 'background.js' });

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function send(type) {
  return new Promise((resolve, reject) => {
    const fn = listeners.message[0];
    const keep = fn({ type }, {}, resolve);
    if (keep !== true) reject(new Error('listener did not keep channel'));
    setTimeout(() => reject(new Error(`timeout for ${type}`)), 2000);
  });
}

const advance = (ms) => {
  fakeNow += ms;
};

async function main() {
  await tick();
  // simulate install
  for (const fn of listeners.installed) await fn({ reason: 'install' });
  await tick();

  let state = await send('getState');
  assert.strictEqual(state.timer.phase, 'idle');
  assert.strictEqual(state.timer.remainingMs, 25 * 60000);
  assert.strictEqual(sidePanelBehavior.openPanelOnActionClick, true, 'opens panel on action click');
  assert.strictEqual(
    JSON.stringify(state.settings.sites),
    JSON.stringify(['linkedin.com', 'youtube.com', 'facebook.com', 'x.com', 'twitter.com'])
  );

  state = await send('start');
  assert.strictEqual(state.timer.running, true);
  assert.strictEqual(state.timer.phase, 'focus');
  assert.strictEqual(rules.length, 5, 'five blocking rules while focusing');

  advance(10 * 60000);
  state = await send('getState');
  const today = new Date(fakeNow);
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;
  assert.ok(state.stats.days[key].focusMs > 9 * 60000, 'accrues partial focus');
  assert.strictEqual(state.stats.days[key].sessions, 0);

  state = await send('pause');
  assert.strictEqual(state.timer.running, false);
  assert.strictEqual(rules.length, 0, 'unblocks while paused');

  state = await send('start');
  advance(16 * 60000); // crosses the 25 min mark
  state = await send('getState');
  assert.strictEqual(state.timer.phase, 'break', 'moves to break when focus ends');
  assert.strictEqual(state.timer.running, false);
  assert.strictEqual(state.stats.days[key].sessions, 1, 'counts a completed session');
  assert.ok(state.stats.days[key].focusMs >= 25 * 60000 - 2000);
  assert.strictEqual(rules.length, 0, 'no blocking during manual break');
  assert.ok(notifications.length >= 1, 'notifies on completion');

  // break run
  state = await send('start');
  assert.strictEqual(state.timer.phase, 'break');
  assert.strictEqual(state.timer.running, true);
  advance(5 * 60000);
  state = await send('getState');
  assert.strictEqual(state.timer.phase, 'idle', 'break returns to idle');
  assert.strictEqual(state.timer.remainingMs, 25 * 60000);

  // reset accrues partial time
  const before = state.stats.days[key].focusMs;
  state = await send('start');
  advance(3 * 60000);
  state = await send('reset');
  assert.strictEqual(state.timer.phase, 'idle');
  assert.ok(state.stats.days[key].focusMs > before + 2 * 60000, 'reset keeps partial focus');
  assert.strictEqual(rules.length, 0);

  // settings change updates idle duration and blocking behavior
  storage.settings = { ...state.settings, focusMinutes: 50, blockDuringBreak: true, sites: ['reddit.com'] };
  for (const fn of listeners.changed) fn({ settings: {} }, 'local');
  await tick();
  state = await send('getState');
  assert.strictEqual(state.settings.focusMinutes, 50);
  assert.strictEqual(state.timer.remainingMs, 50 * 60000);
  state = await send('start');
  assert.strictEqual(rules.length, 1);
  assert.strictEqual(rules[0].condition.urlFilter, '||reddit.com^');

  // reset all stats
  state = await send('resetAll');
  assert.strictEqual(JSON.stringify(state.stats.days), '{}');
  assert.strictEqual(state.timer.phase, 'idle');

  console.log('background smoke test passed');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
