"use strict";

const params = new URLSearchParams(window.location.search);
const rawGameId = (params.get("game_id") || "").trim();
const gameNumber = Number(rawGameId);
const GAME_ID = /^[0-9]+$/.test(rawGameId) && Number.isSafeInteger(gameNumber) && gameNumber > 0
  ? String(gameNumber) : null;
const WS_URL = params.get("ws") || "ws://localhost:8765";
const NAME_MODE = (params.get("name_mode") || "full").toLowerCase();
const COLORS = {
  red: ["#f43f5e", "#ffffff"], blue: ["#38bdf8", "#082f49"],
  black: ["#111827", "#ffffff"], white: ["#ffffff", "#111827"],
  green: ["#22c55e", "#052e16"], orange: ["#fb923c", "#431407"],
};

function setTeamColor(side, fallback) {
  const name = (params.get(`${side}_color`) || fallback).trim().toLowerCase();
  const known = Object.prototype.hasOwnProperty.call(COLORS, name);
  const color = COLORS[known ? name : fallback];
  if (!known) console.warn(`Unknown ${side} color: ${name}; using ${fallback}`);
  document.documentElement.style.setProperty(`--${side}-color`, color[0]);
  document.documentElement.style.setProperty(`--${side}-text`, color[1]);
  document.documentElement.classList.toggle(`${side}-black`, (known ? name : fallback) === "black");
}
setTeamColor("home", "white");
setTeamColor("away", "black");

function text(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

function renderTeam(payload, side) {
  const teams = payload.teams || {};
  const full = text(teams[`${side}_name`]);
  const abbr = text(teams[`${side}_abbr`]);
  document.getElementById(`${side}-name`).textContent =
    (NAME_MODE === "abbr" ? abbr || full : full || abbr) || side.toUpperCase();

  const list = document.getElementById(`${side}-players`);
  const roster = payload.players?.[side];
  const entries = roster && typeof roster === "object" && !Array.isArray(roster)
    ? Object.entries(roster).filter(([, name]) => typeof name === "string" && name.trim()) : [];
  entries.sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true }));
  list.textContent = "";
  if (!entries.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "Roster unavailable";
    list.appendChild(empty);
    return;
  }
  for (const [number, name] of entries) {
    const row = document.createElement("li");
    const numberEl = document.createElement("span");
    numberEl.className = "number";
    numberEl.textContent = number;
    const playerEl = document.createElement("span");
    playerEl.className = "player";
    playerEl.textContent = name;
    row.appendChild(numberEl);
    row.appendChild(playerEl);
    list.appendChild(row);
  }
}

function connect() {
  let ws;
  try { ws = new WebSocket(WS_URL); }
  catch (error) { console.error("Invalid WebSocket URL:", error); return; }
  ws.onopen = () => ws.send(JSON.stringify({ action: "subscribe", game_id: GAME_ID }));
  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.error) console.error("Server error:", data.error);
      else if (data.type === "game_update" && String(data.game_id) === GAME_ID &&
               data.payload && typeof data.payload === "object" && !Array.isArray(data.payload)) {
        renderTeam(data.payload, "home");
        renderTeam(data.payload, "away");
      }
    } catch (error) { console.error("Invalid WebSocket message:", error); }
  };
  ws.onclose = () => setTimeout(connect, 3000);
  ws.onerror = () => ws.close();
}

if (GAME_ID) connect();
else console.error("Set a valid positive game_id in the URL");
