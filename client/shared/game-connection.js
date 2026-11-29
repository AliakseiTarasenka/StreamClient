"use strict";

window.StreamClient = window.StreamClient || {};
Object.assign(window.StreamClient, (() => {
  function normalizeGameId(raw) {
    const input = (raw || "").trim();
    const number = Number(input);
    return /^[0-9]+$/.test(input) && Number.isSafeInteger(number) && number > 0
      ? String(number) : null;
  }
  function connectGame({ gameId, follow = false, url, onUpdate, onOpen = () => {},
                         onClose = () => {}, onActive = () => {} }) {
    let activeId = null;
    function connect() {
      let ws;
      try { ws = new WebSocket(url); }
      catch (error) { console.error("Invalid WebSocket URL:", error); return; }
      ws.onopen = () => {
        ws.send(JSON.stringify(follow ? { action: "follow" } : { action: "subscribe", game_id: gameId }));
        onOpen();
      };
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.error) console.error("Server error:", data.error);
          else if (follow && data.type === "active_game") {
            activeId = data.game_id === null ? null : String(data.game_id);
            onActive(data.game_id, data.duration);
          } else if (data.type === "game_update" && String(data.game_id) === (follow ? activeId : gameId) &&
                   data.payload && typeof data.payload === "object" && !Array.isArray(data.payload)) {
            onUpdate(data.payload);
          }
        } catch (error) { console.error("Invalid WebSocket message:", error); }
      };
      ws.onclose = () => { activeId = null; onClose(); setTimeout(connect, 3000); };
      ws.onerror = () => ws.close();
    }
    connect();
  }
  return { normalizeGameId, connectGame };
})());
