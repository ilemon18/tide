---
summary: Update checks, download and install
scope:
  - .ai/updates.md
  - src/components/ReleaseNotes*.tsx
  - src/components/UpdateBadge.tsx
  - src/components/UpdateBadge.test.tsx
  - src/lib/version.ts
  - src/lib/update.ts
  - src/lib/updateView.ts
  - src/lib/updateView.test.ts
  - src/store/update.ts
  - src/store/update.test.ts
  - src/store/update.startup.test.ts
  - src-tauri/src/update.rs
  - src/lib/useWindowEvents.ts
  - src/components/SettingsView.tsx
  - src/components/SettingsView.test.tsx
  - src/components/StatusBar.tsx
keywords:
  - update
  - download
  - install
  - 更新
  - 下载
  - 安装
---
# Application updates

Rust `src-tauri/src/update.rs` owns the state machine; store drives it. About and status badge share actions.

- Debug builds never check/download/badge. Release automatic checks/downloads share one `loaded && autoUpdate` gate:
  startup waits for the previous-install report (failure wins), hydration or enabling after launch triggers once, and
  unrelated/off states dedupe. Install needs consent and restarts; accept only HTTPS GitHub URLs and verify size
  plus manifest SHA-256. Never commit generated `latest.json`.
- Manual checks bypass cache and never use stale data. Download never auto-installs; Install saves the window first, including [Agent drafts and chat writes](./agent-storage.md) via `agentBridge`.
  Recheck enabled recovery in the initiating primary window after file saves. Keep the download ready and require a
  new Install click if unsent work lacks a copy or matching chat/root in the last successfully saved session.
  Link to Agent tasks for failed or waiting copies only. A missing session entry requires retrying installation.
  Successful automatic downloads stay quiet. Check (including cached fallback), download, install and restart
  failures share copyable diagnostics in the error toast and About. On macOS and Windows include only
  allowlisted installer events matching the pending attempt from the bounded local log tail in `update.rs`.
  Report a failed macOS relaunch separately when the new version is already running.
  Never copy the raw log or follow a path from the pending marker. Missing installer URLs stay a manual release-page action. Retry uses only the
  new asset, busy states dedupe, timeout returns to Install and failed downloads remove partial files. Storage-full
  errors are localized.
- Automatic installers atomically record editor windows in cycle order, including blank windows and pending
  projects, excluding browser windows. Setup consumes the marker once, independently of reporting.
  Restore each window by its original index before show, using display-relative logical bounds and
  maximization. Keep windows reachable after display changes. Missing placements retain default centering.
- About starts with installed notes collapsed and shows newer release notes separately. Vite bundles only the matching version’s notes from changes/releases.json; Markdown rejects
  HTML/images and opens only allowlisted links.

