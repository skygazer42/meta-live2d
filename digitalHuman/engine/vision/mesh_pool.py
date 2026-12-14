"""Bounded reuse of MediaPipe video graphs with private tracking state."""
from contextlib import ExitStack
from dataclasses import dataclass
from threading import Condition
from typing import Callable, Protocol


class Graph(Protocol):
    def process(self, image): ...
    def reset(self): ...
    def close(self): ...


@dataclass(eq=False)
class _Slot:
    graph: Graph | None = None
    owner: object | None = None
    busy: bool = False


class MeshPool:
    def __init__(self, factory: Callable[[], Graph], capacity: int):
        if not 1 <= capacity <= 4:
            raise ValueError("mesh_pool_size must be between 1 and 4")
        self._factory = factory
        self._capacity = capacity
        # Validate the installation at startup. Allocate extra graphs on demand.
        self._slots = [_Slot(factory())]
        self._available = Condition()
        self._closed = False

    def _acquire(self, owner):
        with self._available:
            while True:
                if self._closed:
                    raise RuntimeError("FaceMesh pool closed")
                slot = next((s for s in self._slots if s.owner is owner), None)
                if slot is None:
                    if len(self._slots) < self._capacity and all(s.owner is not None for s in self._slots):
                        slot = _Slot()
                        self._slots.append(slot)
                    else:
                        slot = next((s for s in self._slots if not s.busy), None)
                if slot is not None and not slot.busy:
                    # Least recently used idle graph first, never steal a running graph.
                    self._slots.remove(slot)
                    self._slots.append(slot)
                    reset = slot.owner is not None and slot.owner is not owner
                    slot.busy = True
                    slot.owner = owner
                    return slot, reset
                self._available.wait()

    def process(self, owner, image):
        slot, reset = self._acquire(owner)
        try:
            # The native work runs outside the pool lock.
            if slot.graph is None:
                slot.graph = self._factory()
            elif reset:
                slot.graph.reset()
            return slot.graph.process(image)
        except Exception:
            # A failed native reset or call leaves the graph state unspecified.
            graph, slot.graph = slot.graph, None
            if graph is not None:
                graph.close()
            raise
        finally:
            with self._available:
                slot.busy = False
                if slot.graph is None:
                    self._slots.remove(slot)
                self._available.notify_all()

    def close(self):
        with self._available:
            self._closed = True
            self._available.notify_all()
            self._available.wait_for(lambda: all(not slot.busy for slot in self._slots))
            slots, self._slots = self._slots, []
        # Each native graph must be closed even if another one raises.
        with ExitStack() as cleanup:
            for slot in slots:
                cleanup.callback(slot.graph.close)
