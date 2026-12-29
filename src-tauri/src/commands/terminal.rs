use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::{Condvar, Mutex};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::error::{AppError, AppResult};
#[cfg(windows)]
use crate::proc;
use crate::state::AppState;

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

/// Variables that turn git's interactive commands into silent no-ops.
///
/// A GUI launch (Finder, Dock, `open`, an automation harness) can carry `GIT_EDITOR=true` or a
/// `GIT_SEQUENCE_EDITOR` override in the process environment. The PTY then inherits it, and
/// `git rebase -i` / `git commit` return immediately with the untouched message — the editor never
/// opens, which reads as "vim is broken". Terminal.app never has these because they come from a
/// profile this app does not source, so drop them and let git pick its own editor (or the user's
/// `.gitconfig`). An explicit override in the user's shell profile still applies: the login shell
/// sources it after this.
const GIT_EDITOR_OVERRIDES: [&str; 2] = ["GIT_EDITOR", "GIT_SEQUENCE_EDITOR"];

fn scrub_git_editor_overrides(cmd: &mut CommandBuilder) {
    for key in GIT_EDITOR_OVERRIDES {
        cmd.env_remove(key);
    }
}

/// `COLORFGBG` is `<foreground>;<background>` using ANSI palette indices. TUIs such as Claude Code
/// read the last field to choose their own light or dark theme; 0-6 and 8 mean dark, the rest light.
/// Without it they assume a dark terminal and paint pale text on Tide's light palettes.
fn colorfgbg(dark: bool) -> &'static str {
    if dark {
        "15;0"
    } else {
        "0;15"
    }
}

/// Default shell.
///
/// Windows has no `$SHELL`, and a fallback like `/bin/zsh` only yields "file not found" there;
/// the login flag (`-l`) is also invalid for cmd / PowerShell.
/// So return [program, extra args] per platform, with the shell from settings taking priority.
fn shell_launch(requested: Option<&str>) -> (String, Vec<String>) {
    let wanted = requested.map(str::trim).filter(|s| !s.is_empty());

    #[cfg(windows)]
    {
        if let Some(shell) = wanted {
            return (shell.to_string(), Vec::new());
        }
        // PowerShell ships with Windows 10/11; Git Bash / WSL come from user settings
        for candidate in ["pwsh.exe", "powershell.exe"] {
            if in_windows_dir(candidate) || in_path(candidate) {
                return (candidate.to_string(), vec!["-NoLogo".to_string()]);
            }
        }
        // Last resort: COMSPEC points at cmd.exe; fall back to the literal name (always on PATH)
        let comspec = std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".to_string());
        (comspec, Vec::new())
    }

    #[cfg(not(windows))]
    {
        let shell = wanted
            .map(str::to_string)
            .or_else(|| std::env::var("SHELL").ok().filter(|s| !s.is_empty()))
            .unwrap_or_else(|| default_unix_shell().to_string());
        (shell, vec!["-l".to_string()])
    }
}

#[cfg(not(windows))]
fn default_unix_shell() -> &'static str {
    if cfg!(target_os = "macos") {
        "/bin/zsh"
    } else {
        "/bin/bash"
    }
}

#[cfg(windows)]
fn in_windows_dir(name: &str) -> bool {
    let Some(root) = std::env::var_os("SystemRoot") else {
        return false;
    };
    let dir = std::path::PathBuf::from(root).join("System32");
    // PowerShell lives in System32\WindowsPowerShell\v1.0\
    dir.join(name).is_file()
        || dir
            .join("WindowsPowerShell")
            .join("v1.0")
            .join(name)
            .is_file()
}

#[cfg(windows)]
fn in_path(name: &str) -> bool {
    let Some(path) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&path).any(|dir| dir.join(name).is_file())
}

/// UTF-8 locale for the shell.
///
/// A GUI app launched from Finder/Dock does not inherit the login shell's environment, so the PTY
/// child would run under the C locale. zsh's line editor (ZLE) then classifies every byte as its own
/// character and echoes multibyte text as `<00e4><00b8><00ad>…`, which looks like garbled pasting
/// even though the bytes the shell receives are correct. Set a UTF-8 locale so width, IME input and
/// echo all agree with what the frontend renders.
///
/// Windows shells keep their native encoding, so this is Unix-only.
#[cfg(not(windows))]
fn utf8_locale() -> &'static str {
    static LOCALE: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    LOCALE.get_or_init(resolve_utf8_locale).as_str()
}

#[cfg(not(windows))]
fn resolve_utf8_locale() -> String {
    // The user's own language first: macOS keeps it in AppleLocale and it is always available, even
    // when Tide was launched from Finder with an empty environment.
    #[cfg(target_os = "macos")]
    if let Some(locale) = macos_apple_locale().and_then(|value| normalize_locale(&value)) {
        return locale;
    }

    // Otherwise reuse an inherited UTF-8 setting (launching from a terminal via `pnpm tauri dev`).
    for key in ["LC_ALL", "LC_CTYPE", "LANG"] {
        let Ok(value) = std::env::var(key) else { continue };
        if !has_utf8(&value) {
            continue;
        }
        if let Some(locale) = normalize_locale(&value) {
            // macOS ships no C.UTF-8: passing it makes zsh fall back to C, which is the bug itself.
            #[cfg(target_os = "macos")]
            {
                if locale == "C.UTF-8" || locale == "POSIX.UTF-8" {
                    continue;
                }
            }
            return locale;
        }
    }

    "en_US.UTF-8".to_string()
}

/// macOS stores the user's language in `AppleLocale` (e.g. `zh_CN`, `en_US@rg=uszzzz`).
#[cfg(target_os = "macos")]
fn macos_apple_locale() -> Option<String> {
    let output = std::process::Command::new("defaults")
        .args(["read", "-g", "AppleLocale"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

/// `zh_CN` / `zh_CN.UTF-8` / `zh-Hans-CN` → `<tag>.UTF-8`; never invent a tag for empty input.
#[cfg(not(windows))]
fn normalize_locale(value: &str) -> Option<String> {
    // `en_US@currency=USD` carries region preferences after `@`; keep only the locale tag.
    let tag = value.trim().split('@').next().unwrap_or_default().trim();
    if tag.is_empty() {
        return None;
    }
    let base = tag.split('.').next().unwrap_or(tag).trim();
    let base = base.replace('-', "_");
    if base.is_empty() {
        return None;
    }
    Some(format!("{base}.UTF-8"))
}

#[cfg(not(windows))]
fn has_utf8(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    lower.contains("utf-8") || lower.contains("utf8")
}

// Bound both large bursts and streams of tiny events between the PTY and WebView.
// Only the dedicated emitter waits. Input, resize and other PTYs remain independent.
const BATCH_BYTES: usize = 128 * 1024;
const BATCH_EVENTS: usize = 64;
const IN_FLIGHT: u64 = 2;

#[derive(Default)]
struct OutputWindow {
    sent: u64,
    acknowledged: u64,
    bytes: usize,
    events: usize,
    closed: bool,
}

#[derive(Default)]
struct OutputFlow {
    window: Mutex<OutputWindow>,
    ready: Condvar,
}

impl OutputFlow {
    fn acknowledge(&self, checkpoint: u64) {
        let mut window = self.window.lock();
        if checkpoint > window.acknowledged && checkpoint <= window.sent {
            window.acknowledged = checkpoint;
            self.ready.notify_one();
        }
    }

    fn close(&self) {
        self.window.lock().closed = true;
        self.ready.notify_one();
    }

    fn send(&self, data: String, retry: Duration, mut emit: impl FnMut(String, Option<u64>)) {
        let mut window = self.window.lock();
        while !window.closed && window.sent - window.acknowledged >= IN_FLIGHT {
            if self.ready.wait_for(&mut window, retry).timed_out() {
                // A lost reply must not stall a live shell. Retry only the receipt request.
                let checkpoint = window.sent;
                drop(window);
                emit(String::new(), Some(checkpoint));
                window = self.window.lock();
            }
        }
        if window.closed {
            return;
        }
        window.bytes += data.len();
        window.events += 1;
        let checkpoint = if window.bytes >= BATCH_BYTES || window.events >= BATCH_EVENTS {
            window.bytes = 0;
            window.events = 0;
            window.sent += 1;
            Some(window.sent)
        } else {
            None
        };
        drop(window);
        emit(data, checkpoint);
    }
}

/// The Rust side owns the whole PTY session: master, writer, child
pub struct PtySession {
    output: Arc<OutputFlow>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    /// Owning window: reclaimed when the window is destroyed, otherwise the shell keeps running
    pub owner: String,
}

impl PtySession {
    pub fn kill(&self) {
        self.output.close();
        let mut child = self.child.lock();
        let pid = child.process_id();
        #[cfg(unix)]
        if let Some(pid) = pid {
            // portable-pty makes the shell the session leader (setsid), so pgid == pid. Signal the
            // whole process group with SIGHUP / SIGTERM, then SIGKILL as a backstop: killing only the
            // shell would leave the dev server it started holding the port.
            let pgid = -(pid as i32);
            unsafe {
                libc::kill(pgid, libc::SIGHUP);
                libc::kill(pgid, libc::SIGTERM);
                libc::kill(pgid, libc::SIGKILL);
            }
        }
        // No process groups on Windows: `child.kill()` stops only the shell and the dev server it
        // started keeps the port. Kill the whole tree instead (taskkill, no extra dependency).
        #[cfg(windows)]
        if let Some(pid) = pid {
            let _ = proc::command("taskkill")
                .args(["/T", "/F", "/PID", &pid.to_string()])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyDataEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    checkpoint: Option<u64>,
    id: String,
    data: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyExitEvent {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<u32>,
}

/// Append the complete UTF-8 prefix. At most three trailing bytes can span reads.
fn decode_incremental(pending: &mut Vec<u8>, out: &mut String) {
    let mut rest = pending.as_slice();
    while !rest.is_empty() {
        match std::str::from_utf8(rest) {
            Ok(text) => {
                out.push_str(text);
                rest = &[];
            }
            Err(err) => {
                let (prefix, suffix) = rest.split_at(err.valid_up_to());
                out.push_str(std::str::from_utf8(prefix).unwrap_or_default());
                rest = suffix;
                let Some(len) = err.error_len() else { break };
                out.push('\u{FFFD}');
                rest = &rest[len..];
            }
        }
    }
    let consumed = pending.len() - rest.len();
    pending.drain(..consumed);
}

/// Sleep indefinitely while idle. Continuous ConPTY output must not keep moving the
/// deadline, and the prompt must be emitted even when there is no next read.
fn pump_output(rx: std::sync::mpsc::Receiver<Vec<u8>>, mut emit: impl FnMut(String)) {
    const FRAME: Duration = Duration::from_millis(8);
    const FRAME_BYTES: usize = 32 * 1024;
    let mut pending = Vec::new();
    let mut acc = String::new();
    let mut deadline: Option<Instant> = None;
    loop {
        let chunk = if let Some(end) = deadline {
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() || acc.len() >= FRAME_BYTES {
                emit(std::mem::take(&mut acc));
                deadline = None;
                continue;
            }
            match rx.recv_timeout(left) {
                Ok(bytes) => bytes,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        } else {
            let Ok(bytes) = rx.recv() else { break };
            bytes
        };
        if chunk.is_empty() {
            break;
        }
        pending.extend_from_slice(&chunk);
        decode_incremental(&mut pending, &mut acc);
        if !acc.is_empty() && deadline.is_none() {
            deadline = Some(Instant::now() + FRAME);
        }
    }
    if !pending.is_empty() {
        acc.push('\u{FFFD}');
    }
    if !acc.is_empty() {
        emit(acc);
    }
}

#[derive(serde::Serialize)]
pub struct Listener {
    open: bool,
    owner: Option<String>,
}

// A displayed PID never authorizes stopping a task.
fn listener_owner(port: u16) -> Option<String> {
    #[cfg(target_os="macos")]
    {
        let result = crate::proc::command("/usr/sbin/lsof")
            .args(["-nP", "-a", "-sTCP:LISTEN", "-Fpc", &format!("-iTCP:{port}")]).output().ok()?;
        let text = String::from_utf8_lossy(&result.stdout);
        let mut lines = text.lines();
        let pid = lines.next()?.strip_prefix('p')?.parse::<u32>().ok()?;
        let process = lines.next()?.strip_prefix('c')?;
        if lines.any(|line| line.starts_with('p')) { return None }
        Some(format!("{process} · PID {pid}"))
    }
    #[cfg(windows)]
    {
        let program = std::path::PathBuf::from(std::env::var_os("SystemRoot")?).join("System32/netstat.exe");
        let result = crate::proc::command(program).args(["-ano","-p","TCP"]).output().ok()?;
        let text = String::from_utf8_lossy(&result.stdout);
        let mut ids = std::collections::BTreeSet::new();
        for line in text.lines() {
            let fields: Vec<_> = line.split_whitespace().collect();
            if fields.len() == 5 && fields[3] == "LISTENING" &&
                fields[1].rsplit(':').next()?.parse::<u16>().ok() == Some(port) {
                ids.insert(fields[4].parse::<u32>().ok()?);
            }
        }
        (ids.len() == 1).then(|| format!("PID {}", ids.first().copied().unwrap_or_default()))
    }
    #[cfg(not(any(target_os="macos",windows)))]
    { let _ = port; None }
}

#[tauri::command(async)]
pub fn local_port(port: u16) -> Listener {
    use std::net::{TcpStream, SocketAddr};
    let timeout = std::time::Duration::from_millis(300);
    let open = [SocketAddr::from(([127,0,0,1],port)), SocketAddr::from(([0,0,0,0,0,0,0,1],port))]
        .iter().any(|addr| TcpStream::connect_timeout(addr,timeout).is_ok());
    Listener { open, owner: if open {listener_owner(port)} else {None} }
}

#[tauri::command(async)]
pub fn pty_open(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: Option<String>,
    rel: Option<String>,
    shell: Option<String>,
    service: Option<String>,
    cols: u16,
    rows: u16,
    dark: bool,
) -> AppResult<String> {
    // cwd may be "a directory inside the workspace": the frontend sends root + relative dir, and the backend still validates it
    let cwd = match root {
        Some(r) if !r.is_empty() => {
            let root_path = if service.is_some() {
                state.authorize_window(window.label(), &r)?
            } else { state.authorize(&r)? };
            let sub = rel.unwrap_or_default();
            if sub.is_empty() {
                Some(root_path)
            } else {
                let target = crate::state::resolve_in_root(&root_path, &sub)?;
                crate::state::assert_inside(&root_path, &target)?;
                if target.is_dir() {
                    Some(target)
                } else {
                    target.parent().map(|p| p.to_path_buf()).or(Some(root_path))
                }
            }
        }
        _ => None,
    };

    let (shell, shell_args) = shell_launch(shell.as_deref());

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| AppError::p("terminal.createFailed", [("error", e.to_string())]))?;

    let mut cmd = CommandBuilder::new(&shell);
    for arg in &shell_args {
        cmd.arg(arg);
    }
    if let Some(service) = service {
        if cwd.is_none() || service.is_empty() || service.len() > 16384 || service.chars().any(char::is_control) {
            return Err(AppError::c("path.invalidEmpty"));
        }
        #[cfg(windows)]
        cmd.arg(if shell.to_ascii_lowercase().ends_with("cmd.exe") { "/C" } else { "-Command" });
        #[cfg(not(windows))]
        cmd.arg("-c");
        cmd.arg(service);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    // Tell starship / zsh plugins they are inside an IDE terminal, like VSCode does
    cmd.env("TERM_PROGRAM", "vscode");
    cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
    cmd.env("COLORFGBG", colorfgbg(dark));
    // Without a UTF-8 locale zsh's line editor echoes multibyte input byte by byte (see utf8_locale).
    // Windows shells keep their native encoding, so this stays Unix-only.
    #[cfg(not(windows))]
    {
        let locale = utf8_locale();
        cmd.env("LANG", locale);
        cmd.env("LC_CTYPE", locale);
    }
    // Without a project context fall back to the home dir: never inherit the app process cwd (e.g. build output/)
    if let Some(dir) = cwd.or_else(crate::paths::home_dir) {
        cmd.cwd(dir);
    }
    scrub_git_editor_overrides(&mut cmd);

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| AppError::p("terminal.shellFailed", [("error", e.to_string())]))?;
    drop(pair.slave);

    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| AppError::p("terminal.readFailed", [("error", e.to_string())]))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| AppError::p("terminal.writeFailed", [("error", e.to_string())]))?;

    let id = format!("pty-{}", NEXT_ID.fetch_add(1, Ordering::Relaxed));
    let output = Arc::new(OutputFlow::default());
    let session = Arc::new(PtySession {
        output: output.clone(),
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        child: Mutex::new(child),
        owner: window.label().to_string(),
    });

    let owner = session.owner.clone();
    state.ptys.lock().insert(id.clone(), session);

    // Reader thread only does "read -> send". A bounded channel makes the reader block when the
    // frontend falls behind, so the PTY backpressures instead of output piling up in memory.
    let (tx, rx) = std::sync::mpsc::sync_channel::<Vec<u8>>(64);
    let mut reader = reader;
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        // Empty chunk means EOF
        let _ = tx.send(Vec::new());
    });

    // A distinct event name per window keeps Tauri from evaluating every output
    // payload in unrelated WebViews, even when they have their own terminals.
    let app_handle = app.clone();
    let thread_id = id.clone();
    std::thread::spawn(move || {
        let data_event = format!("pty:data:{owner}");
        pump_output(rx, |data| {
            output.send(data, Duration::from_secs(5), |data, checkpoint| {
                let _ = app_handle.emit_to(
                    owner.as_str(),
                    &data_event,
                    PtyDataEvent {
                        id: thread_id.clone(),
                        data,
                        checkpoint,
                    },
                );
            });
        });
        let ended = app_handle.state::<AppState>().ptys.lock().get(&thread_id).cloned();
        let code = ended.and_then(|session| session.child.lock().try_wait().ok().flatten().map(|s| s.exit_code()));
        let _ = app_handle.emit_to(
            owner.as_str(),
            &format!("pty:exit:{owner}"),
            PtyExitEvent {
                code,
                id: thread_id.clone(),
            },
        );

        // Reclaim the session after the shell exits, avoiding zombies and memory leaks
        let removed = app_handle
            .state::<AppState>()
            .ptys
            .lock()
            .remove(&thread_id);
        if let Some(session) = removed {
            session.kill();
        }
    });

    Ok(id)
}

#[tauri::command]
pub fn pty_ack(state: State<'_, AppState>, window: tauri::Window, id: String, checkpoint: u64) {
    let session = state.ptys.lock().get(&id).cloned();
    if let Some(session) = session.filter(|session| session.owner == window.label()) {
        session.output.acknowledge(checkpoint);
    }
}

#[tauri::command(async)]
pub fn pty_write(state: State<'_, AppState>, id: String, data: String) -> AppResult<()> {
    let session = state.ptys.lock().get(&id).cloned();
    let Some(session) = session else {
        return Err(AppError::c("terminal.closed"));
    };
    let mut writer = session.writer.lock();
    writer
        .write_all(data.as_bytes())
        .map_err(|e| AppError::p("terminal.writeFailed", [("error", e.to_string())]))?;
    writer.flush().ok();
    Ok(())
}

#[tauri::command(async)]
pub fn pty_resize(state: State<'_, AppState>, id: String, cols: u16, rows: u16) -> AppResult<()> {
    let session = state.ptys.lock().get(&id).cloned();
    let Some(session) = session else {
        return Ok(());
    };
    let master = session.master.lock();
    master
        .resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| AppError::p("terminal.resizeFailed", [("error", e.to_string())]))?;
    Ok(())
}

#[tauri::command(async)]
pub fn pty_close(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let removed = state.ptys.lock().remove(&id);
    if let Some(session) = removed {
        session.kill();
    }
    Ok(())
}
#[cfg(all(test, not(windows)))]
mod locale_tests {
    use super::{has_utf8, normalize_locale, scrub_git_editor_overrides, utf8_locale};

    #[cfg(not(windows))]
    use portable_pty::CommandBuilder;

    #[test]
    fn normalizes_macos_language_tags_to_a_utf8_codeset() {
        // `defaults read -g AppleLocale` returns a bare tag; it must never reach the shell as-is
        assert_eq!(normalize_locale("zh_CN").as_deref(), Some("zh_CN.UTF-8"));
        assert_eq!(normalize_locale("en_US").as_deref(), Some("en_US.UTF-8"));
        // An encoding already present is replaced, not doubled
        assert_eq!(normalize_locale("zh_CN.UTF-8").as_deref(), Some("zh_CN.UTF-8"));
        assert_eq!(normalize_locale("en_US.ISO8859-1").as_deref(), Some("en_US.UTF-8"));
        // BCP-47 style script subtags become the POSIX underscore form
        assert_eq!(normalize_locale("zh-Hans-CN").as_deref(), Some("zh_Hans_CN.UTF-8"));
        assert_eq!(normalize_locale("  ja_JP  ").as_deref(), Some("ja_JP.UTF-8"));
        // Region preferences after `@` are not part of the codeset
        assert_eq!(normalize_locale("en_US@currency=USD").as_deref(), Some("en_US.UTF-8"));
        assert_eq!(normalize_locale(""), None);
        assert_eq!(normalize_locale("   "), None);
        assert_eq!(normalize_locale("."), None);
        assert_eq!(normalize_locale("@currency=USD"), None);
    }

    #[test]
    fn detects_an_inherited_utf8_locale() {
        assert!(has_utf8("en_US.UTF-8"));
        assert!(has_utf8("zh_CN.utf8"));
        assert!(has_utf8("UTF-8"));
        // A bare tag or a latin-1 setting must not be reused: zsh would still split multibyte input
        assert!(!has_utf8("zh_CN"));
        assert!(!has_utf8("C"));
        assert!(!has_utf8("en_US.ISO8859-1"));
    }

    #[test]
    fn always_resolves_to_utf8() {
        // Whatever the launching environment, the shell never starts without a UTF-8 codeset
        assert!(has_utf8(utf8_locale()));
        // Resolved once per process so spawning a terminal never shells out again
        assert!(std::ptr::eq(utf8_locale(), utf8_locale()));
    }

    #[test]
    fn drops_inherited_git_editor_overrides_but_keeps_other_environment() {
        // A harness/Finder launch leaves `GIT_EDITOR=true` in the process env; passing it on makes
        // `git rebase -i` finish without ever opening an editor.
        let mut cmd = CommandBuilder::new("zsh");
        cmd.env("GIT_EDITOR", "true");
        cmd.env("GIT_SEQUENCE_EDITOR", "true");
        cmd.env("TIDE_KEEP_ME", "kept");
        scrub_git_editor_overrides(&mut cmd);
        assert_eq!(cmd.get_env("GIT_EDITOR"), None);
        assert_eq!(cmd.get_env("GIT_SEQUENCE_EDITOR"), None);
        // Only the editor hijack is removed: PATH, locale and everything else still reach the shell
        assert_eq!(cmd.get_env("TIDE_KEEP_ME"), Some(std::ffi::OsStr::new("kept")));
    }
}

#[cfg(test)]
mod color_tests {
    use super::colorfgbg;

    #[test]
    fn colorfgbg_reports_the_active_background_side() {
        // Claude Code reads only the last field: 0-6 and 8 select its dark theme, 7 and 9-15 light.
        assert_eq!(colorfgbg(true), "15;0");
        assert_eq!(colorfgbg(false), "0;15");
    }
}

#[cfg(test)]
mod output_tests {
    use super::{decode_incremental, pump_output, OutputFlow, BATCH_BYTES, BATCH_EVENTS};
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn batches_by_size_or_event_count_and_retries_only_the_receipt() {
        let flow = OutputFlow::default();
        let mut checkpoints = Vec::new();
        for _ in 0..BATCH_EVENTS {
            flow.send("x".into(), Duration::ZERO, |_, checkpoint| {
                checkpoints.extend(checkpoint);
            });
        }
        flow.send("y".repeat(BATCH_BYTES), Duration::ZERO, |_, checkpoint| {
            checkpoints.extend(checkpoint);
        });
        assert_eq!(checkpoints, [1, 2]);
        flow.acknowledge(3); // Cannot grant credit for a future batch.
        let mut frames = Vec::new();
        flow.send("next".into(), Duration::ZERO, |data, checkpoint| {
            assert!(frames.len() < 2);
            frames.push((data, checkpoint));
            if let Some(id) = checkpoint {
                flow.acknowledge(id);
                flow.acknowledge(1);
            }
        });
        assert_eq!(frames, [(String::new(), Some(2)), ("next".into(), None)]);
        assert_eq!(flow.window.lock().acknowledged, 2);
    }

    #[test]
    fn close_releases_a_full_output_window_without_sending_more_data() {
        let flow = OutputFlow::default();
        for _ in 0..super::IN_FLIGHT {
            flow.send("x".repeat(BATCH_BYTES), Duration::ZERO, |_, _| {});
        }
        flow.send("late".into(), Duration::ZERO, |data, _| {
            assert!(data.is_empty());
            flow.close();
        });
    }

    #[test]
    fn incremental_decoder_carries_only_incomplete_bytes() {
        let mut pending = b"a\xffb\xf0\x9f".to_vec();
        let mut out = String::new();
        decode_incremental(&mut pending, &mut out);
        assert_eq!(out, "a\u{FFFD}b");
        assert_eq!(pending, [0xf0, 0x9f]);
        pending.extend_from_slice(b"\x98\x80!");
        decode_incremental(&mut pending, &mut out);
        assert_eq!(out, "a\u{FFFD}b😀!");
        assert!(pending.is_empty());
    }

    #[test]
    fn flushes_split_output_and_truncated_utf8_at_eof_or_disconnect() {
        for explicit_eof in [true, false] {
            let (tx, rx) = mpsc::channel();
            tx.send(b"start \xe4".to_vec()).unwrap();
            tx.send(b"\xb8\xad\xe2\x82".to_vec()).unwrap();
            if explicit_eof {
                tx.send(Vec::new()).unwrap();
            }
            drop(tx);
            let mut frames = Vec::new();
            pump_output(rx, |data| frames.push(data));
            assert_eq!(frames.concat(), "start 中\u{FFFD}");
        }
    }

    #[test]
    fn delivers_a_prompt_while_the_shell_stays_open() {
        let (tx, rx) = mpsc::channel();
        let (published, results) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            pump_output(rx, |data| published.send(data).unwrap());
        });
        tx.send(b"$ ".to_vec()).unwrap();
        assert_eq!(results.recv_timeout(Duration::from_secs(2)).unwrap(), "$ ");
        drop(tx);
        worker.join().unwrap();
    }
}

