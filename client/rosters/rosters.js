"use strict";

const params = new URLSearchParams(window.location.search);
const FOLLOW = params.get("game_id") === "active";
const GAME_ID = window.StreamClient.normalizeGameId(params.get("game_id"));
const WS_URL = params.get("ws") || "ws://localhost:8765";
const NAME_MODE = (params.get("name_mode") || "full").toLowerCase();
window.StreamClient.setTeamColors(params);

function renderTeam(payload, side) {
  document.getElementById(`${side}-name`).textContent =
    window.StreamClient.teamName(payload.teams, side, NAME_MODE);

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

function clearGame() {
  renderTeam({}, "home");
  renderTeam({}, "away");
}

if (GAME_ID || FOLLOW) {
  window.StreamClient.connectGame({
    gameId: GAME_ID, follow: FOLLOW, url: WS_URL,
    onUpdate: (payload) => { renderTeam(payload, "home"); renderTeam(payload, "away"); },
    onActive: clearGame,
    onClose: () => { if (FOLLOW) clearGame(); },
  });
} else console.error("Set a valid positive game_id in the URL");
