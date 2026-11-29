import asyncio
from collections import OrderedDict
import json
from functools import wraps
from time import monotonic
from typing import Optional, Dict, Any

import httpx

from src.infrastructure.api.config import APIConfig


class CacheManager:
    """Monotonic TTL cache bounded by entry count and UTF-8 payload size."""

    def __init__(
        self, ttl_seconds: int = 5, *, max_entries: int = 256, max_bytes: int = 16 * 1024 * 1024
    ):
        if max_entries < 1 or max_bytes < 1:
            raise ValueError("Cache limits must be positive")
        self.cache: OrderedDict[str, tuple[str, float, int]] = OrderedDict()
        self.ttl = ttl_seconds
        self.max_entries = max_entries
        self.max_bytes = max_bytes
        self._bytes = 0

    def _remove(self, key: str) -> None:
        _, _, size = self.cache.pop(key)
        self._bytes -= size

    def _expire(self, now: float) -> None:
        for key, (_, timestamp, _) in list(self.cache.items()):
            if now - timestamp >= self.ttl:
                self._remove(key)

    def get(self, key: str) -> Optional[str]:
        self._expire(monotonic())
        if key in self.cache:
            value, _, _ = self.cache[key]
            self.cache.move_to_end(key)
            return value
        return None

    def set(self, key: str, value: str) -> None:
        now = monotonic()
        self._expire(now)
        if key in self.cache:
            self._remove(key)
        size = len(key.encode("utf-8")) + len(value.encode("utf-8"))
        if size > self.max_bytes:
            return
        while self.cache and (
            len(self.cache) >= self.max_entries or self._bytes + size > self.max_bytes
        ):
            self._remove(next(iter(self.cache)))
        self.cache[key] = (value, now, size)
        self._bytes += size

    def invalidate(self, pattern: Optional[str] = None) -> None:
        if pattern:
            keys = [k for k in self.cache if pattern in k]
            for k in keys:
                self._remove(k)
        else:
            self.cache.clear()
            self._bytes = 0

    def size(self) -> int:
        self._expire(monotonic())
        return len(self.cache)


class APIClient:
    """Base API client with HTTP connection pooling and config support"""

    def __init__(
        self,
        base_url: str | httpx.URL,
        headers: Dict[str, Any] | None = None,
        timeout: int = 30,
        max_connections: int = 100,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        # Load config if not provided
        config = APIConfig()

        self.base_url = base_url or config.api_default_url
        self.headers = headers or config.default_headers

        # init NON-BLOCKING async HTTP client
        self._client = httpx.AsyncClient(
            limits=httpx.Limits(max_connections=max_connections, max_keepalive_connections=20),
            timeout=httpx.Timeout(timeout),
            transport=transport,
        )

    async def post(self, data: dict) -> str:
        """Make POST request"""
        response = await self._client.post(self.base_url, data=data, headers=self.headers)
        response.raise_for_status()
        return response.text

    async def close(self):
        await self._client.aclose()

    # Support usage such as: async with APIClient(base_url="...") as client.
    async def __aenter__(self):
        return self

    # automatically close Httpx connection
    async def __aexit__(self, exc_type, exc_val, exc_tb):
        await self.close()


class APIClientPool(APIClient):
    """API client with caching capabilities"""

    def __init__(
        self,
        base_url: str | httpx.URL,
        timeout: int = 30,
        max_connections: int = 100,
        cache_ttl: int = 5,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        super().__init__(
            base_url, timeout=timeout, max_connections=max_connections, transport=transport
        )
        self.cache = CacheManager(ttl_seconds=cache_ttl)

    def _make_cache_key(self, data: dict) -> str:
        return f"{self.base_url}:{json.dumps(data, sort_keys=True)}"

    async def post(self, data: dict, use_cache: bool = True) -> str:
        if not use_cache:
            return await super().post(data)

        cache_key = self._make_cache_key(data)
        cached = self.cache.get(cache_key)
        if cached is not None:
            return cached

        result = await super().post(data)
        self.cache.set(cache_key, result)
        return result

    def invalidate_cache(self, pattern: Optional[str] = None):
        self.cache.invalidate(pattern)

    def get_cache_stats(self) -> dict:
        return {"size": self.cache.size(), "ttl_seconds": self.cache.ttl}

    async def close(self):
        """Release cached responses even when the HTTP transport fails to close."""
        try:
            await super().close()
        finally:
            self.invalidate_cache()


def retry_on_failure(max_attempts: int = 3, delay: int = 1):
    """Retry decorator for async API calls"""
    if max_attempts < 1:
        raise ValueError("max_attempts must be at least one")

    def decorator(func):
        @wraps(func)
        async def wrapper(*args, **kwargs):
            last_exception = None
            for attempt in range(max_attempts):
                try:
                    return await func(*args, **kwargs)
                except httpx.HTTPError as e:
                    last_exception = e
                    if attempt < max_attempts - 1:
                        await asyncio.sleep(delay * (attempt + 1))
            raise last_exception

        return wrapper

    return decorator


class ResilientAPIClient(APIClientPool):
    """API client with retry logic"""

    @retry_on_failure(max_attempts=3, delay=1)
    async def post(self, data: dict, use_cache: bool = True) -> str:
        return await super().post(data, use_cache)
