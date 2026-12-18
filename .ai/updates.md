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
  - src-tauri/src/update.rs
  - src/App.tsx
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

## Ownership

Rust `update.rs` owns the state machine; the frontend store drives it. Settings -> About and the status-bar
badge share one action model. Packaging: [checks.md](./checks.md).

## Update contracts

- Debug builds never report updates, run quiet checks or show the badge.
- Release builds run the quiet check and background download only when About -> Automatic updates is enabled.
  Downloads stop at a ready package; install is explicit consent to install and restart. Accept only HTTPS
  GitHub URLs and verify artifact size plus `latest.json` SHA-256. Never commit generated `latest.json`.
- Manual check forces a fresh response: skip cache, send no-cache, never fall back to stale cache and write a
  successful answer back. An available installer changes the action to Download, then Install. Installation
  saves the window before restart. Checks never download; manual downloads never install automatically.
- Retry starts a forced fresh check and downloads the newly answered release, never the prior asset. Busy
  states reject duplicates; restart timeout returns to Install with an error.
- Storage-full errors show a localized recovery message, and any failed download removes its incomplete
  installer file after closing the handle.
- The status-bar update badge and Settings share labels and state. Missing installers open the release page. About shows notes
  only for a newer checked release, from manifest `notes`; current or unchecked state shows no notes. Full
  history stays in repository/archive assets and never enters the app bundle or update response. Markdown
  rejects HTML/images and links use the allowlisted opener.
- The status-bar update badge keeps its action icon or progress ring and label on one vertically centered line.
- The action owns progress text. Captions add only installation behavior, destination, version/package
  details, current-version results or errors; omit duplicate busy/downloaded text.

## Change map

Change backend state, IPC, actions and labels together; preserve quiet/manual checks, HTTPS/size/hash
validation and explicit install consent. Gate: [checks.md](./checks.md).
