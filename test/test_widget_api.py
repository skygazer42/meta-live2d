import asyncio
import io
import json
import threading
import wave
from contextlib import aclosing

import pytest
from openai.types.chat import ChatCompletionChunk

from digitalHuman.agent import AgentPool
from digitalHuman.core import OpenaiLLM
from digitalHuman.engine import EnginePool
from digitalHuman.protocol import AudioMessage, ENGINE_TYPE, TextMessage, UserDesc
from digitalHuman.server.api.widget import widget_api_v0 as widget_api


WIDGET = "/adh/widget/v0"


@pytest.mark.asyncio
async def test_slow_document_read_does_not_block_a_second_project(monkeypatch):
    docs_demo(monkeypatch)
    started = asyncio.Event()
    release = threading.Event()
    loop = asyncio.get_running_loop()
    original = widget_api.load_knowledge

    def delayed_read(widget):
        loop.call_soon_threadsafe(started.set)
        if not release.wait(5):
            raise TimeoutError("A different project could not run while waiting for documents")
        return original(widget)

    monkeypatch.setattr(widget_api, "load_knowledge", delayed_read)
    session = await widget_api.create_widget_session("meta-live2d", widget_api.Response())
    payload = widget_api.ChatInput(sessionId=session["sessionId"], message="Docker")
    response = await widget_api.chat_with_project("meta-live2d", payload)
    async with aclosing(response.body_iterator) as stream:
        first = asyncio.create_task(anext(stream))
        try:
            await asyncio.wait_for(started.wait(), timeout=2)
            assert not first.done()
            config = await asyncio.wait_for(widget_api.get_project("demo"), timeout=2)
            assert config["widget"]
        finally:
            release.set()
            event = await first
        assert "event: TEXT" in event
        assert "Docker" in event


def create_session(client, app_id):
    response = client.post(f"{WIDGET}/{app_id}/session")
    assert response.status_code == 200
    return response.json()["sessionId"]


def ask(client, app_id, session_id, message, **fields):
    return client.post(
        f"{WIDGET}/{app_id}/chat",
        json={"sessionId": session_id, "message": message, **fields},
    )


def docs_demo(monkeypatch):
    for name in ("BASE_URL", "API_KEY", "MODEL"):
        monkeypatch.delenv(f"SENTIO_WIDGET_OPENAI_{name}", raising=False)


def test_config_exposes_only_widget_display_fields(appClient, monkeypatch):
    monkeypatch.setenv("SENTIO_WIDGET_OPENAI_API_KEY", "private-api-key")
    response = appClient.get(f"{WIDGET}/meta-live2d/config")
    assert response.status_code == 200
    data = response.json()
    assert set(data) == {"character", "background", "asr_enable", "tts_enable", "type", "ext", "widget"}
    assert data["character"]["resource_id"] == "FREE_mochistar-42"
    assert data["ext"]["avatar_implementation"] == "live2d"
    assert set(data["widget"]) == {"title", "welcome", "allowed_origins"}
    assert "private-api-key" not in response.text
    assert appClient.get(f"{WIDGET}/unknown/config").status_code == 404


def test_sessions_and_document_actions_are_scoped_to_the_project(appClient, monkeypatch):
    docs_demo(monkeypatch)
    meta_session = create_session(appClient, "meta-live2d")
    demo_session = create_session(appClient, "demo")
    assert ask(appClient, "demo", meta_session, "怎么部署").status_code == 401
    assert ask(appClient, "meta-live2d", demo_session, "怎么部署").status_code == 401
    assert ask(appClient, "meta-live2d", meta_session, "怎么部署", pageId="other").status_code == 422

    initial = ask(appClient, "meta-live2d", meta_session, "打算用 Docker")
    assert "event: DONE" in initial.text
    followup = ask(appClient, "meta-live2d", meta_session, "怎么部署", pageId="deployment")
    assert followup.headers["content-type"].startswith("text/event-stream")
    assert "Docker" in followup.text
    assert "docker-compose-quickStart.yaml" in followup.text
    records = followup.text.strip().split("\n\n")
    action = next(record for record in records if record.startswith("event: ACTION\n"))
    assert json.loads(action.split("\ndata: ", 1)[1]) == {
        "actionId": "open_deploy_docs",
        "label": "打开部署文档",
        "url": "https://github.com/skygazer42/meta-live2d/blob/"
        "1fa208bf420c9c1f6d835bf12c498b0aad71d121/docs/deploy_instrction.md",
    }
    assert records[-1].startswith("event: DONE\n")

    checklist = ask(appClient, "meta-live2d", meta_session, "整理一份上线检查清单")
    assert "[ ]" in checklist.text
    assert "Docker" in checklist.text
    demo = ask(appClient, "demo", demo_session, "怎么部署")
    assert "open_demo_docs" in demo.text
    assert "open_deploy_docs" not in demo.text
    assert "docker-compose-quickStart.yaml" not in demo.text


def test_registered_openai_agent_receives_project_docs_and_previous_turn(appClient, monkeypatch):
    seen = []

    async def provider(*, base_url, api_key, model, messages, **kwargs):
        seen.append((base_url, api_key, model, [(item.role.value, item.content) for item in messages]))
        yield ChatCompletionChunk.model_validate({
            "id": "provider-fixture",
            "model": model,
            "object": "chat.completion.chunk",
            "created": 0,
            "choices": [{"index": 0, "delta": {"content": "我可以帮你按这个条件部署。"}}],
        })

    monkeypatch.setattr(OpenaiLLM, "chat", staticmethod(provider))
    monkeypatch.setenv("SENTIO_WIDGET_OPENAI_BASE_URL", "https://llm.example.test/v1")
    monkeypatch.setenv("SENTIO_WIDGET_OPENAI_API_KEY", "test-provider-key")
    monkeypatch.setenv("SENTIO_WIDGET_OPENAI_MODEL", "widget-model")
    session = create_session(appClient, "meta-live2d")

    first = ask(appClient, "meta-live2d", session, "打算用 Docker")
    sent_text = "".join(
        record.split("\ndata: ", 1)[1]
        for record in first.text.strip().split("\n\n")
        if record.startswith("event: TEXT\n")
    )
    assert sent_text == "我可以帮你按这个条件部署。"
    followup = ask(appClient, "meta-live2d", session, "下一步？", pageId="deployment")
    assert "event: DONE" in followup.text
    base_url, api_key, model, messages = seen[1]
    assert (base_url, api_key, model) == ("https://llm.example.test/v1", "test-provider-key", "widget-model")
    assert messages[0][0] == "system"
    assert "docker-compose-quickStart.yaml" in messages[0][1]
    assert "deployment" in messages[0][1]
    assert messages[1:] == [
        ("user", "打算用 Docker"),
        ("assistant", "我可以帮你按这个条件部署。"),
        ("user", "下一步？"),
    ]


@pytest.mark.asyncio
async def test_discarding_a_chat_reply_closes_the_provider_stream(monkeypatch):
    closed = False

    async def provider(**kwargs):
        nonlocal closed
        try:
            yield ChatCompletionChunk.model_validate({
                "id": "provider-fixture",
                "model": "widget-model",
                "object": "chat.completion.chunk",
                "created": 0,
                "choices": [{"index": 0, "delta": {"content": "An unfinished response"}}],
            })
            pytest.fail("The cancelled reply should not request another chunk")
        finally:
            closed = True

    monkeypatch.setattr(OpenaiLLM, "chat", staticmethod(provider))
    async with aclosing(AgentPool().get("OpenAI").run(
        input=TextMessage(data="Continue"),
        user=UserDesc(user_id="widget", request_id="", cookie=""),
        conversation_id="widget-provider-session",
    )) as stream:
        assert (await anext(stream)).startswith("event: TEXT\n")

    assert closed


def test_speech_routes_use_registered_engine_and_scoped_session(appClient, monkeypatch):
    # Keep registered-engine coverage independent from the deployment's provider.
    original_get_project = widget_api.get_project

    async def registered_project(app_id):
        project = await original_get_project(app_id)
        project["widget"]["engines"]["asr"] = {
            "name": "Dify", "env": {
                "api_server": "SENTIO_WIDGET_ASR_API_SERVER",
                "api_key": "SENTIO_WIDGET_ASR_API_KEY",
                "username": "SENTIO_WIDGET_ASR_USERNAME",
            },
        }
        project["widget"]["engines"]["tts"] = {
            "name": "EdgeTTS", "config": {"voice": "zh-CN-XiaoxiaoNeural"},
        }
        return project

    monkeypatch.setattr(widget_api, "get_project", registered_project)
    monkeypatch.setenv("SENTIO_WIDGET_ASR_API_SERVER", "https://asr.example.test/v1")
    monkeypatch.setenv("SENTIO_WIDGET_ASR_API_KEY", "test-asr-key")
    monkeypatch.setenv("SENTIO_WIDGET_ASR_USERNAME", "sentio")

    async def transcribe(self, *, input, user, api_server, api_key, username):
        assert self.name == "Dify"
        assert user.user_id
        assert (api_server, api_key, username) == ("https://asr.example.test/v1", "test-asr-key", "sentio")
        assert (input.sampleRate, input.sampleWidth, input.type.value) == (16000, 2, "wav")
        return TextMessage(data="怎么部署")

    async def synthesize(self, *, input, user, voice):
        assert self.name == "EdgeTTS"
        assert user.user_id
        assert input.data == "怎么部署"
        assert voice == "zh-CN-XiaoxiaoNeural"
        return AudioMessage(data="YXVkaW8=")

    monkeypatch.setattr(type(EnginePool().getEngine(ENGINE_TYPE.ASR, "Dify")), "run", transcribe)
    monkeypatch.setattr(type(EnginePool().getEngine(ENGINE_TYPE.TTS, "EdgeTTS")), "run", synthesize)

    recording = io.BytesIO()
    with wave.open(recording, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(b"\0\0" * 10)
    upload = {"file": ("voice.wav", recording.getvalue(), "audio/wav")}
    session = create_session(appClient, "meta-live2d")
    tts_payload = {"sessionId": session, "text": "怎么部署"}

    assert appClient.get(f"{WIDGET}/meta-live2d/config").json()["asr_enable"] is True
    transcribed = appClient.post(f"{WIDGET}/meta-live2d/asr", data={"sessionId": session}, files=upload)
    assert transcribed.json() == {"text": "怎么部署"}
    assert appClient.post(f"{WIDGET}/demo/asr", data={"sessionId": session}, files=upload).status_code == 401
    invalid = appClient.post(
        f"{WIDGET}/meta-live2d/asr",
        data={"sessionId": session},
        files={"file": ("voice.wav", b"invalid WAV", "audio/wav")},
    )
    assert invalid.status_code == 422
    assert appClient.post(f"{WIDGET}/meta-live2d/tts", json=tts_payload).json() == {"audio": "YXVkaW8="}
    assert appClient.post(f"{WIDGET}/demo/tts", json=tts_payload).status_code == 401


def test_widget_chat_budget_is_shared_and_expires(monkeypatch):
    monkeypatch.setattr(widget_api, "widget_requests", widget_api.deque())
    monkeypatch.setattr(widget_api, "monotonic", lambda: 0)
    session = widget_api.WidgetSession("meta-live2d", 0)
    for _ in range(6):
        widget_api.reserve_chat(session)
    with pytest.raises(widget_api.HTTPException) as error:
        widget_api.reserve_chat(session)
    assert error.value.status_code == 429
    monkeypatch.setattr(widget_api, "monotonic", lambda: 60)
    widget_api.reserve_chat(session)
    for _ in range(113):
        widget_api.reserve_chat(widget_api.WidgetSession("meta-live2d", 60))
    with pytest.raises(widget_api.HTTPException) as error:
        widget_api.reserve_chat(widget_api.WidgetSession("meta-live2d", 60))
    assert error.value.status_code == 429
    monkeypatch.setattr(widget_api, "monotonic", lambda: 3660)
    widget_api.reserve_chat(session)
