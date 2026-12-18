# Desktop widget deployment

This configuration reproduces the ARM64 desktop widget under `/meta-live2d`.
The web image proxies the five public widget operations to the internal API.
The API is not published by default. It uses one process because sessions and
rate budgets are held in memory; restarts clear them. Use shared state before
adding workers or replicas.

## Configure and build

1. Copy `deploy/widget.env.example` to `deploy/widget.env`, then fill in your
   server-side LLM gateway URL, project credential, model, and Bailian key.
   `deploy/widget.env` is ignored by Git. Never expose these values as
   `NEXT_PUBLIC_*` variables or put them in the JSON application configuration.
2. Edit `configs/apps/sentio_apps.json` to set the widget `allowed_origins` to
   your trusted desktop origins. The localhost origins are development examples.
3. Run `docker compose -f deploy/compose.yaml up -d --build` from the repository
   root. It builds both images from source, with the checked-in frontend
   package lock. `META_LIVE2D_PLATFORM` defaults to `linux/arm64`; set it to
   `linux/amd64` when deploying to an x86 machine. Optional
   `META_LIVE2D_WEB_IMAGE`, `META_LIVE2D_API_IMAGE`, and
   `META_LIVE2D_ENV_FILE` override image labels and the secret-file path.
4. Include `deploy/nginx-rate.conf` in the host nginx `http` context and
   `deploy/nginx-app.conf` inside the desired TLS server block. The web port is
   restricted to `127.0.0.1:3038`. Test nginx configuration before reloading.
5. Add the embed below to the desktop. Use HTTPS; Chrome microphone access also
   requires permission in both site settings and the operating system.

```html
<script>
window.sentioConfig = {
  baseUrl: '/meta-live2d', appId: 'meta-live2d',
  pageId: 'deployment', displayMode: 'avatar'
};
</script>
<script defer src="/meta-live2d/embed.js"></script>
```

`compose.public-api.yaml` is an optional loopback-only API debugging override;
production normally needs only the web entry. The supplied nginx example
exposes widget routes only, not engine-management APIs. API payload validation
still applies after the nginx 9 MiB upload ceiling.

## Speech behavior

Bailian ASR uses `qwen-audio-3.1-asr-flash`; TTS uses
`qwen-audio-3.1-tts-flash` and `longanlingxin_v3.1`. The adapter intentionally
uses a fixed official endpoint and an allowlisted official audio-download host.
It does not accept arbitrary URLs or forward API credentials to downloads.
The model and voice are fixed adapter constants; the JSON entries document them.

Widget speech requires a scoped session, valid PCM WAV input of at most 30
seconds, and TTS text of at most 1,200 characters. ASR and TTS each allow six
requests per session per minute and 120 per API process per hour. Configured
Meta-Live2D chat has the same budget. These are shared availability/cost limits,
not user authentication. The upstream gateway must enforce its own project
permissions and quota. A failed provider request consumes its reservation.

When WebGL is unavailable, the embedded widget displays the character portrait
and retains text/voice chat; the full Sentio application retains renderer error
feedback. This fallback does not supply animated Live2D rendering without WebGL.

## Checks

```sh
python -m pytest test/test_widget_api.py test/test_bailian_speech.py -q
cd web
node --experimental-strip-types --test tests/*.test.mjs
pnpm exec tsc --noEmit
pnpm run lint
pnpm run build
```

Provider credentials and live microphones are not required for the adapter unit
tests. Those tests mock provider calls; live provider quota, ARM64 image builds,
and browser microphone access require separate deployment checks.

## Desktop voice conversation

The embedded widget has an explicit Start voice conversation button. A pause ends a spoken turn, which is transcribed and sent automatically. Recording pauses during recognition and reply playback, then resumes. Ending the conversation, collapsing the widget or hiding the page releases the microphone. A session lasts up to two minutes, and fifteen seconds without speech ends capture without an ASR request.

Text input remains available outside voice sessions. Users grant browser and operating-system microphone permissions themselves. The detector uses local audio volume and silence. Noisy environments may require retrying or using text. Existing server quotas and the 30-second audio limit still apply.

### Avatar conversation

In the embedded desktop presentation, click the character to start voice
conversation and click it again to end. The latest assistant reply appears in a
bubble above and to the left of the character. Open chat keeps the full text
composer and history. Switching between compact and full presentation ends
capture and playback, while preserving the same scoped conversation history.
Microphone capture still requires browser permission and releases on hidden
page, session timeout, presentation switch or disposal.
