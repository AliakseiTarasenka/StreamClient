const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function browser() {
  const elements = {};
  const sockets = [];
  function element() {
    return {
      children: [], listeners: {}, value: "", disabled: false, content: "",
      set textContent(value) { this.content = value; this.children = []; },
      get textContent() { return this.content; },
      appendChild(child) { this.children.push(child); },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      setAttribute(name, value) { this[name] = value; },
    };
  }
  class Socket {
    static OPEN = 1;
    constructor() { this.readyState = 1; this.sent = []; sockets.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.onclose(); }
  }
  vm.runInNewContext(fs.readFileSync("client/control/control.js", "utf8"), {
    URLSearchParams, URL, Date, WebSocket: Socket,
    window: { location: { search: "" } },
    document: { getElementById(id) { return elements[id] ||= element(); }, createElement: element },
    console, setTimeout() {},
  });
  return { elements, socket: sockets[0] };
}

test("control previews before starting and includes the per-run token", () => {
  const { elements, socket } = browser();
  socket.onopen();
  elements.date.value = "2025-10-05";
  elements.load.listeners.click();
  assert.equal(socket.sent.at(-1).action, "schedule");
  socket.onmessage({ data: JSON.stringify({ type: "schedule", date: "2025-10-05", games: [
    { game_id: 1042, home_team: "Home", away_team: "Away" },
  ] }) });
  elements.token.value = "secret";
  elements.games.children[0].listeners.click();
  assert.equal(elements.start.disabled, true);
  assert.equal(socket.sent.at(-1).action, "preview");
  assert.equal(socket.sent.at(-1).token, "secret");
  socket.onmessage({ data: JSON.stringify({ type: "preview", game_id: 1042,
    payload: { teams: { home_name: "Home" }, players: { home: { 7: "Sam" } } },
  }) });
  assert.equal(elements.start.disabled, false);
  assert.equal(elements.rosters.children[0].children[1].children[0].textContent, "7  Sam");
  elements.start.listeners.click();
  assert.equal(socket.sent.at(-1).action, "start_game");
  assert.equal(socket.sent.at(-1).game_id, 1042);
  elements.stop.listeners.click();
  assert.equal(socket.sent.at(-1).action, "stop_game");
});

test("missing token gives clear guidance, and the token visibility can be toggled", () => {
  const { elements, socket } = browser();
  socket.onopen();
  elements.date.value = "2025-10-05";
  socket.onmessage({ data: JSON.stringify({ type: "schedule", date: "2025-10-05", games: [
    { game_id: 1042, home_team: "Home", away_team: "Away" },
  ] }) });
  elements.games.children[0].listeners.click();
  assert.match(elements.status.textContent, /token printed in the terminal/);
  assert.match(elements.selection.textContent, /select the match again/);
  elements.token.type = "password";
  elements["toggle-token"].listeners.click();
  assert.equal(elements.token.type, "text");
  assert.equal(elements["toggle-token"]["aria-pressed"], "true");
  elements["toggle-token"].listeners.click();
  assert.equal(elements.token.type, "password");
});
