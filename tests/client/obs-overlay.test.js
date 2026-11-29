// Run with: node --test tests/client/obs-overlay.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const sources = ["client/shared/teams.js", "client/shared/game-connection.js", "client/scorebug/scorebug.js"]
  .map((path) => fs.readFileSync(path, "utf8"));

function browser(query) {
  const elements = {};
  const styles = {};
  const rootClasses = new Set();
  const timers = new Map();
  let timerId = 0;
  function element() {
    const classes = new Set();
    return {
      textContent: "", hidden: false, children: [],
      appendChild(child) { this.children.push(child); },
      classList: {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
        contains: (name) => classes.has(name),
      },
    };
  }
  const sockets = [];
  class Socket {
    constructor(url) { this.url = url; sockets.push(this); }
    send(message) { this.sent = JSON.parse(message); }
    close() { this.onclose(); }
  }
  const context = {
    URLSearchParams, window: { location: { search: query } }, WebSocket: Socket,
    document: {
      documentElement: {
        style: { setProperty(name, value) { styles[name] = value; } },
        classList: { toggle(name, enabled) { enabled ? rootClasses.add(name) : rootClasses.delete(name); } },
      },
      getElementById(id) { return elements[id] ||= element(); },
      createElement: element,
    },
    Date: { now: () => 100000 }, console: { info() {}, error() {}, warn() {} },
    setInterval() {},
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  vm.createContext(context);
  for (const source of sources) vm.runInContext(source, context);
  return { elements, sockets, styles, rootClasses, timers };
}

function snapshot(overrides = {}) {
  return {
    teams: { home_abbr: "HOM", away_name: "Away" }, home_score: "1", away_score: "0",
    game_time: 100, game_stopwatch_timestamp: 1000, game_stopped: false, events: [],
    ...overrides,
  };
}

function update(socket, payload) {
  socket.onmessage({ data: JSON.stringify({ type: "game_update", game_id: 123, payload }) });
}

test("normalizes game ID, renders clock and selects the first tied event", () => {
  const { elements, sockets } = browser("?game_id=00123");
  const ws = sockets[0];
  ws.onopen();
  assert.equal(ws.sent.game_id, "123");
  update(ws, snapshot({ events: [
    { event_time: 5, team: "h", scorer: "Sam", assist: "Alex" },
    { event_time: 5, team: "a", scorer: "Other" },
  ] }));
  assert.equal(elements["home-name"].textContent, "HOM");
  assert.equal(elements["away-name"].textContent, "Away");
  assert.equal(elements["game-clock"].textContent, "24:50");
  assert.equal(elements["goal-badge"].textContent, "HOM POINT");
  assert.equal(elements["goal-text"].children[0].textContent, "Sam");
});

test("team colors use named presets with readable badge text and safe defaults", () => {
  const { styles } = browser("?game_id=123&home_color=WHITE&away_color=orange");
  assert.equal(styles["--home-color"], "#ffffff");
  assert.equal(styles["--home-text"], "#111827");
  assert.equal(styles["--away-color"], "#fb923c");
  const fallback = browser("?game_id=123&home_color=constructor&away_color=invalid").styles;
  assert.equal(fallback["--home-color"], "#ffffff");
  assert.equal(fallback["--away-color"], "#111827");
  const black = browser("?game_id=123&home_color=black&away_color=black");
  assert.equal(black.rootClasses.has("home-black"), true);
  assert.equal(black.rootClasses.has("away-black"), true);
});

test("unknown scorer still shows team point; missing timing and disconnect invalidate clock", () => {
  const { elements, sockets } = browser("?game_id=123&duration=2700&name_mode=full");
  const ws = sockets[0];
  update(ws, snapshot({ game_stopped: true, events: [{ event_time: 1, team: "a", scorer: null }] }));
  assert.equal(elements["game-clock"].textContent, "44:50");
  assert.equal(elements["goal-badge"].textContent, "Away POINT");
  assert.equal(elements["goal-banner"].hidden, false);
  update(ws, snapshot({ game_stopwatch_timestamp: null }));
  assert.equal(elements["game-clock"].textContent, "--:--");
  update(ws, snapshot());
  ws.onclose();
  assert.equal(elements["game-clock"].textContent, "--:--");
});

test("accepts integer timing strings from the upstream service and rejects malformed values", () => {
  const { elements, sockets } = browser("?game_id=123&duration=2700");
  update(sockets[0], snapshot({ game_time: "16480", game_stopped: true }));
  assert.equal(elements["game-clock"].textContent, "17:32");
  update(sockets[0], snapshot({ game_time: "100", game_stopwatch_timestamp: "1000" }));
  assert.equal(elements["game-clock"].textContent, "44:50");
  for (const value of ["", "10.5", "1e3", true, null]) {
    update(sockets[0], snapshot({ game_time: value }));
    assert.equal(elements["game-clock"].textContent, "--:--");
  }
});

test("point banner hides after five seconds and reappears only for a changed event or player", () => {
  const { elements, sockets, timers } = browser("?game_id=123");
  const event = { event_time: 4, team: "h", scorer: null, assist: null };
  update(sockets[0], snapshot({ events: [event] }));
  assert.equal(elements["goal-banner"].hidden, false);
  assert.equal(timers.size, 1);
  const firstTimer = [...timers.values()][0];
  assert.equal(firstTimer.delay, 5000);
  timers.clear();
  firstTimer.callback();
  assert.equal(elements["goal-banner"].hidden, true);
  update(sockets[0], snapshot({ events: [event] }));
  assert.equal(elements["goal-banner"].hidden, true);
  assert.equal(timers.size, 0);
  update(sockets[0], snapshot({ events: [{ ...event, scorer: "Sam" }] }));
  assert.equal(elements["goal-banner"].hidden, false);
  const oldTimerId = [...timers.keys()][0];
  update(sockets[0], snapshot({ events: [{ ...event, scorer: "Sam", assist: "Alex" }] }));
  assert.equal(timers.has(oldTimerId), false);
  assert.equal(timers.size, 1);
  update(sockets[0], snapshot({ events: [] }));
  assert.equal(elements["goal-banner"].hidden, true);
  assert.equal(timers.size, 0);
});

test("invalid configuration does not connect", () => {
  for (const query of ["", "?game_id=0", "?game_id=9007199254740992", "?game_id=123&duration=NaN", "?game_id=123&duration="]) {
    const { sockets } = browser(query);
    assert.equal(sockets.length, 0);
  }
});

test("follow mode clears the previous game and uses the active clock duration", () => {
  const { elements, sockets } = browser("?game_id=active");
  const ws = sockets[0];
  ws.onopen();
  assert.equal(ws.sent.action, "follow");
  ws.onmessage({ data: JSON.stringify({ type: "active_game", game_id: 123, duration: 30 }) });
  update(ws, snapshot({ game_stopped: true }));
  assert.equal(elements["game-clock"].textContent, "29:50");
  assert.equal(elements["home-name"].textContent, "HOM");
  ws.onmessage({ data: JSON.stringify({ type: "active_game", game_id: 124, duration: 30 }) });
  assert.equal(elements["home-name"].textContent, "---");
  assert.equal(elements["game-clock"].textContent, "--:--");
  update(ws, snapshot());
  assert.equal(elements["home-name"].textContent, "---");
});
