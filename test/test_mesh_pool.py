from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event

import pytest

from digitalHuman.engine.vision.mesh_pool import MeshPool


class Graph:
    def __init__(self):
        self.history = []
        self.resets = 0
        self.closed = 0

    def process(self, value):
        self.history.append(value)
        return tuple(self.history)

    def reset(self):
        self.resets += 1
        self.history.clear()

    def close(self):
        self.closed += 1


def test_owners_keep_state_and_eviction_resets_before_reuse():
    created = []

    def factory():
        created.append(Graph())
        return created[-1]

    pool = MeshPool(factory, 2)
    a, b, c = object(), object(), object()
    assert pool.process(a, 1) == (1,)
    assert len(created) == 1
    assert pool.process(b, 2) == (2,)
    assert pool.process(a, 3) == (1, 3)
    assert pool.process(c, 4) == (4,)
    assert pool.process(a, 5) == (1, 3, 5)
    assert pool.process(b, 6) == (6,)
    assert [graph.resets for graph in created] == [0, 2]
    pool.close()
    pool.close()
    assert [graph.closed for graph in created] == [1, 1]
    with pytest.raises(RuntimeError):
        pool.process(a, 7)


def test_different_owners_can_run_together_but_a_busy_graph_cannot_be_reassigned():
    started = Barrier(3, timeout=5)
    release = Event()
    entered = Event()

    class SlowGraph(Graph):
        def process(self, value):
            if value != 'third':
                started.wait()
                assert release.wait(5)
            else:
                entered.set()
            return super().process(value)

    pool = MeshPool(SlowGraph, 2)
    with ThreadPoolExecutor(max_workers=3) as workers:
        a = workers.submit(pool.process, object(), 'first')
        b = workers.submit(pool.process, object(), 'second')
        started.wait()
        c = workers.submit(pool.process, object(), 'third')
        try:
            assert not entered.wait(0.05)
        finally:
            release.set()
        assert [future.result(timeout=5) for future in (a, b, c)] == [('first',), ('second',), ('third',)]
    pool.close()


def test_failed_reset_is_never_followed_by_inference_on_stale_state():
    class BrokenReset(Graph):
        def reset(self):
            raise RuntimeError("reset failed")

    broken = BrokenReset()
    graphs = iter([broken, Graph()])
    pool = MeshPool(lambda: next(graphs), 1)
    pool.process(object(), 1)
    with pytest.raises(RuntimeError, match='reset failed'):
        pool.process(object(), 2)
    assert broken.closed == 1
    assert pool.process(object(), 3) == (3,)
    pool.close()


def test_close_releases_other_graphs_even_if_one_close_raises():
    class BrokenClose(Graph):
        def close(self):
            raise RuntimeError("close failed")

    good = Graph()
    graphs = iter([good, BrokenClose()])
    pool = MeshPool(lambda: next(graphs), 2)
    pool.process(object(), 1)
    pool.process(object(), 2)
    with pytest.raises(RuntimeError, match="close failed"):
        pool.close()
    assert good.closed == 1
