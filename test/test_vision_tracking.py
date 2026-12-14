import asyncio
import base64
from collections import deque
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from digitalHuman.engine import EnginePool
from digitalHuman.engine.vision.faceLipDetector import FaceLipDetector
from digitalHuman.engine.vision.mesh_pool import MeshPool
from digitalHuman.protocol import ENGINE_TYPE, VisionMessage


def detector():
    return EnginePool().getEngine(ENGINE_TYPE.VISION, "FaceLipDetector")


def landmarks(gap):
    points = np.zeros((468, 2), dtype=np.float32)
    points[291, 0] = 60
    points[[14, 178, 87, 317, 402], 1] = gap
    return points


def test_sliding_window_matches_reference_and_resets_after_tracking_loss(monkeypatch):
    engine = detector()
    observed = []

    def predict(_, inputs):
        observed.append(next(iter(inputs.values())).copy())
        return [np.array([[1., 0.]])]

    monkeypatch.setattr(engine, "session", SimpleNamespace(run=predict))
    monkeypatch.setattr(engine, "use_lstm", True)
    track = engine.new_track()
    gaps = [4] * 25 + [i % 9 for i in range(60)]
    votes = deque(maxlen=8)
    for i, gap in enumerate(gaps):
        votes.append(gap > 60 * engine.mar_threshold)
        track.frame_index += 1
        talking, confidence = engine._detect_lip_movement_simple(landmarks(gap), track)
        assert talking == (sum(votes) >= 3 if len(votes) == 8 else votes[-1])
        assert np.isfinite(confidence)
        if i >= 24:
            values = np.array(gaps[i - 24:i + 1], dtype=np.float64) / 10
            if values.max() > values.min():
                values = (values - values.min()) / (values.max() - values.min())
            np.testing.assert_array_equal(observed[-1], values.astype(np.float32).reshape(1, 25, 1))
    assert len(observed) == len(gaps) - 24
    track.lost()
    assert track.mouth_closed is None
    assert engine._detect_lip_movement_simple(landmarks(0), track)[0] is False
    assert len(observed) == len(gaps) - 24


@pytest.mark.asyncio
async def test_instant_closure_does_not_rewrite_the_speech_vote(monkeypatch):
    engine = detector()
    monkeypatch.setattr(engine, "_detect_face", lambda frame: (1, 1, 20, 20))
    gaps = iter([5] * 10 + [0, 0, None])

    def detect(roi, key):
        gap = next(gaps)
        return landmarks(gap) if gap is not None else None

    monkeypatch.setattr(engine, "_detect_landmarks", detect)
    message = VisionMessage(frame=np.zeros((64, 64, 3), np.uint8))
    track = engine.new_track()
    for i in range(13):
        data = await engine.run(message, track=track)
        assert data.is_talking is (i < 12)
        assert data.mouth_closed is (None if i == 12 else i >= 10)


@pytest.mark.asyncio
async def test_connections_keep_independent_faces_and_lip_votes(monkeypatch):
    engine = detector()
    monkeypatch.setattr(engine, "_detect_face", lambda frame: (int(frame[0, 0, 0]), 1, 8, 8))
    monkeypatch.setattr(engine, "_detect_landmarks", lambda roi, key: landmarks(5 if roi[0, 0, 0] else 0))
    a, b = engine.new_track(), engine.new_track()
    dark = VisionMessage(frame=np.zeros((32, 32, 3), dtype=np.uint8))
    light = VisionMessage(frame=np.full((32, 32, 3), 8, dtype=np.uint8))
    for _ in range(12):
        one, two = await asyncio.gather(engine.run(light, track=a), engine.run(dark, track=b))
        assert one.face_bbox == [8, 1, 8, 8] and one.is_talking
        assert two.face_bbox == [0, 1, 8, 8] and not two.is_talking
    monkeypatch.setattr(engine, "_detect_landmarks", lambda roi, key: None)
    assert not (await engine.run(light, track=a)).has_face
    assert not a.votes and not a.distances
    assert len(b.votes) == 8


def test_binary_and_legacy_camera_frames_share_policy_and_preserve_timestamps(appClient):
    response = appClient.get("/adh/vision/v0/engine")
    capabilities = {item["name"]: item["meta"] for item in response.json()["data"]}
    assert capabilities["FaceLipDetector"]["binary_frames"] is True
    assert capabilities["FaceLipDetector"]["lip_detection"] is True
    assert capabilities["OpenCVFaceDetector"]["lip_detection"] is False
    ok, image = cv2.imencode(".jpg", np.zeros((120, 160, 3), np.uint8))
    assert ok
    path = "/adh/vision/v0/stream?engine=FaceLipDetector&fps=1"
    with appClient.websocket_connect(path) as first, appClient.websocket_connect(path) as second:
        first.send_bytes(image.tobytes())
        binary = first.receive_json()
        assert binary["type"] == "result" and not binary["data"]["has_face"]
        assert binary["data"]["mouth_closed"] is None
        second.send_json({"type": "frame", "data": base64.b64encode(image).decode(), "timestamp": 111})
        legacy = second.receive_json()
        assert legacy == {"type": "result", "data": {**binary["data"], "timestamp": 111}}
        first.send_json({"type": "reset"})
        first.send_bytes(image.tobytes())
        assert first.receive_json() == {"type": "skipped", "reason": "fps_limit"}
        first.send_json({"type": "ping"})
        assert first.receive_json() == {"type": "pong"}


def test_mediapipe_native_tracking_is_not_shared(monkeypatch):
    engine = detector()
    resets = []
    mesh = SimpleNamespace(reset=lambda: resets.append(True), process=lambda _: SimpleNamespace(multi_face_landmarks=[]))
    monkeypatch.setattr(engine, "_mediapipe_backend", "solutions")
    monkeypatch.setattr(engine, "face_mesh", MeshPool(lambda: mesh, 1))
    a, b = engine.new_track(), engine.new_track()
    roi = np.zeros((32, 32, 3), dtype=np.uint8)
    for track in [a, a, b, b, a]:
        engine._detect_landmarks(roi, track.mesh_key)
    assert len(resets) == 2
