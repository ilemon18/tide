---
summary: Dictation
scope:
  - .ai/voice.md
  - src/components/AgentVoice*.tsx
  - src/lib/agentVoice*.ts
  - src/lib/useVoiceInput*.ts
  - src-tauri/src/voice/**
  - src-tauri/Info.plist
keywords:
  - microphone
  - dictation
  - transcription
  - 语音
---
# Voice input

- One window owns the in-memory recording and retry. Cancel on owner loss, hide and exit. See
  `src-tauri/src/voice/capture.rs` for PCM bounds and `src-tauri/src/voice/mod.rs` for expiry.
- Confirm the upload destination and model before capture. Rust compares persisted settings before
  upload. Send audio only to that endpoint, with no redirects, CLI context or automatic fallback.
  Separate voice credentials bind to the service and URL in the OS store.
- Insert one undoable edit in the originating [composer](./agent-composer.md). Changed drafts require
  manual insertion. Never submit, queue, invoke a tool or consume a paste token during transcription.
