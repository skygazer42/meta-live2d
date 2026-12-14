"""Run python -m test.benchmark_vision_sessions. Synthetic data, local models only."""
import argparse
import asyncio
from pathlib import Path
from statistics import median
from time import perf_counter
from unittest.mock import patch

import cv2
import mediapipe as mp
import numpy as np

from digitalHuman.engine.vision.faceLipDetector import FaceLipDetector
from digitalHuman.protocol import VisionMessage


def portrait(gap=6, shift=0):
    y, x = np.mgrid[:480,:640].astype(np.float32)
    x = x - 320 - shift
    y = y - 237

    def blob(cx, cy, rx, ry):
        return np.exp(-((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2)

    skin = 193 + 24 * blob(-25, -70, 100, 130)
    skin -= 32 * (x / 130) ** 2 + 20 * (y / 170) ** 2
    skin -= 10 * blob(0, 81, 38, 17) + 40 * blob(0, 40, 26, 13)
    for sign in (-1,1):
        skin -= 42 * blob(sign * 48, -36, 35, 27) + 43 * blob(sign * 17, 22, 10, 12)
        skin -= 43 * blob(sign * 13, 36, 6, 4)
    skin += 35 * blob(-4, 4, 11, 36)
    base = np.where((x / 126) ** 2 + (y / 167) ** 2 < 1, skin, 90)
    frame = cv2.cvtColor(np.uint8(base), cv2.COLOR_GRAY2BGR)

    def oval(cx, cy, rx, ry, color):
        cv2.ellipse(frame, (320 + shift + cx, 237 + cy), (rx, ry), 0, 0, 360, (color,) * 3, -1, cv2.LINE_AA)

    for sign in (-1, 1):
        eye = sign * 48
        oval(eye, -62, 33, 6, 62)
        oval(eye, -33, 26, 12, 65)
        oval(eye, -31, 25, 10, 225)
        oval(eye, -32, 11, 11, 60)
        oval(eye, -32, 6, 7, 25)
        oval(eye - 3, -35, 3, 3, 241)
    oval(0, 80, 44, 10 + gap, 100)
    oval(0, 84 + gap, 32, 5, 150)
    if gap:
        oval(0, 79, 43, 1 + gap, 40)
    else:
        frame[295:350, 263 + shift:380 + shift] = 180
        oval(0, 79, 41, 2, 175)
    return cv2.GaussianBlur(frame, (7, 7), 1.6)


def make_trace():
    # Each stream has its own position and the opposite mouth-opening sequence.
    def frame(shift, gap):
        ok, image = cv2.imencode('.jpg', portrait(gap, shift), [cv2.IMWRITE_JPEG_QUALITY, 80])
        assert ok
        return image

    return [[frame(shift, gap) for gap in gaps] * 3
            for shift, gaps in ((-55, (0, 0, 0, 0, 4, 8, 12, 8, 4, 0, 0, 0)),
                                (55, (12, 8, 4, 0, 0, 0, 0, 0, 4, 8, 12, 14)))]


async def replay(engine, trace, concurrent):
    tracks = [engine.new_track() for _ in trace]
    replies = [[] for _ in tracks]

    async def run(i, jpeg):
        frame = cv2.imdecode(jpeg, cv2.IMREAD_COLOR)
        result = await engine.run(VisionMessage(frame=frame), track=tracks[i])
        replies[i].append(result)

    start = perf_counter()
    for pair in zip(*trace):
        if concurrent:
            await asyncio.gather(*(run(i, jpeg) for i, jpeg in enumerate(pair)))
        else:
            for i, jpeg in enumerate(pair):
                await run(i, jpeg)
    elapsed = 1000 * (perf_counter() - start)
    for i, results in enumerate(replies):
        assert len(results) == len(trace[i])
        assert all(r.has_face and r.mouth_closed is not None and
                   (r.face_bbox[0] < 200) == (i == 0) for r in results)
    return elapsed, [[(r.is_talking, r.mouth_closed) for r in results] for results in replies]


async def main():
    trace = make_trace()
    settings = {"detect_face_confidence": 0.5, "mediapipe_mode": "solutions"}
    engines = [FaceLipDetector(config={**settings, "mesh_pool_size": n}) for n in (1, 2)]
    assert all(engine.use_lstm for engine in engines)
    count = 0
    original = mp.solutions.face_mesh.FaceMesh.reset

    def counted(graph):
        nonlocal count
        count += 1
        return original(graph)

    try:
        with patch.object(mp.solutions.face_mesh.FaceMesh, "reset", counted):
            # Each stream on its own graph is the correctness reference.
            reference = []
            for lane in trace:
                track = engines[0].new_track()
                results = [await engines[0].run(
                    VisionMessage(frame=cv2.imdecode(jpeg, cv2.IMREAD_COLOR)), track=track
                ) for jpeg in lane]
                reference.append([(r.is_talking, r.mouth_closed) for r in results])
            print("reference frames with closed mouth:", [sum(c for _, c in lane) for lane in reference])
            for concurrent in (False, True):
                times, resets, differences = [[], []], [[], []], [[], []]
                for repetition in range(-1, 5):
                    for i, engine in enumerate(engines):
                        count = 0
                        elapsed, result = await replay(engine, trace, concurrent)
                        delta = sum(a != b for x, y in zip(result, reference) for a, b in zip(x, y))
                        if i == 1:
                            assert delta == 0, f"cross-stream divergence on {delta} frames"
                        if repetition >= 0:
                            times[i].append(elapsed)
                            resets[i].append(count)
                            differences[i].append(delta)
                print("concurrent" if concurrent else "interleaved", "frames", sum(map(len, trace)))
                for i, durations in enumerate(times):
                    print(f"slots={i+1} median={median(durations):.2f} ms "
                          f"range={min(durations):.2f}..{max(durations):.2f} "
                          f"resets={resets[i]} divergent_frames={differences[i]}")
                print(f"speedup={median(times[0]) / median(times[1]):.2f}x")
    finally:
        for engine in engines:
            engine.release()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixtures", type=Path, help="Write synthetic camera samples for check-av.cjs")
    args = parser.parse_args()
    if args.fixtures:
        args.fixtures.mkdir(parents=True, exist_ok=True)
        for name, gap, shift in (("open", 10, 55), ("closed", 0, -55)):
            if not cv2.imwrite(str(args.fixtures / f"av-{name}.png"), portrait(gap, shift)):
                raise OSError("Could not write synthetic camera sample")
    else:
        asyncio.run(main())
