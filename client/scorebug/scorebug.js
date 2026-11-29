"use strict";

const params = new URLSearchParams(window.location.search);
const FOLLOW = params.get("game_id") === "active";
const GAME_ID = window.StreamClient.normalizeGameId(params.get("game_id"));
const WS_URL = params.get("ws") || "ws://localhost:8765";
const NAME_MODE = (params.get("name_mode") || "abbr").toLowerCase();
const durationParam = params.get("duration");
let GAME_DURATION_SEC = durationParam === null ? 1500 : Number(durationParam);
const { cleanText } = window.StreamClient;
window.StreamClient.setTeamColors(params);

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

function timingInteger(value) {
  if (typeof value === "string") {
    value = value.trim();
    if (!/^[+-]?[0-9]+$/.test(value)) return null;
    value = Number(value);
  }
  return Number.isSafeInteger(value) ? value : null;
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
  const home = window.StreamClient.teamName(payload.teams, "home", NAME_MODE);
  const away = window.StreamClient.teamName(payload.teams, "away", NAME_MODE);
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

function clearGame() {
  clockState = null;
  tickClock();
  homeNameEl.textContent = "---";
  awayNameEl.textContent = "---";
  homeScoreEl.textContent = "0";
  awayScoreEl.textContent = "0";
  bannerEl.hidden = true;
  if (bannerTimer !== null) clearTimeout(bannerTimer);
  bannerTimer = null;
  lastPointSignature = null;
}

if (!GAME_ID && !FOLLOW) {
  status("Set a valid positive game_id in the URL");
} else if (!Number.isSafeInteger(GAME_DURATION_SEC) || GAME_DURATION_SEC <= 0) {
  status("Set duration to a positive whole number of seconds");
} else {
  setInterval(tickClock, 250);
  window.StreamClient.connectGame({
    gameId: GAME_ID, follow: FOLLOW, url: WS_URL, onUpdate: updateUI,
    onActive: (_id, duration) => {
      clearGame();
      if (durationParam === null && Number.isSafeInteger(duration) && duration > 0) {
        GAME_DURATION_SEC = duration * 60;
      }
    },
    onOpen: () => status("Waiting for game data…"),
    onClose: () => {
      clockState = null;
      tickClock();
      if (FOLLOW) clearGame();
      status("Disconnected — reconnecting…");
    },
  });
}
