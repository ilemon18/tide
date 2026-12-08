---
summary: HTML preview and local service lifetimes
scope:
  - .ai/live-preview.md
  - src/components/GoLive*.tsx
  - src/store/goLive*.ts
  - src-tauri/src/live_preview.rs
keywords:
  - live
  - html
  - preview
  - server
  - 预览
  - 服务
---
# Local HTML preview

`live_preview.rs` owns loopback listeners, streamed responses and limits. `goLive` is window-local UI state;
no IPC, listeners or timers start until the user starts a preview or opens the running list.

- StatusBar places Go Live before the theme; it defaults on (`goLiveEnabled`). Disabling hides the entry and
  stops previews. Starting saves a dirty named HTML file first. A window/file pair reuses its server; other
  files/windows get independent listeners. Bind loopback from 5500, increment only on address-in-use, and keep
  owner checks on list/open/stop.
- The icon/text trigger uses pointer for HTML and not-allowed with a hint otherwise; the running list stays
  accessible from any file. Busy actions wait and reject duplicate starts.
- Reads stay in the authorized root, reject hidden/traversal/symlink escapes, support relative and
  root-relative resources, and stream without caching bodies. Exact external-file grants serve only that file;
  related resources require opening the containing folder.
- Workspace watchers bump revisions for running servers. An injected client polls only while visible; HTML
  metadata also detects edits. CSP may disallow the reload script.
- Closing a project/window or exiting stops matching services, wakes accept and joins workers. No PTYs, child
  web servers or recursive watchers are created. Buffer/stack/service caps live in Rust. The running list keeps
  only the external standalone-file related-assets hint.

Gate: [checks.md](./checks.md).
