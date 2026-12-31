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

- The shared `agentVoice.showButton` switch gates setup, the composer microphone, shortcut and recording. Turning it off cancels active capture and retains saved configuration.
- Keep setup open and unsaved fields (including credentials) in memory per tab across focus, visibility
  and section changes. Clear on cancel, successful submission, reset or final tab close.
- One window owns the in-memory recording and retry. Cancel on owner loss, hide and exit. See
  `src-tauri/src/voice/capture.rs` for PCM bounds and `src-tauri/src/voice/mod.rs` for expiry.
- Confirm the upload destination and model before capture. Rust compares persisted settings before
  upload. Send audio only to that endpoint, with no redirects, CLI context or automatic fallback.
  Separate voice credentials bind to the service and URL in the OS store. Reject disabled models before
  saving. Roll back failed credential edits only while the attempted settings still own the save.
- Allow direct model changes without recording. Live preview is off by default per window and requires
  separate consent for clips during capture plus the final upload. Keep previews bounded and disposable
  (see `capture.rs` and `mod.rs`). Only the full recording can produce an edit or retry.
- Show the session model and elapsed time during capture. The voice shortcut finishes active recording.
  Allow manual retry of retained audio for network errors, timeouts and explicit rate limits. Distinguish
  billing from throttling using bounded provider codes only. Unknown 429 responses stay ambiguous.
  Release retained audio on failed retry setup. Distinguish focus loss and interrupted audio from
  permission errors. Keep blocked transcripts available and explain how to insert or copy them.
- Insert one undoable edit in the originating [composer](./agent-composer.md). Changed drafts require
  manual insertion. Never submit, queue, invoke a tool or consume a paste token during transcription.
