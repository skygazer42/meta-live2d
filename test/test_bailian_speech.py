import base64
import io
import json
import wave

import httpx
import pytest

from digitalHuman.server.api.widget import bailian_speech as speech
from digitalHuman.server.api.widget import widget_api_v0 as api


def wav_bytes(seconds=1):
    with io.BytesIO() as buffer:
        with wave.open(buffer, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(8000)
            wav.writeframes(b"\0\0" * 8000 * seconds)
        return buffer.getvalue()


@pytest.mark.asyncio
async def test_tts_download_uses_allowlisted_host_without_authorization(monkeypatch):
    audio = wav_bytes()
    streaming_audio = bytearray(audio)
    streaming_audio[4:8] = b"\xff" * 4
    streaming_audio[40:44] = b"\xff" * 4
    seen = []

    def handler(request):
        seen.append(request)
        if request.method == "POST":
            body = json.loads(request.content)
            assert body["model"] == speech.TTS_MODEL
            assert body["parameters"]["format"] == "wav"
            return httpx.Response(200, json={"output": {"audio": {
                "url": "http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/result.wav",
            }}})
        assert request.url.scheme == "https"
        assert "authorization" not in request.headers
        return httpx.Response(200, content=bytes(streaming_audio))

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(speech.httpx, "AsyncClient", lambda **kwargs: client)
    assert await speech.synthesize("你好", "private-key") == audio
    assert len(seen) == 2


@pytest.mark.asyncio
async def test_untrusted_audio_address_is_rejected_before_download(monkeypatch):
    count = 0

    def handler(request):
        nonlocal count
        count += 1
        return httpx.Response(200, json={"output": {"audio": {"url": "https://example.com/private"}}})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(speech.httpx, "AsyncClient", lambda **kwargs: client)
    with pytest.raises(ValueError, match="unsupported audio address"):
        await speech.synthesize("你好", "private-key")
    assert count == 1


@pytest.mark.asyncio
async def test_asr_embeds_wav_and_returns_transcript(monkeypatch):
    audio = wav_bytes()

    def handler(request):
        body = json.loads(request.content)
        assert body["model"] == speech.ASR_MODEL
        assert body["input"]["messages"][0]["content"][0]["input_audio"]["data"] == (
            "data:audio/wav;base64," + base64.b64encode(audio).decode()
        )
        return httpx.Response(200, json={"output": {"sentence": {"text": "你好。"}}})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(speech.httpx, "AsyncClient", lambda **kwargs: client)
    assert await speech.transcribe(audio, 8000, "private-key") == "你好。"


@pytest.mark.asyncio
async def test_audio_download_size_is_bounded():
    request = httpx.Request("GET", "https://example.test")
    response = httpx.Response(200, content=b"x" * 9, request=request)
    with pytest.raises(ValueError, match="size limit"):
        await speech._read(response, 8)


@pytest.fixture
def speech_project(monkeypatch):
    api.sessions.clear()
    api.speech_requests.clear()

    async def project(_):
        return {
            "asr_enable": True,
            "tts_enable": True,
            "widget": {"engines": {
                kind: {"name": "bailianSpeech", "config": {"api_key": "private-key"}}
                for kind in ("asr", "tts")
            }},
        }

    monkeypatch.setattr(api, "get_project", project)
    yield
    api.sessions.clear()
    api.speech_requests.clear()


def session(app_client):
    return app_client.post("/adh/widget/v0/meta-live2d/session").json()["sessionId"]


def test_speech_routes_require_session_and_do_not_expose_provider_error(appClient, monkeypatch, speech_project):
    async def fail(*args):
        raise ValueError("private-key")

    monkeypatch.setattr(speech, "synthesize", fail)
    endpoint = "/adh/widget/v0/meta-live2d/tts"
    assert appClient.post(endpoint, json={"sessionId": "missing", "text": "你好"}).status_code == 401
    result = appClient.post(endpoint, json={"sessionId": session(appClient), "text": "你好"})
    assert result.status_code == 502
    assert "private-key" not in result.text


def test_speech_limits_and_payload_budget(appClient, monkeypatch, speech_project):
    async def synthesize(*args):
        return wav_bytes()

    monkeypatch.setattr(speech, "synthesize", synthesize)
    endpoint = "/adh/widget/v0/meta-live2d/tts"
    sid = session(appClient)
    assert appClient.post(endpoint, json={"sessionId": sid, "text": "x" * 1201}).status_code == 422
    for _ in range(6):
        assert appClient.post(endpoint, json={"sessionId": sid, "text": "你好"}).status_code == 200
    assert appClient.post(endpoint, json={"sessionId": sid, "text": "你好"}).status_code == 429
    # A fresh session does not bypass the per-process hourly cap.
    api.speech_requests["tts"].extend([api.monotonic()] * 114)
    assert appClient.post(endpoint, json={"sessionId": session(appClient), "text": "你好"}).status_code == 429


def test_asr_rejects_overlong_audio_before_calling_provider(appClient, monkeypatch, speech_project):
    async def transcribe(*args):
        pytest.fail("Overlong audio reached provider")

    monkeypatch.setattr(speech, "transcribe", transcribe)
    sid = session(appClient)
    result = appClient.post("/adh/widget/v0/meta-live2d/asr", data={"sessionId": sid},
                           files={"file": ("audio.wav", wav_bytes(31), "audio/wav")})
    assert result.status_code == 422


def test_asr_and_tts_have_independent_session_quotas(appClient, monkeypatch, speech_project):
    async def synthesize(*args):
        return wav_bytes()

    async def transcribe(*args):
        return "你好"

    monkeypatch.setattr(speech, "synthesize", synthesize)
    monkeypatch.setattr(speech, "transcribe", transcribe)
    sid = session(appClient)
    for _ in range(6):
        assert appClient.post("/adh/widget/v0/meta-live2d/tts", json={"sessionId": sid, "text": "你好"}).status_code == 200
    result = appClient.post("/adh/widget/v0/meta-live2d/asr", data={"sessionId": sid},
                           files={"file": ("audio.wav", wav_bytes(), "audio/wav")})
    assert result.status_code == 200
    assert result.json() == {"text": "你好"}
