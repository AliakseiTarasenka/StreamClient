import asyncio
from collections import OrderedDict
from dataclasses import asdict
from datetime import date
import json
import re
import secrets

from websockets.asyncio.server import Server, ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from src.application.ports import ActiveGameControl, GamePreview, ScheduleQuery


class WebSocketGameServer:
    """Transport for game subscriptions, ordered snapshots, and live updates."""

    def __init__(
        self,
        host: str = "localhost",
        port: int = 8765,
        *,
        send_timeout: float = 5,
        schedule_query: ScheduleQuery | None = None,
        preview_query: GamePreview | None = None,
        control_token: str | None = None,
        max_snapshots: int = 64,
        max_snapshot_bytes: int = 16 * 1024 * 1024,
    ):
        if max_snapshots < 1 or max_snapshot_bytes < 1:
            raise ValueError("Snapshot cache limits must be positive")
        self.host = host
        self.port = port
        self._send_timeout = send_timeout
        self._schedule_query = schedule_query
        self._preview_query = preview_query
        self._control_token = control_token
        self.controller: ActiveGameControl | None = None
        self._running = False
        self._server: Server | None = None
        self._clients: set[ServerConnection] = set()
        self._subscriptions: dict[ServerConnection, int] = {}
        self._followers: set[ServerConnection] = set()
        self._active_game: int | None = None
        self._active_duration: int | None = None
        self._snapshots: OrderedDict[int, str] = OrderedDict()
        self._snapshot_bytes = 0
        self._max_snapshots = max_snapshots
        self._max_snapshot_bytes = max_snapshot_bytes
        # Subscriptions and broadcasts share an ordering boundary: replay cannot
        # deliver an old snapshot after a more recent live update.
        self._delivery_lock = asyncio.Lock()
        self._stop_lock = asyncio.Lock()
        self._shutdown_event = asyncio.Event()

    def _remove_client(self, websocket: ServerConnection) -> None:
        self._clients.discard(websocket)
        self._subscriptions.pop(websocket, None)
        self._followers.discard(websocket)

    async def handle_client(self, websocket: ServerConnection) -> None:
        """Handle requests until the peer disconnects or the listener closes."""
        self._clients.add(websocket)
        client_addr = websocket.remote_address
        print(f"[WS] Client connected: {client_addr}")
        try:
            async for message in websocket:
                await self.handle_message(websocket, message)
        except ConnectionClosed:
            print(f"[WS] Client disconnected: {client_addr}")
        finally:
            self._remove_client(websocket)

    @staticmethod
    def _parse_game_id(value: object) -> int | None:
        if isinstance(value, bool):
            return None
        if isinstance(value, int):
            return value if value > 0 else None
        if isinstance(value, str) and value.isascii() and value.isdecimal():
            try:
                game_id = int(value)
            except ValueError:
                # Also rejects strings exceeding Python's integer digit limit.
                return None
            return game_id if game_id > 0 else None
        return None

    async def _send(self, websocket: ServerConnection, message: str) -> None:
        async with asyncio.timeout(self._send_timeout):
            await websocket.send(message)

    async def handle_message(self, websocket: ServerConnection, message: str | bytes) -> None:
        """Validate a subscription, acknowledge it, then replay its latest snapshot."""
        try:
            data = json.loads(message)
        except ValueError:
            # Includes malformed JSON, invalid UTF-8, and oversized JSON integers.
            await self._send(websocket, json.dumps({"error": "Invalid JSON"}))
            return

        if not isinstance(data, dict):
            await self._send(websocket, json.dumps({"error": "Request must be a JSON object"}))
            return
        if data.get("action") == "schedule":
            await self._handle_schedule(websocket, data.get("date"))
            return
        if data.get("action") == "follow":
            async with self._delivery_lock:
                self._subscriptions.pop(websocket, None)
                self._followers.add(websocket)
                await self._send(websocket, self._active_message())
                snapshot = (
                    self._snapshots.get(self._active_game)
                    if self._active_game is not None
                    else None
                )
                if snapshot is not None and self._active_game is not None:
                    self._snapshots.move_to_end(self._active_game)
                    await self._send(websocket, snapshot)
            return
        if data.get("action") in ("preview", "start_game", "stop_game"):
            await self._handle_control(websocket, data)
            return
        if data.get("action") != "subscribe":
            await self._send(websocket, json.dumps({"error": "Unknown action"}))
            return
        game_id = self._parse_game_id(data.get("game_id"))
        if game_id is None:
            await self._send(websocket, json.dumps({"error": "Invalid game_id"}))
            return

        async with self._delivery_lock:
            await self._send(websocket, json.dumps({"status": "subscribed", "game_id": game_id}))
            self._followers.discard(websocket)
            self._subscriptions[websocket] = game_id
            snapshot = self._snapshots.get(game_id)
            if snapshot is not None:
                self._snapshots.move_to_end(game_id)
                await self._send(websocket, snapshot)
        print(f"[WS] Client subscribed to game {game_id}")

    def _active_message(self) -> str:
        return json.dumps(
            {"type": "active_game", "game_id": self._active_game, "duration": self._active_duration}
        )

    def configure_control(self, token: str, controller: ActiveGameControl) -> None:
        """Enable authenticated game control for the lifetime of this server."""
        self._control_token = token
        self.controller = controller

    def _drop_snapshot(self, game_id: int) -> None:
        snapshot = self._snapshots.pop(game_id, None)
        if snapshot is not None:
            self._snapshot_bytes -= len(snapshot.encode("utf-8"))

    def _cache_snapshot(self, game_id: int, message: str) -> None:
        self._drop_snapshot(game_id)
        size = len(message.encode("utf-8"))
        if size > self._max_snapshot_bytes:
            return
        while self._snapshots and (
            len(self._snapshots) >= self._max_snapshots
            or self._snapshot_bytes + size > self._max_snapshot_bytes
        ):
            self._drop_snapshot(next(iter(self._snapshots)))
        self._snapshots[game_id] = message
        self._snapshot_bytes += size

    async def set_active_game(self, game_id: int | None, duration: int | None) -> None:
        """Atomically switch followers and invalidate cached snapshots for the new run."""
        async with self._delivery_lock:
            self._active_game, self._active_duration = game_id, duration
            if game_id is not None:
                self._drop_snapshot(game_id)
            clients = tuple(self._followers)
            results = await asyncio.gather(
                *(self._send(client, self._active_message()) for client in clients),
                return_exceptions=True,
            )
            for client, result in zip(clients, results):
                if isinstance(result, BaseException):
                    self._remove_client(client)

    async def _handle_control(self, websocket: ServerConnection, data: dict) -> None:
        token = data.get("token")
        if (
            self._control_token is None
            or not isinstance(token, str)
            or not token.isascii()
            or not secrets.compare_digest(token, self._control_token)
        ):
            await self._send(websocket, json.dumps({"error": "Control unauthorized"}))
            return
        action = data["action"]
        game_id = self._parse_game_id(data.get("game_id")) if action != "stop_game" else None
        if action != "stop_game" and game_id is None:
            await self._send(websocket, json.dumps({"error": "Invalid game_id"}))
            return
        try:
            if action == "preview" and self._preview_query is not None and game_id is not None:
                async with asyncio.timeout(10):
                    state = await self._preview_query.get_game_events(game_id)
                response = {"type": "preview", "game_id": game_id, "payload": state.to_dict()}
            elif action == "start_game" and self.controller is not None and game_id is not None:
                await self.controller.start(game_id)
                response = {"type": "control", "status": "started", "game_id": game_id}
            elif action == "stop_game" and self.controller is not None:
                await self.controller.stop()
                response = {"type": "control", "status": "stopped"}
            else:
                response = {"error": "Control unavailable"}
        except Exception as error:
            print(f"[WS] Control request failed: {error}")
            response = {"error": "Control request failed"}
        await self._send(websocket, json.dumps(response))

    async def _handle_schedule(self, websocket: ServerConnection, value: object) -> None:
        """Serve a date query without altering the peer's game subscription."""
        if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            await self._send(websocket, json.dumps({"error": "Invalid date"}))
            return
        try:
            date.fromisoformat(value)
        except ValueError:
            await self._send(websocket, json.dumps({"error": "Invalid date"}))
            return
        if self._schedule_query is None:
            await self._send(websocket, json.dumps({"error": "Schedule unavailable"}))
            return
        try:
            async with asyncio.timeout(10):
                games = await self._schedule_query.get_schedule_games(value)
            message = json.dumps(
                {"type": "schedule", "date": value, "games": list(map(asdict, games))}
            )
        except Exception as error:
            print(f"[WS] Schedule query failed: {error}")
            await self._send(websocket, json.dumps({"error": "Schedule unavailable"}))
            return
        await self._send(websocket, message)

    async def broadcast_game_update(self, game_id: int, current_state: dict) -> None:
        """Cache an immutable envelope and attempt delivery to every matching subscriber.

        Closed peers are removed. Other failures propagate after every selected
        send completes; the polling service owns retries and may duplicate updates.
        """
        message = json.dumps({"type": "game_update", "game_id": game_id, "payload": current_state})
        async with self._delivery_lock:
            self._cache_snapshot(game_id, message)
            clients = tuple(
                client
                for client in self._clients
                if self._subscriptions.get(client) == game_id
                or (client in self._followers and self._active_game == game_id)
            )
            results = await asyncio.gather(
                *(self._send(client, message) for client in clients), return_exceptions=True
            )
            failure: BaseException | None = None
            sent_count = 0
            for client, result in zip(clients, results):
                if isinstance(result, ConnectionClosed):
                    self._remove_client(client)
                elif isinstance(result, BaseException):
                    failure = failure or result
                else:
                    sent_count += 1
            if failure is not None:
                raise failure
        print(f"[WS] Broadcasted game {game_id} update to {sent_count} clients")

    def request_shutdown(self) -> None:
        """Request normal completion; process signal ownership belongs to the caller."""
        self._shutdown_event.set()

    async def start(self) -> None:
        """Run the listener until shutdown or cancellation, releasing it on every exit."""
        self._shutdown_event.clear()
        primary_error: BaseException | None = None
        try:
            self._server = await serve(self.handle_client, self.host, self.port)
            self._running = True
            print(f"[WS] Server started on ws://{self.host}:{self.port}")
            await self._shutdown_event.wait()
        except BaseException as error:
            primary_error = error
            raise
        finally:
            try:
                await self.stop()
            except Exception as error:
                if primary_error is None:
                    raise
                print(f"[WS] Error during shutdown: {error}")

    async def stop(self) -> None:
        """Close the listener and all peers; safe after partial startup or prior cleanup."""
        async with self._stop_lock:
            self._shutdown_event.set()
            self._running = False
            if self._server is not None:
                self._server.close()
                await self._server.wait_closed()
            self._clients.clear()
            self._subscriptions.clear()
            self._followers.clear()
            self._snapshots.clear()
            self._snapshot_bytes = 0
            self._active_game = None
            self._active_duration = None
