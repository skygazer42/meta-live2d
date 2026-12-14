"""Exercise both sides of the ASR relay without opening sockets."""
import asyncio
import json
from contextlib import asynccontextmanager

import pytest
import websockets
from fastapi import WebSocketDisconnect
from starlette.websockets import WebSocketState

from digitalHuman.engine import EnginePool
from digitalHuman.protocol import ENGINE_TYPE, parse_message, struct_message


class Browser:
    def __init__(self):
        self.requests = asyncio.Queue()
        self.replies = asyncio.Queue()
        self.client_state = self.application_state = WebSocketState.CONNECTED

    async def receive_bytes(self):
        data = await self.requests.get()
        if data is None:
            self.client_state = WebSocketState.DISCONNECTED
            raise WebSocketDisconnect()
        return data

    async def send_bytes(self, data):
        self.replies.put_nowait(parse_message(data))

    async def close(self):
        self.application_state = WebSocketState.DISCONNECTED


class Recognizer:
    def __init__(self):
        self.inputs = []
        self.results = asyncio.Queue()
        self.closed = False

    async def send(self, data):
        self.inputs.append(json.loads(data) if isinstance(data, str) else data)
        if not isinstance(data, str) and not data:
            self.results.put_nowait(json.dumps({"mode": "2pass-offline", "text": "ok"}))

    async def recv(self):
        result = await self.results.get()
        if result is None:
            raise websockets.ConnectionClosedOK(None, None)
        return result


@pytest.mark.asyncio
@pytest.mark.parametrize("close_by", ["browser", "recognizer", "stop"])
async def test_relay_releases_both_tasks_and_resets_once_per_turn(monkeypatch, close_by):
    browser = Browser()
    recognizer = Recognizer()

    @asynccontextmanager
    async def connect(*args, **kwargs):
        try:
            yield recognizer
        finally:
            recognizer.closed = True

    monkeypatch.setattr(websockets, "connect", connect)
    engine = EnginePool().getEngine(ENGINE_TYPE.ASR, "funasrStreaming")
    task = asyncio.create_task(engine.run(browser))
    try:
        async with asyncio.timeout(2):
            await browser.replies.get()  # engine initializing
            assert await browser.replies.get() == ("ENGINE_STARTED", b"")
            for pcm in (b"one", b"two"):
                browser.requests.put_nowait(struct_message("PARTIAL_INPUT", pcm))
                browser.requests.put_nowait(struct_message("FINAL_INPUT", b""))
                assert await browser.replies.get() == ("FINAL_OUTPUT", b"ok")
            if close_by == "browser":
                browser.requests.put_nowait(None)
            elif close_by == "recognizer":
                recognizer.results.put_nowait(None)
            else:
                browser.requests.put_nowait(struct_message("ENGINE_STOP", b""))
                assert await browser.replies.get() == ("ENGINE_STOPPED", b"")
            await task
        assert recognizer.closed
        assert WebSocketState.DISCONNECTED in (browser.client_state, browser.application_state)
        assert [m["is_speaking"] for m in recognizer.inputs if isinstance(m, dict)] == [
            True, False, True, False, True
        ]
        assert [m for m in recognizer.inputs if isinstance(m, bytes) and m] == [b"one", b"two"]
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
