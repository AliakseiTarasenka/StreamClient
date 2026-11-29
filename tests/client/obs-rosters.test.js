// Run with: node --test tests/client/obs-rosters.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const sources = ["client/shared/teams.js", "client/shared/game-connection.js", "client/rosters/rosters.js"]
  .map((path) => fs.readFileSync(path, "utf8"));

function browser(query) {
  const elements = {};
  const sockets = [];
  const styles = {};
  const classes = new Set();
  const timers = [];
  function element() {
    return {
      children: [], value: "",
      set textContent(value) { this.value = value; this.children = []; },
      get textContent() { return this.value; },
      appendChild(child) { this.children.push(child); },
    };
  }
  class Socket {
    constructor() { sockets.push(this); }
    send(message) { this.sent = JSON.parse(message); }
    close() { this.onclose(); }
  }
  const context = {
    URLSearchParams, window: { location: { search: query } }, WebSocket: Socket,
    document: {
      documentElement: {
        style: { setProperty(name, value) { styles[name] = value; } },
        classList: { toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name); } },
      },
      getElementById(id) { return elements[id] ||= element(); },
      createElement: element,
    },
    console: { error() {}, warn() {} },
    setTimeout(callback, delay) { timers.push({ callback, delay }); },
  };
  vm.createContext(context);
  for (const source of sources) vm.runInContext(source, context);
  return { elements, sockets, styles, classes, timers };
}
function update(socket, game, payload) {
  socket.onmessage({ data: JSON.stringify({ type: "game_update", game_id: game, payload }) });
}

test("subscribes, renders safely in number order, and updates both rosters", () => {
  const { sockets, elements, styles, classes } = browser("?game_id=001036&home_color=orange&away_color=black");
  sockets[0].onopen();
  assert.equal(sockets[0].sent.game_id, "1036");
  assert.equal(styles["--home-color"], "#fb923c");
  assert.equal(classes.has("away-black"), true);
  const teams = { home_name: "4hands", home_abbr: "4HD", away_name: "Good Vibes" };
  update(sockets[0], 1042, { teams, players: {} });
  assert.equal(elements["home-name"], undefined);
  update(sockets[0], 1036, { teams, players: { home: { 10: "Ten", 2: "<img src=x>" }, away: {} } });
  assert.equal(elements["home-name"].textContent, "4hands");
  assert.equal(elements["away-name"].textContent, "Good Vibes");
  const rows = elements["home-players"].children;
  assert.equal(rows[0].children[0].textContent, "2");
  assert.equal(rows[0].children[1].textContent, "<img src=x>");
  assert.equal(rows[1].children[0].textContent, "10");
  assert.equal(elements["away-players"].children[0].textContent, "Roster unavailable");
  update(sockets[0], 1036, { teams, players: { home: { 7: "New" }, away: { 12: "Away" } } });
  assert.equal(elements["home-players"].children.length, 1);
  assert.equal(elements["home-players"].children[0].children[1].textContent, "New");
  assert.equal(elements["away-players"].children[0].children[1].textContent, "Away");
});

test("reconnects and accepts replay; invalid game does not connect", () => {
  const { sockets, timers, elements } = browser("?game_id=1036&name_mode=abbr");
  sockets[0].onclose();
  assert.equal(timers[0].delay, 3000);
  timers[0].callback();
  sockets[1].onopen();
  assert.equal(sockets[1].sent.game_id, "1036");
  update(sockets[1], 1036, { teams: { home_name: "Long name", home_abbr: "LN" }, players: {} });
  assert.equal(elements["home-name"].textContent, "LN");
  assert.equal(browser("?game_id=0").sockets.length, 0);
});

test("follow mode clears old rosters when active game changes", () => {
  const { sockets, elements } = browser("?game_id=active");
  sockets[0].onopen();
  assert.equal(sockets[0].sent.action, "follow");
  sockets[0].onmessage({ data: JSON.stringify({ type: "active_game", game_id: 1036, duration: 30 }) });
  update(sockets[0], 1036, { teams: { home_name: "First" }, players: { home: { 7: "Sam" } } });
  assert.equal(elements["home-players"].children[0].children[1].textContent, "Sam");
  sockets[0].onmessage({ data: JSON.stringify({ type: "active_game", game_id: null, duration: null }) });
  assert.equal(elements["home-name"].textContent, "HOME");
  assert.equal(elements["home-players"].children[0].textContent, "Roster unavailable");
});
