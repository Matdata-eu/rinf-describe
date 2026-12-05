"""A small in-memory cache for answers built from ERA's endpoint.

Entries expire after their own number of seconds. When the cache is full, expired entries go
first and then the least recently used, so a crawler walking thousands of pages does not
push out the answers kept for a day (start-page examples, sitemaps, national lines). Two
requests for the same cold key share one build instead of querying ERA twice.

The cache is bounded by entries and by bytes (#25): a value's size is estimated from its JSON
form when it is stored. A value larger than a sixteenth of the byte budget is returned but not
kept, so one huge page cannot push out hundreds of ordinary ones.
"""
from __future__ import annotations

import json
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import Future
from typing import Any


def size_of(value: Any) -> int:
    """Estimated bytes a value holds: the length of its JSON form (Python objects take a few
    times more, but the ratio is similar for all entries, which is what eviction needs)."""
    try:
        return len(json.dumps(value, default=str, separators=(",", ":")))
    except (TypeError, ValueError):
        return 0


class TTLCache:
    def __init__(self, max_entries: int = 2000, max_bytes: int | None = None):
        self.max_entries = max_entries
        self.max_bytes = max_bytes
        self.bytes = 0
        self._sizes: dict[tuple, int] = {}
        self._data: OrderedDict[tuple, tuple[float, Any]] = OrderedDict()
        self._building: dict[tuple, Future] = {}
        self._lock = threading.Lock()

    def __len__(self) -> int:
        return len(self._data)

    def __contains__(self, key: tuple) -> bool:
        return key in self._data

    def __getitem__(self, key: tuple) -> tuple[float, Any]:
        """(expiry as a time.time() value, value)."""
        return self._data[key]

    def clear(self) -> None:
        with self._lock:
            self._data.clear()
            self._sizes.clear()
            self.bytes = 0

    def get(self, key: tuple, seconds: float | Callable[[Any], float], build: Callable[[], Any]) -> Any:
        """build(), kept for `seconds` under key (or for as long as `seconds(value)` says).
        Concurrent callers of a key that is being built wait for that build; if it fails,
        they all get its exception and nothing is kept."""
        with self._lock:
            hit = self._data.get(key)
            if hit and time.time() < hit[0]:
                self._data.move_to_end(key)
                return hit[1]
            fut = self._building.get(key)
            owner = fut is None
            if owner:
                fut = self._building[key] = Future()
        if not owner:
            return fut.result()
        try:
            value = build()
        except BaseException as e:
            with self._lock:
                del self._building[key]
            fut.set_exception(e)
            raise
        ttl = seconds(value) if callable(seconds) else seconds
        size = size_of(value) if self.max_bytes else 0
        with self._lock:
            if not self.max_bytes or size <= self.max_bytes // 16:
                self._drop(key)
                self._data[key] = (time.time() + ttl, value)
                self._sizes[key] = size
                self.bytes += size
                self._evict()
            del self._building[key]
        fut.set_result(value)
        return value

    def _full(self) -> bool:
        return len(self._data) > self.max_entries or bool(self.max_bytes and self.bytes > self.max_bytes)

    def _drop(self, key: tuple) -> None:
        if self._data.pop(key, None) is not None:
            self.bytes -= self._sizes.pop(key, 0)

    def _evict(self) -> None:
        if not self._full():
            return
        now = time.time()
        for k in [k for k, (exp, _) in self._data.items() if exp <= now]:
            self._drop(k)
        while self._full():
            self._drop(next(iter(self._data)))
