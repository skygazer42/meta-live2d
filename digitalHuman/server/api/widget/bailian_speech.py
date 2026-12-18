"""Bounded server-side access to the fixed Bailian speech services."""
import base64
import io
import wave
from urllib.parse import urlsplit

import httpx

ENDPOINT = "https://dashscope.aliyuncs.com/api/v1/services/"
MAX_AUDIO_BYTES = 8 * 1024 * 1024
MAX_RESPONSE_BYTES = 512 * 1024
TTS_MODEL = "qwen-audio-3.1-tts-flash"
ASR_MODEL = "qwen-audio-3.1-asr-flash"
VOICE = "longanlingxin_v3.1"


async def _read(response: httpx.Response, limit: int) -> bytes:
    response.raise_for_status()
    chunks = bytearray()
    async for chunk in response.aiter_bytes():
        chunks.extend(chunk)
        if len(chunks) > limit:
            raise ValueError("Speech response exceeded its size limit")
    return bytes(chunks)


async def _post(client: httpx.AsyncClient, path: str, api_key: str, body: dict) -> dict:
    import json

    async with client.stream(
        "POST", ENDPOINT + path,
        headers={"Authorization": "Bearer " + api_key, "Content-Type": "application/json"},
        json=body,
    ) as response:
        result = json.loads(await _read(response, MAX_RESPONSE_BYTES))
    if not isinstance(result, dict) or not isinstance(result.get("output"), dict):
        raise ValueError("Speech service returned an invalid response")
    return result["output"]


def _audio_url(url: str) -> bool:
    parts = urlsplit(url)
    return (
        parts.scheme in ("https", "http")
        and parts.hostname == "dashscope-result-bj.oss-cn-beijing.aliyuncs.com"
        and parts.port in (None, 443)
        and not parts.username and not parts.password
    )


async def synthesize(text: str, api_key: str) -> bytes:
    async with httpx.AsyncClient(timeout=httpx.Timeout(35, connect=10), follow_redirects=False) as client:
        output = await _post(client, "audio/tts/SpeechSynthesizer", api_key, {
            "model": TTS_MODEL,
            "input": {"text": text},
            "parameters": {"voice": VOICE, "format": "wav", "sample_rate": 24000},
        })
        url = output.get("audio", {}).get("url", "")
        if not isinstance(url, str) or not _audio_url(url):
            raise ValueError("Speech service returned an unsupported audio address")
        # Bailian sometimes returns HTTP OSS links. Upgrade this fixed, validated
        # provider host to TLS before requesting the audio.
        url = urlsplit(url)._replace(scheme="https").geturl()
        # Download requests never carry the API key.
        async with client.stream("GET", url) as response:
            audio = await _read(response, MAX_AUDIO_BYTES)
        with wave.open(io.BytesIO(audio)) as wav:
            width, channels, rate = wav.getsampwidth(), wav.getnchannels(), wav.getframerate()
            if width != 2 or channels not in (1, 2) or not 8000 <= rate <= 48000:
                raise ValueError("Speech service returned an unsupported WAV format")
            # Generated WAV streams may contain a placeholder frame count.
            # Bound and count the actual PCM data, then write a finalized header.
            pcm = wav.readframes(rate * 180 + 1)
            frames, remainder = divmod(len(pcm), width * channels)
            if remainder or not 0 < frames <= rate * 180:
                raise ValueError("Speech service returned invalid audio duration")
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as wav:
            wav.setnchannels(channels)
            wav.setsampwidth(width)
            wav.setframerate(rate)
            wav.writeframes(pcm)
        return buffer.getvalue()


async def transcribe(recording: bytes, sample_rate: int, api_key: str) -> str:
    encoded = "data:audio/wav;base64," + base64.b64encode(recording).decode("ascii")
    async with httpx.AsyncClient(timeout=httpx.Timeout(35, connect=10), follow_redirects=False) as client:
        output = await _post(client, "aigc/multimodal-generation/generation", api_key, {
            "model": ASR_MODEL,
            "input": {"messages": [{"role": "user", "content": [
                {"type": "input_audio", "input_audio": {"data": encoded}},
            ]}]},
            "parameters": {"format": "wav", "sample_rate": str(sample_rate)},
        })
    text = output.get("text") or output.get("sentence", {}).get("text", "")
    if not isinstance(text, str) or len(text) > 4000:
        raise ValueError("Speech service returned an invalid transcript")
    return text.strip()
