//! One agent-facing browser window: loads a real remote page (with the user's own login session),
//! and turns the current page into a context attachment on demand.
//!
//! Why this shape:
//! - Remote pages get **no** Tauri IPC (an `https` origin is `!is_local`, so every command is
//!   rejected by the ACL). That is the security boundary we rely on: a hostile page can never call
//!   into Tide, however it is loaded.
//! - The app CSP is only injected into `tauri://` responses, so external pages run normally.
//! - `eval_with_callback` is native code, not page script, so it reads the page back regardless of
//!   the site's own CSP.
//! - A cross-origin `<iframe>` cannot be read from the main frame, which is exactly how sites like
//!   WorkBuddy present documents. `initialization_script_for_all_frames` runs in every frame, so a
//!   collector installed there can `postMessage` each frame's text back to the main frame.
//!
//! The window keeps its own profile through the platform default data store (WKWebView data store
//! on macOS, WebView2 user data folder on Windows), so a login survives a restart.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::error::{AppError, AppResult};

/// Window label prefix. Every generic "reusable blank window" or "focused window" rule excludes it.
pub const LABEL_PREFIX: &str = "browser-";
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// Per-frame and per-document caps, aligned with the attachment limits in `agent/mod.rs`
/// (32 KiB per attachment). A page that exceeds them is truncated, never silently dropped.
const MAX_FRAME_BYTES: usize = 16 * 1024;
const MAX_DOCUMENT_BYTES: usize = 32 * 1024;
/// How long the frames get to answer the collection fan-out. Table-heavy pages need a beat.
const COLLECT_WAIT: Duration = Duration::from_millis(350);
const READ_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_FRAMES: usize = 12;

/// The single live browser window; `None` while closed. One window means one login session.
#[derive(Default)]
pub struct BrowserRegistry {
    window: Mutex<Option<BrowserWindow>>,
}

struct BrowserWindow {
    label: String,
    token: String,
}

impl BrowserRegistry {
    pub fn label(&self) -> Option<String> {
        self.window.lock().as_ref().map(|window| window.label.clone())
    }
    fn token(&self) -> Option<String> {
        self.window.lock().as_ref().map(|window| window.token.clone())
    }
    fn set(&self, label: String, token: String) {
        *self.window.lock() = Some(BrowserWindow { label, token });
    }
    /// Forget a window only if it is the registered one: a newer window must not be cleared by a
    /// straggler `Destroyed` event from an older one.
    pub fn clear(&self, label: &str) {
        let mut guard = self.window.lock();
        if guard.as_ref().is_some_and(|window| window.label == label) {
            *guard = None;
        }
    }
    pub fn clear_all(&self) {
        *self.window.lock() = None;
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserState {
    pub open: bool,
    pub url: String,
}

/// Only absolute http(s) URLs with a host. Rejects `file:`, `javascript:`, `data:` and friends:
/// the window must never be able to reach local files or run a script URL.
pub fn validate_url(raw: &str) -> AppResult<tauri::Url> {
    let url = tauri::Url::parse(raw.trim()).map_err(|_| AppError::c("browser.invalidUrl"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(AppError::c("browser.invalidUrl"));
    }
    Ok(url)
}

/// The collector, injected into every frame (including cross-origin ones). It is deliberately
/// small and dependency-free: `postMessage` is the only channel that works across origins.
fn collector_script(token: &str) -> String {
    format!(
        r#"(function(){{
  if (window.__tideCollector) return;
  window.__tideCollector = true;
  var TOKEN = {token};
  var MAIN = window.parent === window;
  function frameText() {{
    return document.body ? (document.body.innerText || '') : '';
  }}
  function frameTables() {{
    var out = [];
    var tables = document.querySelectorAll('table');
    for (var i = 0; i < tables.length; i++) {{
      var rows = tables[i].querySelectorAll('tr');
      var lines = [];
      for (var r = 0; r < rows.length; r++) {{
        var cells = rows[r].querySelectorAll('th,td');
        var parts = [];
        for (var c = 0; c < cells.length; c++) {{
          parts.push((cells[c].innerText || '').replace(/\s+/g, ' ').trim());
        }}
        if (parts.join('')) lines.push(parts.join(' | '));
      }}
      if (lines.length) out.push(lines.join('\n'));
    }}
    return out;
  }}
  function snapshot() {{
    return {{ __tide: 'frame', token: TOKEN, url: location.href,
      title: document.title || '', text: frameText(), tables: frameTables() }};
  }}
  // Every frame answers the main frame's fan-out.
  window.addEventListener('message', function (event) {{
    var data = event.data;
    if (!data || data.__tide !== 'collect' || data.token !== TOKEN) return;
    try {{ window.parent.postMessage(snapshot(), '*'); }} catch (e) {{}}
  }}, false);
  if (!MAIN) return;
  // Main frame: one persistent listener, then a fan-out entry point the Rust side calls.
  window.__tideFrames = [];
  window.addEventListener('message', function (event) {{
    var data = event.data;
    if (!data || data.__tide !== 'frame' || data.token !== TOKEN) return;
    var frames = window.__tideFrames || (window.__tideFrames = []);
    for (var i = 0; i < frames.length; i++) if (frames[i].url === data.url) return;
    if (frames.length < {max_frames}) frames.push(data);
  }}, false);
  window.__tideCollect = function () {{
    var frames = window.__tideFrames = [];
    var own = snapshot();
    frames.push(own);
    var nodes = document.querySelectorAll('iframe');
    for (var i = 0; i < nodes.length; i++) {{
      try {{ nodes[i].contentWindow.postMessage({{ __tide: 'collect', token: TOKEN }}, '*'); }} catch (e) {{}}
    }}
    return frames.length;
  }};
}})();"#,
        token = serde_json::json!(token),
        max_frames = MAX_FRAMES
    )
}

/// The JSON the collector leaves on the main frame, decoded into one document.
#[derive(Debug, Deserialize)]
struct Frame {
    #[serde(default)]
    url: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    tables: Vec<String>,
}

/// Clip to a byte budget on a character boundary; the marker tells the model the text is partial.
fn clip(text: &str, budget: usize) -> String {
    if text.len() <= budget {
        return text.to_string();
    }
    let mut end = budget;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n… [truncated]", &text[..end])
}

/// One Markdown document from the collected frames. The first frame is the page itself; any extra
/// frame is labelled so the model can tell the document area from page chrome.
fn render(frames: &[Frame]) -> String {
    let mut out = String::new();
    let mut used = 0usize;
    for (index, frame) in frames.iter().enumerate() {
        let mut section = String::new();
        if index == 0 {
            section.push_str(&format!("# {}\n{}\n\n", frame.title.trim(), frame.url));
        } else {
            let label = if frame.title.trim().is_empty() {
                frame.url.clone()
            } else {
                format!("{} — {}", frame.title.trim(), frame.url)
            };
            section.push_str(&format!("## Frame: {label}\n"));
        }
        for table in &frame.tables {
            section.push_str("\n```\n");
            section.push_str(table);
            section.push_str("\n```\n");
        }
        let text = frame.text.trim();
        if !text.is_empty() {
            section.push('\n');
            section.push_str(text);
            section.push('\n');
        }
        if section.trim().is_empty() {
            continue;
        }
        let remaining = MAX_DOCUMENT_BYTES.saturating_sub(used);
        if remaining == 0 {
            out.push_str("\n… [truncated]\n");
            break;
        }
        let piece = clip(&section, remaining.min(MAX_FRAME_BYTES));
        used += piece.len();
        out.push_str(&piece);
    }
    out
}

fn now_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis())
        .unwrap_or_default()
}

/// Window caption: the host keeps several Tide windows distinguishable at a glance.
fn title_for(url: &tauri::Url) -> String {
    url.host_str()
        .map(|host| format!("Tide — {host}"))
        .unwrap_or_else(|| "Tide".to_string())
}

fn open_failed(error: impl ToString) -> AppError {
    AppError::p("browser.openFailed", [("error", error.to_string())])
}

fn read_failed(error: impl ToString) -> AppError {
    AppError::p("browser.readFailed", [("error", error.to_string())])
}

/// Build the window, or navigate the existing one so one login session is never split in two.
pub fn open(app: &tauri::AppHandle, raw: &str) -> AppResult<()> {
    let url = validate_url(raw)?;
    let state = app.state::<crate::state::AppState>();

    if let Some(label) = state.browser.label() {
        if let Some(window) = app.get_webview_window(&label) {
            window.navigate(url.clone()).map_err(open_failed)?;
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = app.emit("browser:changed", BrowserState { open: true, url: url.to_string() });
            return Ok(());
        }
        // Registered but gone: drop the stale entry and build a fresh window below.
        state.browser.clear(&label);
    }

    let seq = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let label = format!("{LABEL_PREFIX}{}-{seq}", std::process::id());
    let token = format!("{}-{seq}-{}", std::process::id(), now_millis());
    let script = collector_script(&token);

    // External pages also navigate through this handler when the user follows a link; keep the
    // window on the web and never let it wander into local files or script URLs.
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url.clone()))
        .title(title_for(&url))
        .inner_size(1180.0, 820.0)
        .min_inner_size(560.0, 420.0)
        .resizable(true)
        .center()
        .initialization_script_for_all_frames(script)
        .on_navigation(|target| matches!(target.scheme(), "http" | "https"));
    // Same WebView2 arguments as the project windows: they share one data directory and WebView2
    // refuses to mix argument sets in it.
    #[cfg(windows)]
    let builder = builder.additional_browser_args(crate::WEBVIEW_ARGS);
    builder.build().map_err(open_failed)?;

    state.browser.set(label.clone(), token);
    let _ = app.emit("browser:opened", BrowserState { open: true, url: url.to_string() });
    Ok(())
}

/// Read the current page into one Markdown snapshot: collect, wait for the frame fan-out, read back.
pub fn read(app: &tauri::AppHandle) -> AppResult<String> {
    let state = app.state::<crate::state::AppState>();
    let (label, token) = match (state.browser.label(), state.browser.token()) {
        (Some(label), Some(token)) => (label, token),
        // Nothing open, or the page was destroyed between the two lookups.
        _ => return Err(AppError::c("browser.notOpen")),
    };
    let window = app
        .get_webview_window(&label)
        .ok_or_else(|| AppError::c("browser.notOpen"))?;
    drop(state);

    // Ask the main frame to fan out, then let the frames answer before reading the result back.
    window
        .eval("window.__tideCollect && window.__tideCollect()")
        .map_err(read_failed)?;
    std::thread::sleep(COLLECT_WAIT);

    // The token is a plain synthesized string, so it is safe to inline as a JSON literal.
    let expression = format!(
        "JSON.stringify((window.__tideFrames || []).filter(function (frame) {{ \
         return frame && frame.token === {}; }}))",
        serde_json::json!(token)
    );
    let (sender, receiver) = std::sync::mpsc::channel::<String>();
    window
        .eval_with_callback(expression, move |payload| {
            let _ = sender.send(payload);
        })
        .map_err(read_failed)?;

    let payload = receiver.recv_timeout(READ_TIMEOUT).map_err(read_failed)?;
    // A callback may arrive as a JSON string literal wrapping our JSON, or as the raw JSON.
    let decoded = serde_json::from_str::<String>(&payload).unwrap_or(payload);
    let frames: Vec<Frame> = serde_json::from_str(&decoded).map_err(read_failed)?;
    if frames.is_empty() {
        return Err(AppError::c("browser.empty"));
    }
    let document = render(&frames);
    if document.trim().is_empty() {
        return Err(AppError::c("browser.empty"));
    }
    Ok(document)
}

pub fn close(app: &tauri::AppHandle) -> AppResult<()> {
    let state = app.state::<crate::state::AppState>();
    let Some(label) = state.browser.label() else {
        return Ok(());
    };
    // Drop the registration first: the `Destroyed` handler is what finalizes state, and a slow
    // destroy must not leave a label that `read` would happily target.
    state.browser.clear(&label);
    if let Some(window) = app.get_webview_window(&label) {
        window.destroy().map_err(|error| {
            AppError::p("browser.closeFailed", [("error", error.to_string())])
        })?;
    }
    let _ = app.emit("browser:closed", ());
    Ok(())
}

#[tauri::command(async)]
pub fn browser_open(app: tauri::AppHandle, url: String) -> AppResult<()> {
    open(&app, &url)
}

#[tauri::command(async)]
pub fn browser_open_external(url: String) -> AppResult<()> {
    let url = validate_url(&url)?;
    #[cfg(not(windows))]
    let opened = crate::update::open_in_browser(url.as_str()).map_err(open_failed)?.success();
    #[cfg(windows)]
    let opened = {
        use std::ptr::{null, null_mut};
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

        // Pass untrusted links directly to the URL handler, never through cmd.exe.
        let target: Vec<u16> = url.as_str().encode_utf16().chain([0]).collect();
        // SAFETY: target is NUL-terminated and lives through the call. Optional pointers are null.
        let result = unsafe {
            ShellExecuteW(null_mut(), null(), target.as_ptr(), null(), null(), SW_SHOWNORMAL)
        };
        (result as isize) > 32
    };
    if !opened {
        return Err(AppError::c("update.openFailedStatus"));
    }
    Ok(())
}

/// Returns the page snapshot as Markdown; the caller feeds it to the agent as a text attachment.
#[tauri::command(async)]
pub fn browser_read(app: tauri::AppHandle) -> AppResult<String> {
    read(&app)
}

#[tauri::command(async)]
pub fn browser_close(app: tauri::AppHandle) -> AppResult<()> {
    close(&app)
}

/// Whether a browser window is open, plus the URL currently loaded in it.
#[tauri::command(async)]
pub fn browser_state(app: tauri::AppHandle, state: State<'_, crate::state::AppState>) -> BrowserState {
    let Some(label) = state.browser.label() else {
        return BrowserState { open: false, url: String::new() };
    };
    let url = app
        .get_webview_window(&label)
        .and_then(|window| window.url().ok())
        .map(|url| url.to_string())
        .unwrap_or_default();
    BrowserState { open: true, url }
}

fn inspectable(url: &tauri::Url) -> bool {
    matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")) &&
        matches!(url.scheme(),"http" | "https") && url.username().is_empty() && url.password().is_none()
}

#[cfg(test)]
#[test]
fn inspection_rejects_remote_hosts_and_embedded_credentials() {
    for url in ["http://localhost:5173","https://127.0.0.1","http://[::1]"] {
        assert!(inspectable(&tauri::Url::parse(url).unwrap()));
    }
    for url in ["http://localhost.example.org","http://user@localhost","file:///etc/passwd"] {
        assert!(!inspectable(&tauri::Url::parse(url).unwrap()));
    }
}

#[tauri::command(async)]
pub fn browser_inspect(app: tauri::AppHandle, window: tauri::Window, action: String, session: String) -> AppResult<String> {
    let state = app.state::<crate::state::AppState>();
    let label = state.browser.label().ok_or_else(|| AppError::c("browser.notOpen"))?;
    let view = app.get_webview_window(&label).ok_or_else(|| AppError::c("browser.notOpen"))?;
    let url = view.url().map_err(read_failed)?;
    if !inspectable(&url) || session.len() > 100 ||
        !matches!(action.as_str(),"read" | "pick" | "errors" | "stop" | "both") {
        return Err(AppError::c("browser.invalidUrl"))
    }
    let owner = format!("{}:{}",window.label(),session);
    let script = format!("({})({}, {})", include_str!("inspect.js"), serde_json::json!(action),serde_json::json!(owner));
    let (tx,rx) = std::sync::mpsc::channel();
    view.eval_with_callback(script, move |payload| { let _ = tx.send(payload); }).map_err(read_failed)?;
    let raw = rx.recv_timeout(READ_TIMEOUT).map_err(read_failed)?;
    let value = serde_json::from_str::<String>(&raw).unwrap_or(raw);
    if value.len() > 32768 || view.url().map_err(read_failed)? != url {
        return Err(AppError::c("agent.context.limit"))
    }
    if action != "stop" && value.is_empty() { return Err(AppError::c("browser.empty")) }
    if action != "read" && action != "stop" { view.set_focus().map_err(read_failed)? }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_absolute_web_urls_pass() {
        assert!(validate_url("https://www.workbuddy.cn/space/d/x?ext2=copy_link").is_ok());
        assert!(validate_url("http://example.com").is_ok());
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "about:blank",
            "example.com",
            "",
        ] {
            assert!(validate_url(bad).is_err(), "{bad} must be rejected");
        }
    }

    #[test]
    fn truncation_keeps_character_boundaries() {
        let text = "驾驶".repeat(4000);
        let clipped = clip(&text, 1000);
        assert!(clipped.len() <= 1000 + "\n… [truncated]".len());
        assert!(clipped.ends_with("[truncated]"));
    }

    #[test]
    fn render_marks_extra_frames_and_tables() {
        let frames = vec![
            Frame { url: "https://a/x".into(), title: "Doc".into(), text: "hello".into(), tables: vec![] },
            Frame {
                url: "https://b/y".into(),
                title: "Inner".into(),
                text: "cell".into(),
                tables: vec!["D1 | Zoe\nD2 | Ryan".into()],
            },
        ];
        let out = render(&frames);
        assert!(out.starts_with("# Doc\nhttps://a/x"));
        assert!(out.contains("## Frame: Inner — https://b/y"));
        assert!(out.contains("D1 | Zoe"));
    }

    #[test]
    fn collector_embeds_the_token_and_never_hardcodes_a_site() {
        let script = collector_script("abc-123");
        assert!(script.contains("\"abc-123\""));
        assert!(script.contains("__tideCollect"));
        assert!(script.contains("__tideFrames"));
    }
}
