"""Audio clients and settings reads should not pay for a camera model."""
import asyncio
import subprocess
import sys

import pytest

from digitalHuman.engine import EnginePool
from digitalHuman.engine.vision import VisionFactory
from digitalHuman.protocol import ENGINE_TYPE
from digitalHuman.server.core.api_vision_v0_impl import load_vision_engine


def test_fresh_audio_session_and_settings_do_not_import_native_vision_libraries():
    subprocess.run([sys.executable, "-c", """
import sys
from fastapi.testclient import TestClient
from digitalHuman.server import app
from digitalHuman.engine import EnginePool
from digitalHuman.utils import config

EnginePool().setup(config.SERVER.ENGINES)
client = TestClient(app)
for path in ('common/v0/app/default', 'asr/v0/engine', 'vision/v0/engine',
             'vision/v0/engine/default', 'vision/v0/engine/FaceLipDetector'):
    response = client.get('/adh/' + path).json()
    assert response['code'] == 0 and response['data'], path
assert not {'mediapipe', 'onnxruntime', 'cv2'}.intersection(sys.modules)
"""], check=True, timeout=60)


@pytest.mark.asyncio
async def test_two_first_camera_sessions_load_only_the_selected_model_once(monkeypatch):
    created = []
    token = object()

    def create(cfg):
        created.append(cfg.NAME)
        return token

    pool = EnginePool()
    monkeypatch.setitem(pool._pool, ENGINE_TYPE.VISION, {})
    monkeypatch.setattr(VisionFactory, 'create', create)
    sessions = await asyncio.gather(*(load_vision_engine('OpenCVFaceDetector') for _ in range(2)))
    assert sessions == [token, token]
    assert created == ['OpenCVFaceDetector']
