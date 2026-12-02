"""In-process Server-Sent Events (SSE) broadcaster scoped per organization."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import threading
from typing import Any


@dataclass(eq=False)
class _Subscriber:
    org_id: int
    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue[dict[str, Any]]


class EventBus:
    """Thread-safe pub/sub bus delivering real-time updates to SSE clients."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: set[_Subscriber] = set()

    def subscribe(self, org_id: int) -> _Subscriber:
        loop = asyncio.get_running_loop()
        sub = _Subscriber(org_id=org_id, loop=loop, queue=asyncio.Queue(maxsize=200))
        with self._lock:
            self._subscribers.add(sub)
        return sub

    def unsubscribe(self, sub: _Subscriber) -> None:
        with self._lock:
            self._subscribers.discard(sub)

    def publish(self, org_id: int, event_type: str, payload: dict[str, Any] | None = None) -> None:
        """Broadcast an event to all subscribers in an organization from any thread."""
        event = {
            "type": event_type,
            "payload": payload or {},
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        with self._lock:
            targets = [sub for sub in self._subscribers if sub.org_id == org_id]

        for sub in targets:
            if sub.loop.is_closed():
                self.unsubscribe(sub)
                continue
            try:
                sub.loop.call_soon_threadsafe(self._enqueue, sub, event)
            except RuntimeError:
                self.unsubscribe(sub)

    @staticmethod
    def _enqueue(sub: _Subscriber, event: dict[str, Any]) -> None:
        if sub.queue.full():
            try:
                sub.queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            sub.queue.put_nowait(event)
        except asyncio.QueueFull:
            pass

    @staticmethod
    def format_sse(event: dict[str, Any]) -> str:
        return f"event: {event['type']}\ndata: {json.dumps(event)}\n\n"


event_bus = EventBus()
