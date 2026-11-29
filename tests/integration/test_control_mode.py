"""Exercise a running control server, follower and real live-session supervision."""

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve

from main import create_live_session
from src.application.services.active_game import ActiveGameManager
from src.domain.models.game_state import GameState
from src.infrastructure.websocket.server import WebSocketGameServer


def test_control_switches_one_live_game_and_closes_all_tasks():
    async def scenario():
        baseline = asyncio.all_tasks()
        cleaned = []

        async def clock(game_id, _duration):
            try:
                await asyncio.Event().wait()
            finally:
                cleaned.append(game_id)

        async def fetch(game_id):
            return GameState(game_id, home_team_name=f"Game {game_id}")

        service = SimpleNamespace(
            run_game_clock=clock,
            get_game_events=AsyncMock(side_effect=fetch),
            persist_game_state=AsyncMock(),
        )
        server = WebSocketGameServer(preview_query=service, control_token="test-token")
        live = create_live_session(service, SimpleNamespace(), 0.01, server, include_server=False)
        manager = ActiveGameManager(live, 30, server.set_active_game)
        server.controller = manager
        try:
            async with serve(server.handle_client, "127.0.0.1", 0) as listener:
                port = listener.sockets[0].getsockname()[1]
                async with (
                    connect(f"ws://127.0.0.1:{port}") as follower,
                    connect(f"ws://127.0.0.1:{port}") as control,
                ):
                    await follower.send(json.dumps({"action": "follow"}))
                    assert json.loads(await follower.recv())["game_id"] is None
                    for game_id in (1036, 1042):
                        await control.send(
                            json.dumps(
                                {"action": "start_game", "game_id": game_id, "token": "test-token"}
                            )
                        )
                        active = json.loads(await follower.recv())
                        # Switching first announces the previous game's stop.
                        if active["game_id"] is None:
                            active = json.loads(await follower.recv())
                        assert active["game_id"] == game_id
                        assert json.loads(await control.recv())["status"] == "started"
                        update = json.loads(await asyncio.wait_for(follower.recv(), 2))
                        assert update["game_id"] == game_id
                    assert cleaned == [1036]
                    await control.send(json.dumps({"action": "stop_game", "token": "test-token"}))
                    assert json.loads(await follower.recv())["game_id"] is None
                    assert json.loads(await control.recv())["status"] == "stopped"
                    assert cleaned == [1036, 1042]
        finally:
            await manager.stop()
        await asyncio.sleep(0)
        assert asyncio.all_tasks() <= baseline

    asyncio.run(asyncio.wait_for(scenario(), 10))
