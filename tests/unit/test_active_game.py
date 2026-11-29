"""The active controller owns and observes each game's live session."""

import asyncio
from unittest.mock import AsyncMock

from src.application.services.active_game import ActiveGameManager


def test_switch_awaits_old_cleanup_and_stop_leaves_no_tasks():
    async def scenario():
        baseline = asyncio.all_tasks()
        events = []
        started = asyncio.Event()

        class Session:
            async def run(self, game_id, _duration):
                events.append(("start", game_id))
                started.set()
                try:
                    await asyncio.Event().wait()
                finally:
                    await asyncio.sleep(0)
                    events.append(("cleanup", game_id))

        announce = AsyncMock()
        manager = ActiveGameManager(Session(), 30, announce)
        await manager.start(1)
        await started.wait()
        started.clear()
        await manager.start(2)
        await started.wait()
        assert events.index(("cleanup", 1)) < events.index(("start", 2))
        await manager.stop()
        assert events[-1] == ("cleanup", 2)
        assert manager.game_id is None
        assert announce.await_args_list[-1].args == (None, None)
        assert asyncio.all_tasks() <= baseline

    asyncio.run(asyncio.wait_for(scenario(), 3))


def test_failed_service_is_observed_and_clears_active_game():
    async def scenario():
        stopped = asyncio.Event()

        class Session:
            async def run(self, _game_id, _duration):
                raise RuntimeError("polling failed")

        async def announce(game_id, _duration):
            if game_id is None:
                stopped.set()

        manager = ActiveGameManager(Session(), 30, announce)
        await manager.start(3)
        await stopped.wait()
        assert manager.game_id is None
        await manager.stop()

    asyncio.run(asyncio.wait_for(scenario(), 3))


def test_interrupted_stop_waits_for_game_cleanup():
    async def scenario():
        entered = asyncio.Event()
        cleaning = asyncio.Event()
        finish = asyncio.Event()

        class Session:
            async def run(self, _game_id, _duration):
                entered.set()
                try:
                    await asyncio.Event().wait()
                finally:
                    cleaning.set()
                    await finish.wait()

        announce = AsyncMock()
        manager = ActiveGameManager(Session(), 30, announce)
        await manager.start(1)
        await entered.wait()
        stopping = asyncio.create_task(manager.stop())
        await cleaning.wait()
        stopping.cancel()
        await asyncio.sleep(0)
        assert not stopping.done()
        finish.set()
        result = await asyncio.gather(stopping, return_exceptions=True)
        assert isinstance(result[0], asyncio.CancelledError)
        assert manager.game_id is None
        assert announce.await_args_list[-1].args == (None, None)

    asyncio.run(asyncio.wait_for(scenario(), 3))


def test_interrupted_announcement_clears_selection():
    async def scenario():
        entered = asyncio.Event()
        announcements = []

        async def announce(game_id, _duration):
            announcements.append(game_id)
            if game_id is not None:
                entered.set()
                await asyncio.Event().wait()

        manager = ActiveGameManager(AsyncMock(), 30, announce)
        starting = asyncio.create_task(manager.start(1))
        await entered.wait()
        starting.cancel()
        result = await asyncio.gather(starting, return_exceptions=True)
        assert isinstance(result[0], asyncio.CancelledError)
        assert announcements == [1, None]
        assert manager.game_id is None

    asyncio.run(asyncio.wait_for(scenario(), 3))
