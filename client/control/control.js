"use strict";
const els = Object.fromEntries(["token", "date", "load", "games", "selection", "rosters", "start", "stop", "status"].map((id) => [id, document.getElementById(id)]));
const params = new URLSearchParams(window.location.search);
const wsUrl = params.get("ws") || "ws://localhost:8765";
let socket = null;
let selectedGame = null;
let previewedGame = null;
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
els.date.value = today();
function send(action, fields = {}) {
  if (!socket || socket.readyState !== WebSocket.OPEN) { els.status.textContent = "Disconnected — wait for the server to reconnect."; return false; }
  if (["preview", "start_game", "stop_game"].includes(action) && !els.token.value.trim()) {
    els.status.textContent = "Enter the control token printed in the terminal."; return false;
  }
  socket.send(JSON.stringify({ action, ...fields, token: els.token.value.trim() }));
  return true;
}
function showGames(games) {
  els.games.textContent = "";
  if (!games.length) { els.games.textContent = "No matches for this date."; return; }
  for (const game of games) {
    const button = document.createElement("button");
    button.textContent = `${game.time || ""}  ${game.home_team || game.home_abbr || "Home"} vs ${game.away_team || game.away_abbr || "Away"}  (#${game.game_id})`;
    button.addEventListener("click", () => {
      selectedGame = game.game_id; previewedGame = null; els.start.disabled = true;
      els.rosters.textContent = ""; els.selection.textContent = `Loading game ${selectedGame}…`;
      if (!send("preview", { game_id: selectedGame })) {
        els.selection.textContent = "Enter your control token and select the match again.";
      }
    });
    els.games.appendChild(button);
  }
}
function showPreview(payload, gameId) {
  if (String(gameId) !== String(selectedGame)) return;
  previewedGame = gameId;
  els.selection.textContent = `Game ${gameId}`;
  els.rosters.textContent = "";
  for (const side of ["home", "away"]) {
    const section = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = payload.teams?.[`${side}_name`] || payload.teams?.[`${side}_abbr`] || side.toUpperCase();
    section.appendChild(title);
    const list = document.createElement("ul");
    const players = Object.entries(payload.players?.[side] || {}).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
    if (!players.length) { const item = document.createElement("li"); item.textContent = "Roster unavailable"; list.appendChild(item); }
    for (const [number, name] of players) { const item = document.createElement("li"); item.textContent = `${number}  ${name}`; list.appendChild(item); }
    section.appendChild(list); els.rosters.appendChild(section);
  }
  els.start.disabled = false;
}
function connect() {
  let parsed;
  try { parsed = new URL(wsUrl); } catch (_) { els.status.textContent = "Invalid WebSocket URL"; return; }
  if (parsed.protocol !== "ws:" || !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
    els.status.textContent = "Control requires a local WebSocket address."; return;
  }
  try { socket = new WebSocket(wsUrl); } catch (_) { els.status.textContent = "Invalid WebSocket URL"; return; }
  socket.onopen = () => { els.status.textContent = "Connected"; socket.send(JSON.stringify({ action: "follow" })); };
  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.error) els.status.textContent = data.error === "Control unauthorized"
        ? "Token not recognized. Copy the current token from the StreamClient terminal."
        : data.error;
      else if (data.type === "schedule" && data.date === els.date.value && Array.isArray(data.games)) showGames(data.games);
      else if (data.type === "preview") showPreview(data.payload, data.game_id);
      else if (data.type === "active_game") els.status.textContent = data.game_id === null ? "No active game" : `Active game: ${data.game_id}`;
    } catch (error) { console.error("Invalid server response:", error); }
  };
  socket.onclose = () => { els.status.textContent = "Disconnected — reconnecting…"; setTimeout(connect, 3000); };
  socket.onerror = () => socket.close();
}
els.load.addEventListener("click", () => send("schedule", { date: els.date.value }));
els.start.addEventListener("click", () => { if (previewedGame !== null) send("start_game", { game_id: previewedGame }); });
els.stop.addEventListener("click", () => send("stop_game"));
connect();

const tokenToggle = document.getElementById("toggle-token");
tokenToggle.addEventListener("click", () => {
  const showing = els.token.type === "password";
  els.token.type = showing ? "text" : "password";
  tokenToggle.textContent = showing ? "Hide" : "Show";
  tokenToggle.setAttribute("aria-pressed", String(showing));
  tokenToggle.setAttribute("aria-label", showing ? "Hide control token" : "Show control token");
});
