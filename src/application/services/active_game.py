"""Own at most one supervised live game independently of the listener."""

import asyncio
from collections.abc import Awaitable, Callable

from src.application.ports import LiveSession


class ActiveGameManager:
    """Serialize game switches and observe completion of every session task."""

    def __init__(
        self,
        session: LiveSession,
        duration: int,
        announce: Callable[[int | None, int | None], Awaitable[None]],
    ):
        self._session = session
        self._duration = duration
        self._announce = announce
        self._lock = asyncio.Lock()
        self._task: asyncio.Task[None] | None = None
        self._watcher: asyncio.Task[None] | None = None
        self.game_id: int | None = None

    async def start(self, game_id: int) -> None:
        """Stop the previous game before starting the requested game."""
        async with self._lock:
            if self.game_id == game_id and self._task is not None and not self._task.done():
                return
            await self._stop_locked()
            try:
                await self._announce(game_id, self._duration)
            except BaseException:
                # Announcement can be interrupted after followers saw the new ID.
                try:
                    await self._announce(None, None)
                except Exception as error:
                    print(f"Error clearing active game: {error}")
                raise
            self.game_id = game_id
            task = asyncio.create_task(self._session.run(game_id, self._duration))
            self._task = task
            self._watcher = asyncio.create_task(self._watch(task))

    async def stop(self) -> None:
        """Wait for cancellation and cleanup before reporting no active game."""
        async with self._lock:
            await self._stop_locked()

    async def _stop_locked(self) -> None:
        task, watcher = self._task, self._watcher
        cancellation: asyncio.CancelledError | None = None
        if task is not None:
            task.cancel()
            completion = asyncio.gather(task, return_exceptions=True)
            try:
                results = await asyncio.shield(completion)
            except asyncio.CancelledError as error:
                cancellation = error
                results = await completion
            if isinstance(results[0], Exception):
                print(f"Active game failed: {results[0]}")
        if watcher is not None:
            watcher.cancel()
            await asyncio.gather(watcher, return_exceptions=True)
        self._task = None
        self._watcher = None
        if self.game_id is not None:
            self.game_id = None
            await self._announce(None, None)
        if cancellation is not None:
            raise cancellation

    async def _watch(self, task: asyncio.Task[None]) -> None:
        try:
            await asyncio.shield(task)
        except asyncio.CancelledError:
            if not task.done():
                raise
        except Exception as error:
            print(f"Active game failed: {error}")
        async with self._lock:
            if self._task is task:
                self._task = None
                self._watcher = None
                self.game_id = None
                await self._announce(None, None)
