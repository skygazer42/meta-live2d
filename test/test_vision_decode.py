import asyncio
import base64
import threading

import cv2
import numpy as np
import pytest

from digitalHuman.server.api.vision import vision_api_v0 as vision


@pytest.mark.asyncio
async def test_image_upload_and_stream_decode_identically():
    pixels = np.arange(72, dtype=np.uint8).reshape((4, 6, 3))
    ok, encoded = cv2.imencode(".png", pixels)
    assert ok
    raw = encoded.tobytes()
    for data in (raw, base64.b64encode(raw).decode("ascii")):
        np.testing.assert_array_equal(await vision.decode_image(data), pixels)
    with pytest.raises(ValueError, match="decode image"):
        await vision.decode_image(b"incomplete image")


@pytest.mark.asyncio
async def test_waiting_for_image_decode_leaves_the_event_loop_available(monkeypatch):
    loop = asyncio.get_running_loop()
    started = asyncio.Event()
    release = threading.Event()
    pixels = np.zeros((16, 16, 3), dtype=np.uint8)

    def slow_decode(data):
        loop.call_soon_threadsafe(started.set)
        assert release.wait(5)
        return pixels

    monkeypatch.setattr(vision, "_decode_image", slow_decode)
    pending = asyncio.create_task(vision.decode_image(b"image"))
    try:
        await asyncio.wait_for(started.wait(), timeout=2)
        assert not pending.done()
    finally:
        release.set()
        result = await pending
    assert result is pixels
