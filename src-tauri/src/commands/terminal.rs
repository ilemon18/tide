use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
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

/// The Rust side owns the whole PTY session: master, writer, child
pub struct PtySession {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    /// Owning window: reclaimed when the window is destroyed, otherwise the shell keeps running
    pub owner: String,
}

impl PtySession {
    pub fn kill(&self) {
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
    id: String,
    data: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyExitEvent {
    id: String,
}

/// Incremental UTF-8 decoding: join chunks into complete chars so split multi-byte chars are not garbled
fn decode_incremental(pending: &mut Vec<u8>) -> String {
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(s) => {
                out.push_str(s);
                pending.clear();
                return out;
            }
            Err(err) => {
                let valid = err.valid_up_to();
                if valid > 0 {
                    out.push_str(std::str::from_utf8(&pending[..valid]).unwrap_or(""));
                    pending.drain(..valid);
                }
                match err.error_len() {
                    Some(len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..len);
                    }
                    // Incomplete char at the end; wait for the next chunk
                    None => return out,
                }
            }
        }
    }
}

#[tauri::command(async)]
pub fn pty_open(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: Option<String>,
    rel: Option<String>,
    shell: Option<String>,
    cols: u16,
    rows: u16,
    dark: bool,
) -> AppResult<String> {
    // cwd may be "a directory inside the workspace": the frontend sends root + relative dir, and the backend still validates it
    let cwd = match root {
        Some(r) if !r.is_empty() => {
            let root_path = state.authorize(&r)?;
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
    let session = Arc::new(PtySession {
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        child: Mutex::new(child),
        owner: window.label().to_string(),
    });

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

    // Merge thread: coalesce frequent small chunks into one frame, flushing on timeout even with no
    // new data. Checking the clock only when data arrives would strand the last output after a
    // command ends (usually the new prompt) in acc.
    let app_handle = app.clone();
    let thread_id = id.clone();
    std::thread::spawn(move || {
        let mut pending: Vec<u8> = Vec::with_capacity(64);
        let mut acc = String::new();
        let emit = |acc: &mut String| {
            if acc.is_empty() {
                return;
            }
            let _ = app_handle.emit(
                "pty:data",
                PtyDataEvent {
                    id: thread_id.clone(),
                    data: std::mem::take(acc),
                },
            );
        };
        loop {
            let closed = match rx.recv_timeout(Duration::from_millis(8)) {
                Ok(chunk) if chunk.is_empty() => true,
                Ok(chunk) => {
                    pending.extend_from_slice(&chunk);
                    acc.push_str(&decode_incremental(&mut pending));
                    if acc.len() >= 32 * 1024 {
                        emit(&mut acc);
                    }
                    false
                }
                // Flush when idle: the shell prompt should not wait for the next keystroke
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    emit(&mut acc);
                    false
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => true,
            };
            if closed {
                break;
            }
        }
        emit(&mut acc);

        let _ = app_handle.emit(
            "pty:exit",
            PtyExitEvent {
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
