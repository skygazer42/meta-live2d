# -*- coding: utf-8 -*-
'''
@File    :   test_common_api.py
@Author  :   一力辉 
'''
import pytest
from starlette.testclient import TestClient
from httpx import AsyncClient

from digitalHuman.server import app
from digitalHuman.server.api.common import common_api_v0


@pytest.mark.parametrize("engine, expected", [("funasrStreaming", "stream"), ("Dify", "normal")])
def test_app_asr_transport_comes_from_engine_without_widget_settings(monkeypatch, engine, expected):
    config = common_api_v0._default_app_config()
    config["asr"]["name"] = engine
    config["widget"] = {"private": "local-only"}
    monkeypatch.setattr(common_api_v0, "_load_app_configs", lambda: {"voice": config})
    response = TestClient(app).get("/adh/common/v0/app/voice").json()
    assert response["code"] == 0
    assert response["data"]["asr"]["infer_type"] == expected
    assert "widget" not in response["data"]
    assert "infer_type" not in config["asr"]


class Test_COMMON_API():
    # @pytest.mark.asyncio(scope="session")
    # async def test_heartbeat(self, version: str, client: AsyncClient):
    #     url = f"/adh/common/{version}/heartbeat"
    #     resp = await client.get(url)
    #     assert resp.status_code == 200
    #     resp = resp.json()
    #     assert resp["code"] == 0
    #     assert resp["data"] == 1

    @pytest.mark.asyncio(scope="session")
    async def test_websocket_heartbeat(self, version: str, client: AsyncClient):
        client = TestClient(app)
        with client.websocket_connect(f"/adh/common/{version}/heartbeat") as ws:
            ws.send_text("ping")
            data = ws.receive_text()
            assert data == "pong"

