# Desktop voice conversation

The current microphone transcribes into a text draft and requires another send action. The desktop assistant needs an explicit voice entry, visible listening/thinking/speaking feedback, and a way to end capture.

Use an opt-in continuous conversation with the existing recorder, ASR, Data Ops chat and TTS player. A local detector ends a turn after one second of silence following speech. Silent captures are discarded. Recording pauses for transcription and playback, then resumes. A session ends after two minutes, when hidden or collapsed, when stopped, or on an error. Keep the existing typed composer and manual recorder outside the project widget. No new dependencies.

Implementation and verification

1. Add and test a pure utterance endpoint detector for silence, short noise, speech pauses and maximum duration.
2. Add a project voice control with explicit status, automatic send/rearm, cancellation and microphone error guidance. Keep all late callbacks tied to the active session.
3. Give the assistant a desktop-oriented greeting and concise spoken answers while preserving its project knowledge.
4. Run frontend tests, typecheck, lint and production build. Verify a browser conversation, silence, stopping, collapse, and microphone denial. Inspect desktop and narrow layouts.
5. Deploy versioned images with backups, test the public widget, and update the existing GitHub PR.

Privacy and limits

The microphone starts only after a click. Recognition requests are bounded by the existing server quotas. No microphone use during reply playback. Voice sessions are not persisted. Noise detection is local and does not use the camera.
