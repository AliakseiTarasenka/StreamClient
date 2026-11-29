"use strict";

const params = new URLSearchParams(window.location.search);
const requestedDate = params.get("date");
const wsUrl = params.get("ws") || "ws://localhost:8765";
const matchesEl = document.getElementById("matches");
const dateEl = document.getElementById("date");
const pageEl = document.getElementById("page");
const pageSize = 8;
let games = [];
let page = 0;
let currentDate = "";
let socket = null;

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function message(value) {
  matchesEl.textContent = "";
  const item = document.createElement("p");
  item.className = "message";
  item.textContent = value;
  matchesEl.appendChild(item);
  pageEl.textContent = "";
}
function cell(row, className, value) {
  const item = document.createElement("span");
  item.className = className;
  item.textContent = value === null || value === undefined ? "" : String(value);
  row.appendChild(item);
}
function render() {
  matchesEl.textContent = "";
  if (!games.length) { message("No matches for this date."); return; }
  const pages = Math.ceil(games.length / pageSize);
  page %= pages;
  for (const game of games.slice(page * pageSize, (page + 1) * pageSize)) {
    const row = document.createElement("div");
    row.className = "match";
    cell(row, "time", game.time);
    cell(row, "team", game.home_team || game.home_abbr || "Home");
    cell(row, "score", `${game.home_score ?? "–"} : ${game.away_score ?? "–"}`);
    cell(row, "team away", game.away_team || game.away_abbr || "Away");
    cell(row, "division", game.division);
    matchesEl.appendChild(row);
  }
  pageEl.textContent = pages > 1 ? `${page + 1} / ${pages}` : "";
}
function requestSchedule() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const nextDate = requestedDate || today();
  if (nextDate !== currentDate) {
    currentDate = nextDate;
    dateEl.textContent = currentDate;
    games = [];
    page = 0;
    message("Waiting for schedule…");
  }
  socket.send(JSON.stringify({ action: "schedule", date: currentDate }));
}
function connect() {
  try { socket = new WebSocket(wsUrl); }
  catch (error) { console.error("Invalid WebSocket URL:", error); message("Schedule unavailable."); return; }
  socket.onopen = requestSchedule;
  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.error) { console.error(data.error); games = []; message("Schedule unavailable."); }
      else if (data.type === "schedule" && data.date === currentDate && Array.isArray(data.games)) {
        games = data.games.filter((game) => game && typeof game === "object" && !Array.isArray(game));
        render();
      }
    } catch (error) { console.error("Invalid schedule message:", error); }
  };
  socket.onclose = () => { games = []; message("Schedule unavailable."); setTimeout(connect, 3000); };
  socket.onerror = () => socket.close();
}
if (requestedDate !== null && !validDate(requestedDate)) {
  message("Invalid date. Use YYYY-MM-DD.");
} else {
  connect();
  setInterval(requestSchedule, 60000);
  setInterval(() => { if (games.length > pageSize) { page++; render(); } }, 10000);
}
