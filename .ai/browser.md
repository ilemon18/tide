---
summary: Remote pages, snapshots
scope:
  - src-tauri/src/inspect.js
  - src/components/AgentWorkspaceDialog*.tsx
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

`browser.rs` owns the isolated window, per-frame collector and page-to-Markdown conversion. Snapshots become text
attachments ([agent.md](./agent.md)); settings: [settings.md](./settings.md); lifecycle: [runtime.md](./runtime.md).

- Remote pages never receive Tauri IPC or Tide's app CSP. The collector runs in every frame including cross-origin
  iframes and returns readable text plus table rows. Native read-back uses a per-window token so site CSP cannot block
  it; caps live in `browser.rs` and mirror `agent/mod.rs`. Canvas-only/scriptless pages degrade to readable text.
- `browser.open` targets the agent window. Assistant and structured-question links use the system default browser
  when the agent browser is disabled. Both routes validate URLs in Rust. Opening never sends
  context; reading back is a separate click. One `browser-` window reuses its login/session cookie store. Only
  absolute HTTP(S) URLs pass; `file:`, `javascript:` and `data:` are rejected on open and navigation.
- Exclude the window from blank-window reuse, cycling, second-launch focus, Dock reopen, Git targeting, project flush
  and PTY/grant reaping.
- Local inspection is a separate opt-in action on a loopback top-level page. Scope the session to its window and draft. Keep capture bounded and transient, stop on navigation or dismissal, and re-read before attaching editable text. Never open source paths from page data. Search the authorized root only on request. Limits live in `inspect.js` and `browser.rs`.
