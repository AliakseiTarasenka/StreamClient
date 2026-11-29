const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("client/schedule/schedule.js", "utf8");

function browser(query) {
  const elements = {};
  const sockets = [];
  const intervals = [];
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
    static OPEN = 1;
    constructor() { this.readyState = 1; sockets.push(this); }
    send(message) { this.sent = JSON.parse(message); }
    close() { this.onclose(); }
  }
  vm.runInNewContext(source, {
    URLSearchParams, Date, window: { location: { search: query } }, WebSocket: Socket,
    document: { getElementById(id) { return elements[id] ||= element(); }, createElement: element },
    console: { error() {} },
    setInterval(callback, delay) { intervals.push({ callback, delay }); },
    setTimeout(callback, delay) { timers.push({ callback, delay }); },
  });
  return { elements, sockets, intervals, timers };
}

test("date query renders safely, rotates pages and refreshes", () => {
  const { elements, sockets, intervals, timers } = browser("?date=2025-10-05");
  sockets[0].onopen();
  assert.deepEqual(sockets[0].sent, { action: "schedule", date: "2025-10-05" });
  const games = Array.from({ length: 9 }, (_, index) => ({
    time: "12:00", home_team: index ? `Home ${index}` : "<b>Home</b>",
    away_team: "Away", home_score: 1, away_score: 2, division: "Open",
  }));
  sockets[0].onmessage({ data: JSON.stringify({ type: "schedule", date: "2025-10-05", games }) });
  assert.equal(elements.matches.children.length, 8);
  assert.equal(elements.matches.children[0].children[1].textContent, "<b>Home</b>");
  assert.equal(elements.page.textContent, "1 / 2");
  intervals.find((item) => item.delay === 10000).callback();
  assert.equal(elements.matches.children.length, 1);
  assert.equal(elements.page.textContent, "2 / 2");
  intervals.find((item) => item.delay === 60000).callback();
  assert.equal(sockets[0].sent.date, "2025-10-05");
  sockets[0].onclose();
  assert.equal(elements.matches.children[0].textContent, "Schedule unavailable.");
  intervals.find((item) => item.delay === 10000).callback();
  assert.equal(elements.matches.children[0].textContent, "Schedule unavailable.");
  timers[0].callback();
  sockets[1].onopen();
  assert.equal(sockets[1].sent.date, "2025-10-05");
});

test("invalid date does not connect and an empty schedule is shown", () => {
  const invalid = browser("?date=2025-02-29");
  assert.equal(invalid.sockets.length, 0);
  assert.equal(invalid.elements.matches.children[0].textContent, "Invalid date. Use YYYY-MM-DD.");
  const valid = browser("?date=2025-10-05");
  valid.sockets[0].onopen();
  valid.sockets[0].onmessage({ data: JSON.stringify({ type: "schedule", date: "2025-10-05", games: [] }) });
  assert.equal(valid.elements.matches.children[0].textContent, "No matches for this date.");
});
