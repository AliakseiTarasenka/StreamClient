"use strict";

const params = new URLSearchParams(window.location.search);
const rawGameId = (params.get("game_id") || "").trim();
// The server emits IDs as JSON numbers, so comparisons require a safe integer.
const gameNumber = Number(rawGameId);
const GAME_ID = /^[0-9]+$/.test(rawGameId) && Number.isSafeInteger(gameNumber) && gameNumber > 0
  ? String(gameNumber) : null;
const WS_URL = params.get("ws") || "ws://localhost:8765";
const NAME_MODE = (params.get("name_mode") || "abbr").toLowerCase();
const durationParam = params.get("duration");
const GAME_DURATION_SEC = durationParam === null ? 1500 : Number(durationParam);
const COLORS = {
  red: ["#f43f5e", "#ffffff"],
  blue: ["#38bdf8", "#082f49"],
  black: ["#111827", "#ffffff"],
  white: ["#ffffff", "#111827"],
  green: ["#22c55e", "#052e16"],
  orange: ["#fb923c", "#431407"],
};

function setTeamColor(side, fallback) {
  const name = (params.get(`${side}_color`) || fallback).trim().toLowerCase();
  const known = Object.prototype.hasOwnProperty.call(COLORS, name);
  const color = known ? COLORS[name] : COLORS[fallback];
  if (!known) console.warn(`Unknown ${side} color: ${name}; using ${fallback}`);
  const style = document.documentElement.style;
  style.setProperty(`--${side}-color`, color[0]);
  style.setProperty(`--${side}-text`, color[1]);
  document.documentElement.classList.toggle(`${side}-black`, (known ? name : fallback) === "black");
}

setTeamColor("home", "white");
setTeamColor("away", "black");

const homeNameEl = document.getElementById("home-name");
const awayNameEl = document.getElementById("away-name");
const homeScoreEl = document.getElementById("home-score");
const awayScoreEl = document.getElementById("away-score");
const clockEl = document.getElementById("game-clock");
const bannerEl = document.getElementById("goal-banner");
const badgeEl = document.getElementById("goal-badge");
const goalTextEl = document.getElementById("goal-text");
let clockState = null;
let lastPointSignature = null;
let bannerTimer = null;

function status(message) {
  if (message) console.info(message);
}

function cleanText(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

function timingInteger(value) {
  if (typeof value === "string") {
    value = value.trim();
    if (!/^[+-]?[0-9]+$/.test(value)) return null;
    value = Number(value);
  }
  return Number.isSafeInteger(value) ? value : null;
}

function teamName(teams, side) {
  const abbr = cleanText(teams?.[`${side}_abbr`]);
  const full = cleanText(teams?.[`${side}_name`]);
  return (NAME_MODE === "full" ? full || abbr : abbr || full) || side.toUpperCase();
}

// Python's round() uses ties to even, unlike Math.round().
function roundEven(value) {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction === 0.5) return lower % 2 === 0 ? lower : lower + 1;
  return Math.round(value);
}

function tickClock() {
  if (!clockState) {
    clockEl.textContent = "--:--";
    clockEl.classList.remove("stopped");
    return;
  }
  let remaining = GAME_DURATION_SEC - Math.ceil(clockState.gameTime / 10);
  if (!clockState.stopped) {
    remaining -= roundEven(Date.now() / 1000) - roundEven(clockState.timestamp / 10);
  }
  remaining = Math.max(0, Math.floor(remaining));
  const minutes = String(Math.floor(remaining / 60)).padStart(2, "0");
  const seconds = String(remaining % 60).padStart(2, "0");
  clockEl.textContent = `${minutes}:${seconds}`;
  clockEl.classList.toggle("stopped", clockState.stopped);
}

function updateUI(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
  const home = teamName(payload.teams, "home");
  const away = teamName(payload.teams, "away");
  homeNameEl.textContent = home;
  awayNameEl.textContent = away;
  homeScoreEl.textContent = cleanText(payload.home_score) || "0";
  awayScoreEl.textContent = cleanText(payload.away_score) || "0";

  const gameTime = timingInteger(payload.game_time);
  const stopped = payload.game_stopped;
  const validStopped = typeof stopped === "boolean";
  const timestamp = timingInteger(payload.game_stopwatch_timestamp);
  clockState = gameTime !== null && validStopped && (stopped || timestamp !== null)
    ? { gameTime, timestamp, stopped }
    : null;
  tickClock();

  // Match the parser's first event with the greatest timestamp, including ties.
  let latest = null;
  if (Array.isArray(payload.events)) {
    for (const event of payload.events) {
      if (event && Number.isSafeInteger(event.event_time) &&
          (!latest || event.event_time > latest.event_time)) latest = event;
    }
  }
  if (!latest) {
    if (bannerTimer !== null) clearTimeout(bannerTimer);
    bannerTimer = null;
    lastPointSignature = null;
    bannerEl.hidden = true;
  } else {
    const team = cleanText(latest.team);
    const scorer = cleanText(latest.scorer);
    const assist = cleanText(latest.assist);
    const signature = JSON.stringify([
      latest.event_time, team, latest.home_score, latest.away_score, scorer, assist,
    ]);
    if (signature === lastPointSignature) return;
    lastPointSignature = signature;
    if (bannerTimer !== null) clearTimeout(bannerTimer);
    bannerEl.classList.remove("team-h", "team-a");
    goalTextEl.textContent = "";
    const name = team === "h" ? home : team === "a" ? away : "";
    if (name) bannerEl.classList.add(`team-${team}`);
    badgeEl.textContent = name ? `${name} POINT` : "POINT";
    if (scorer) {
      const strong = document.createElement("strong");
      strong.textContent = scorer;
      goalTextEl.appendChild(strong);
    }
    if (assist) {
      const span = document.createElement("span");
      span.className = "assist";
      span.textContent = scorer ? ` (Assist: ${assist})` : `Assist: ${assist}`;
      goalTextEl.appendChild(span);
    }
    bannerEl.hidden = false;
    bannerTimer = setTimeout(() => {
      bannerEl.hidden = true;
      bannerTimer = null;
    }, 5000);
  }
}

function connect() {
  let ws;
  try {
    ws = new WebSocket(WS_URL);
  } catch (error) {
    status("Invalid WebSocket URL");
    console.error(error);
    return;
  }
  ws.onopen = () => {
    status("Waiting for game data…");
    ws.send(JSON.stringify({ action: "subscribe", game_id: GAME_ID }));
  };
  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.error) {
        status(`Server error: ${data.error}`);
      } else if (data.type === "game_update" && String(data.game_id) === GAME_ID &&
                 data.payload && typeof data.payload === "object" && !Array.isArray(data.payload)) {
        updateUI(data.payload);
        status("");
      }
    } catch (error) {
      console.error("Invalid WebSocket message:", error);
    }
  };
  ws.onclose = () => {
    clockState = null;
    tickClock();
    status("Disconnected — reconnecting…");
    setTimeout(connect, 3000);
  };
  ws.onerror = () => ws.close();
}

if (!GAME_ID) {
  status("Set a valid positive game_id in the URL");
} else if (!Number.isSafeInteger(GAME_DURATION_SEC) || GAME_DURATION_SEC <= 0) {
  status("Set duration to a positive whole number of seconds");
} else {
  setInterval(tickClock, 250);
  connect();
}
