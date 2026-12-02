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

`browser.rs` owns the window, the collector injected into every frame, and the page-to-Markdown
conversion. The chat side owns nothing new: a snapshot becomes a normal text attachment
([agent.md](./agent.md)). Settings field and schema: [settings.md](./settings.md); window lifecycle:
[runtime.md](./runtime.md).

## Why a separate window

- The agent CLI reads files, not pages. A login-gated document behind a CloudFront-style share link is
  unreachable for the CLI's own fetch, so the page has to be read by Tide and handed over as context.
- Remote pages get no Tauri IPC: an `https` origin is not local, so every command is refused. The
  window therefore cannot act on the app, however hostile the page is. The app CSP is injected only
  into `tauri://` responses, so external pages still run their own scripts.

## Reading a page

- `initialization_script_for_all_frames` installs the collector in every frame, including
  cross-origin `<iframe>` bodies, which the main frame cannot read. Each frame answers a
  `postMessage` fan-out with `innerText` plus one pipe-separated line per table row.
- `browser_read` calls the fan-out, waits a fixed beat, then reads `__tideFrames` back through
  `eval_with_callback`. That callback is native, so a site CSP cannot block it. A per-window token
  filters replies.
- Limits: 16 KiB per frame, 32 KiB per document, 12 frames, `… [truncated]` on a character boundary.
  These mirror the attachment caps in `agent/mod.rs`.
- Degradation is honest: a page that paints into a canvas, or a frame under `sandbox` without
  scripts, yields only the readable text of the frame that answered.

## Entry points

Three ways in, all explicit — the agent never opens a window on its own:

- The `browser.open` command asks for a URL.
- A link inside an assistant reply opens in this window instead of navigating Tide's own webview.
- A link quoted in a structured question gets a button right on the card, because "this page needs a
  login" is exactly the case where the user wants the window next to the chat.

Read-back stays a separate click; opening a window never sends anything to the model.

## Window contract

- One window at a time, label prefix `browser-`. Opening a URL while it exists navigates that window,
  so two tabs never split one login session. The platform default data store keeps cookies across a
  restart.
- Only absolute `http`/`https` URLs pass; `file:`, `javascript:` and `data:` are rejected on open and
  cancelled on later navigation.
- The label prefix is excluded from blank-window reuse, window cycling, second-launch focusing,
  Dock reopen and the Git menu target, and it skips the frontend flush plus PTY/grant reaping, all of
  which belong to project windows.

## Change map

Keep the collector, the read-back expression and the frame/document caps aligned with
`agent/mod.rs`. Gate: [checks.md](./checks.md).