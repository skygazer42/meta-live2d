"""Run with python -m test.benchmark_lips from the project root."""
import ast
from collections import deque
from pathlib import Path
from statistics import median
import subprocess
from time import perf_counter
from typing import Tuple

import numpy as np

from digitalHuman.engine.vision.faceLipDetector import FaceLipDetector
from digitalHuman.utils import logger


def baseline():
    """Read only the calculation methods from the trusted comparison revision."""
    path = "digitalHuman/engine/vision/faceLipDetector.py"
    source = subprocess.check_output(["git", "show", "777a94b:" + path]).decode("utf-8")
    cls = next(node for node in ast.parse(source).body if isinstance(node, ast.ClassDef)
               and node.name == "FaceLipDetector")
    names = {"_detect_lip_movement_simple", "_calculate_lip_distance",
             "_normalize", "_calculate_mouth_aspect_ratio"}
    functions = [item for item in cls.body if isinstance(item, ast.FunctionDef) and item.name in names]
    namespace = {}
    exec(compile(ast.Module(body=functions, type_ignores=[]), path, "exec"), globals(), namespace)
    return type("Reference", (), namespace)()


class CountedSession:
    def __init__(self, session):
        self.session = session
        self.calls = 0
        self.check = False
        self.inputs = []

    def run(self, outputs, feeds):
        answer = self.session.run(outputs, feeds)
        self.calls += 1
        if self.check:
            self.inputs.append(next(iter(feeds.values())).copy())
        return answer


def report(label, runs):
    print(label)
    for name, times in zip(("777a94b", "working tree"), runs):
        print(f"{name}: median={median(times):.3f} ms, range={min(times):.3f}..{max(times):.3f} ms")
    print(f"speedup={median(runs[0]) / median(runs[1]):.2f}x")


def benchmark_history(old, engine, points):
    """Measure the rolling feature only, before normalization and inference."""
    def replay(new, verify=False):
        track = engine.new_track()
        landmarks = deque(maxlen=50)
        windows = []
        start = perf_counter()
        for frame in points:
            if new:
                track.append_distance(frame)
                if len(track.distances) < 25:
                    continue
                window = track.distances
            else:
                # Same 25 values rebuilt at every step in the reference revision.
                landmarks.append(frame)
                if len(landmarks) < 25:
                    continue
                distances = [old._calculate_lip_distance(lm)[1] for lm in list(landmarks)[-25:]]
                window = deque(distances, maxlen=25)
            if verify:
                windows.append(tuple(window))
        elapsed = (perf_counter() - start) * 1000
        return elapsed, windows if verify else tuple(window)

    _, expected = replay(False, True)
    _, actual = replay(True, True)
    assert len(expected) == len(points) - 24
    np.testing.assert_array_equal(expected, actual)
    runs = [[], []]
    for _ in range(7):
        for new in (False, True):
            ms, last = replay(new)
            assert last == expected[-1]
            runs[new].append(ms)
    report(f"Lip distance history only: {len(expected)} identical windows", runs)


def main():
    assert Path("models/lip_model.onnx").is_file()
    engine = FaceLipDetector(config={"detect_face_confidence": 0.5, "mar_threshold": 0.03})
    assert engine.use_lstm
    model = CountedSession(engine.session)
    engine.session = model
    old = baseline()
    for name in ("session", "lock", "input_name", "output_name", "mar_threshold", "use_lstm"):
        setattr(old, name, getattr(engine, name))

    # One 30-second trace at 10 fps, including periods of stillness and changing gaps.
    points = np.zeros((300, 468, 2), dtype=np.float32)
    points[:, 291, 0] = 60
    gap = np.maximum(0, np.sin(np.arange(len(points)) * .37)) * 6
    gap[:30] = 0
    points[:, [14, 178, 87, 317, 402], 1] = gap[:, None]

    def replay(new):
        old.selected_landmarks_lst = deque(maxlen=50)
        old.lip_moving_history = deque(maxlen=8)
        old.d_normalized_history = deque(maxlen=25)
        track = engine.new_track()
        model.calls = 0
        model.inputs.clear()
        results = []
        start = perf_counter()
        for i, frame in enumerate(points, 1):
            if new:
                track.frame_index = i
                results.append(engine._detect_lip_movement_simple(frame, track))
            else:
                old._frame_idx = i
                results.append(old._detect_lip_movement_simple(frame))
        elapsed = (perf_counter() - start) * 1000
        assert model.calls == len(points) - 24
        assert 0 < sum(talking for talking, _ in results) < len(points)
        return elapsed, results

    model.check = True
    _, expected = replay(False)
    original_inputs = np.stack(model.inputs)
    _, actual = replay(True)
    np.testing.assert_array_equal(original_inputs, np.stack(model.inputs))
    np.testing.assert_array_equal(expected, actual)
    model.check = False
    runs = [[], []]
    for _ in range(7):
        for new in (False, True):
            ms, results = replay(new)
            np.testing.assert_array_equal(results, expected)
            runs[new].append(ms)
    print(f"frames={len(points)} ONNX calls={model.calls} identical inputs and decisions")
    report("Landmarks to lip decision, including ONNX", runs)
    benchmark_history(old, engine, points)


if __name__ == "__main__":
    main()
