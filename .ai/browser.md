---
summary: Remote pages, snapshots
scope:
  - .ai/browser.md
  - src-tauri/src/browser.rs
keywords:
  - browser
  - page
  - webview
  - iframe
  - snapshot
  - login
  - 浏览器
  - 网页
---
# Agent browser window

## Ownership

`browser.rs` owns the window, the collector injected into every frame, and page-to-Markdown conversion. A
snapshot becomes a normal text attachment ([agent.md](./agent.md)). Settings: [settings.md](./settings.md);
window lifecycle: [runtime.md](./runtime.md).

## Isolation

The agent can read files but not login-gated pages, so Tide reads the page and hands over text. Remote pages
get no Tauri IPC because their origin is not local, and Tide's app CSP is not injected into external
responses. The window cannot act on the app, however hostile the page is.

## Reading a page

- `initialization_script_for_all_frames` installs the collector in every frame, including cross-origin iframe
  bodies. Each frame answers with `innerText` plus one table-row line per row.
- `browser_read` fans out, waits briefly, then reads `__tideFrames` through native `eval_with_callback`, which
  site CSP cannot block. A per-window token filters replies.
- Frame/document/frame-count caps and truncation belong to `browser.rs` and mirror `agent/mod.rs`. Pages that
  paint into canvas or run no scripts degrade to readable answered text.

## Entry points and window contract

- Entry is always explicit: `browser.open`, an assistant-reply link, or a link quoted in a structured question.
  Read-back is a separate click; opening never sends context.
- One window exists at a time with label prefix `browser-`. Opening another URL navigates it, preserving one
  login session. Cookies use the platform default data store.
- Only absolute HTTP(S) URLs pass; `file:`, `javascript:` and `data:` are rejected on open and later
  navigation. The window is excluded from blank-window reuse, cycling, second-launch focus, Dock reopen, Git
  menu targeting, project flush and PTY/grant reaping.

## Change map

Keep the collector, read-back expression and caps aligned with `agent/mod.rs`. Gate: [checks.md](./checks.md).
