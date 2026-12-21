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

`live_preview.rs` owns loopback listeners, responses and caps; `goLive` is window-local state with no IPC/timer before
starting or opening the list.

- Go Live defaults on; disabling hides it and stops previews. Dirty named HTML saves before start. Each window/file
  pair reuses or gets an independent loopback listener from 5500, incrementing only on address-in-use.
- Reads stay in the authorized root, reject hidden/traversal/symlink escapes and never cache bodies. Exact file grants
  serve one file; related resources require its folder. Watchers bump revisions; the injected client polls only while
  visible and CSP may block it. Close/exit stops servers and workers; no PTY, child server or recursive watcher exists.

