use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    error::{AppError, AppResult},
    paths, proc,
    state::AppState,
};

static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
const MAX_RUNNING_GIT_ACTIONS: usize = 8;
const QUIET_OUTPUT_LIMIT: usize = 64 * 1024;

#[derive(Clone, Serialize, Deserialize)]
pub struct GitAction {
    pub id: String,
    pub name: String,
    pub command: String,
}
#[derive(Serialize)]
pub struct GitActions {
    pub revision: String,
    pub actions: Vec<GitAction>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Limits {
    actions: usize,
    name_bytes: usize,
    command_bytes: usize,
    config_bytes: u64,
}
#[derive(Deserialize)]
struct Preset {
    id: String,
    name: String,
    macos: String,
    linux: String,
    windows: String,
}
#[derive(Deserialize)]
struct Defaults {
    limits: Limits,
    defaults: Vec<Preset>,
}
fn defaults() -> &'static Defaults {
    static DATA: std::sync::OnceLock<Defaults> = std::sync::OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/lib/gitActionDefaults.json"))
            .expect("bundled Git action defaults")
    })
}
fn preset_command<'a>(preset: &'a Preset, platform: &str) -> &'a str {
    match platform {
        "windows" => &preset.windows,
        "macos" => &preset.macos,
        _ => &preset.linux,
    }
}
fn move_async_tags_last(actions: &mut Vec<GitAction>) {
    if let Some(index) = actions.iter().position(|action| action.id == "async-tags") {
        if index + 1 < actions.len() {
            let action = actions.remove(index);
            actions.push(action);
        }
    }
}
fn path(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|error| AppError::new(error.to_string()))?
        .join("git-actions.json"))
}
fn validate(actions: &[GitAction]) -> AppResult<()> {
    let limits = &defaults().limits;
    let mut ids = std::collections::HashSet::new();
    if actions.len() > limits.actions {
        return Err(AppError::c("git.outputLimit"));
    }
    for action in actions {
        if action.id.is_empty()
            || action.id.len() > 64
            || !action
                .id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
            || !ids.insert(&action.id)
            || action.name.trim().is_empty()
            || action.command.trim().is_empty()
            || action.command.contains('\0')
        {
            return Err(AppError::c("git.invalidQuery"));
        }
        if action.name.len() > limits.name_bytes || action.command.len() > limits.command_bytes {
            return Err(AppError::c("git.outputLimit"));
        }
    }
    Ok(())
}
fn read(path: &Path) -> AppResult<GitActions> {
    let bytes = match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => {
            return Err(AppError::c("fs.symlinkUnsupported"))
        }
        Ok(meta) if !meta.is_file() => return Err(AppError::c("git.invalidQuery")),
        Ok(meta) if meta.len() > defaults().limits.config_bytes => {
            return Err(AppError::c("git.outputLimit"))
        }
        Ok(_) => {
            let mut bytes = Vec::new();
            std::fs::File::open(path)?
                .take(defaults().limits.config_bytes + 1)
                .read_to_end(&mut bytes)?;
            if bytes.len() as u64 > defaults().limits.config_bytes {
                return Err(AppError::c("git.outputLimit"));
            }
            bytes
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => vec![],
        Err(error) => return Err(AppError::io(path, error)),
    };
    let mut actions: Vec<GitAction> = if bytes.is_empty() {
        defaults()
            .defaults
            .iter()
            .map(|preset| GitAction {
                id: preset.id.clone(),
                name: preset.name.clone(),
                command: preset_command(
                    preset,
                    if cfg!(windows) {
                        "windows"
                    } else if cfg!(target_os = "macos") {
                        "macos"
                    } else {
                        "linux"
                    },
                )
                .into(),
            })
            .collect()
    } else {
        serde_json::from_slice(&bytes).map_err(|error| AppError::new(error.to_string()))?
    };
    move_async_tags_last(&mut actions);
    validate(&actions)?;
    Ok(GitActions {
        revision: format!("{:x}", Sha256::digest(&bytes)),
        actions,
    })
}
fn save(path: &Path, actions: &[GitAction], revision: &str) -> AppResult<GitActions> {
    validate(actions)?;
    if read(path)?.revision != revision {
        return Err(AppError::c("git.graphChanged"));
    }
    let bytes = serde_json::to_vec(actions).map_err(|error| AppError::new(error.to_string()))?;
    if bytes.len() as u64 > defaults().limits.config_bytes {
        return Err(AppError::c("git.outputLimit"));
    }
    paths::write_atomic(path, &bytes)?;
    read(path)
}
#[tauri::command(async)]
pub fn git_actions(app: tauri::AppHandle) -> AppResult<GitActions> {
    let _lock = LOCK.lock();
    read(&path(&app)?)
}
#[tauri::command(async)]
pub fn git_save_actions(
    app: tauri::AppHandle,
    actions: Vec<GitAction>,
    revision: String,
) -> AppResult<GitActions> {
    let _lock = LOCK.lock();
    save(&path(&app)?, &actions, &revision)
}

/// A temporary batch file backing a multiline Windows Git action.
struct GitActionScript(PathBuf);
impl Drop for GitActionScript {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// A quiet Git action process; output is captured only for a failure tail.
pub struct GitActionProcess {
    _script: Option<GitActionScript>,
    child: Mutex<Child>,
    stopped: AtomicBool,
    pub owner: String,
    pub root: PathBuf,
}

impl GitActionProcess {
    pub fn stop(&self) {
        let mut child = self.child.lock();
        if self.stopped.swap(true, Ordering::AcqRel) {
            return;
        }
        // The waiter uses try_wait and never holds this lock across a running process's lifetime.
        kill_tree(&mut child);
        let _ = child.wait();
    }
}

impl Drop for GitActionProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

fn kill_tree(child: &mut Child) {
    let pid = child.id();
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        let _ = proc::command("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitActionExitEvent {
    id: String,
    code: Option<i32>,
    success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    output: Option<String>,
}

fn append_quiet_output(output: &Arc<Mutex<String>>, data: &str) {
    let mut output = output.lock();
    output.push_str(data);
    if output.len() > QUIET_OUTPUT_LIMIT {
        let mut trim = output.len() - QUIET_OUTPUT_LIMIT;
        while !output.is_char_boundary(trim) {
            trim += 1;
        }
        output.drain(..trim);
    }
}

// Preserve UTF-8 characters split between pipe reads; only genuinely invalid bytes are replaced.
fn read_output(mut reader: impl Read, mut emit: impl FnMut(String)) {
    let mut buf = [0u8; 8192];
    let mut pending = Vec::new();
    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(size) => pending.extend_from_slice(&buf[..size]),
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
        loop {
            match std::str::from_utf8(&pending) {
                Ok(text) => {
                    if !text.is_empty() {
                        emit(text.to_owned());
                    }
                    pending.clear();
                    break;
                }
                Err(error) => {
                    let valid = error.valid_up_to();
                    if valid > 0 {
                        emit(String::from_utf8_lossy(&pending[..valid]).into_owned());
                        pending.drain(..valid);
                    }
                    match error.error_len() {
                        Some(size) => {
                            emit("\u{fffd}".into());
                            pending.drain(..size);
                        }
                        None => break,
                    }
                }
            }
        }
    }
    if !pending.is_empty() {
        emit(String::from_utf8_lossy(&pending).into_owned());
    }
}

fn capture_reader(reader: impl Read + Send + 'static, output: Arc<Mutex<String>>) -> JoinHandle<()> {
    std::thread::spawn(move || {
        read_output(reader, |data| append_quiet_output(&output, &data));
    })
}

fn prepare_shell_command(command: &str, cwd: &Path) -> AppResult<(Command, Option<GitActionScript>)> {
    #[cfg(windows)]
    if command.contains(['\n', '\r']) {
        use std::io::Write;
        use std::os::windows::process::CommandExt;
        let path = std::env::temp_dir().join(format!(
            "tide-git-action-{}.cmd",
            crate::agent::uuid_v4()
        ));
        let script = GitActionScript(path.clone());
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        file.write_all(
            format!(
                "@echo off\r\nchcp 65001 >nul\r\n{}\r\n",
                command.replace("\r\n", "\n").replace('\n', "\r\n")
            )
            .as_bytes(),
        )?;
        file.sync_all()?;
        // The command is data in a batch file, so %% loop variables and multiple lines retain CMD semantics.
        let mut cmd = proc::command("cmd.exe");
        cmd.args(["/D", "/S", "/C"])
            .raw_arg("\"\"%TIDE_GIT_ACTION_SCRIPT%\"\"")
            .env("TIDE_GIT_ACTION_SCRIPT", &path)
            .current_dir(cwd);
        if let Some(path) = crate::agent::providers::augmented_path() {
            cmd.env("PATH", path);
        }
        return Ok((cmd, Some(script)));
    }
    Ok((shell_command(command, cwd), None))
}

fn shell_command(command: &str, cwd: &Path) -> Command {
    #[cfg(windows)]
    let mut cmd = {
        let mut cmd = proc::command("cmd.exe");
        cmd.args(["/D", "/S", "/C", command]);
        cmd
    };
    #[cfg(not(windows))]
    let mut cmd = {
        use std::os::unix::process::CommandExt;
        let mut cmd = proc::command("/bin/sh");
        cmd.args(["-c", command]);
        cmd.process_group(0);
        cmd
    };
    cmd.current_dir(cwd);
    if let Some(path) = crate::agent::providers::augmented_path() {
        cmd.env("PATH", path);
    }
    cmd
}

/// Run one Git action silently. Success publishes only an exit event; failure carries a bounded
/// output tail for the Git error dialog.
#[tauri::command(async)]
pub fn git_action_run(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    id: String,
    command: String,
) -> AppResult<()> {
    // Close/release takes this same lock after revoking the grant, so a concurrent start is also reaped.
    let mut running = state.action_processes.lock();
    let root_path = state.authorize(&root)?;
    super::git::require_work_repo(&root_path.to_string_lossy())?;
    if state.owner_window_of(&root_path).as_deref() != Some(window.label()) {
        return Err(AppError::c("workspace.notAuthorized"));
    }
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || b"_-".contains(&ch))
        || running.contains_key(&id)
    {
        return Err(AppError::c("process.invalidId"));
    }
    if running
        .values()
        .filter(|process| process.owner == window.label())
        .count()
        >= MAX_RUNNING_GIT_ACTIONS
    {
        return Err(AppError::p(
            "process.tooManyRunning",
            [("limit", MAX_RUNNING_GIT_ACTIONS.to_string())],
        ));
    }
    let command = command.trim();
    if command.is_empty() {
        return Err(AppError::c("process.emptyCommand"));
    }
    let (mut process, script) = prepare_shell_command(command, &root_path)?;
    process
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = process
        .spawn()
        .map_err(|error| AppError::p("process.spawnFailed", [("error", error.to_string())]))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let owner = window.label().to_owned();
    let quiet_output = Arc::new(Mutex::new(String::new()));
    let action = Arc::new(GitActionProcess {
        _script: script,
        child: Mutex::new(child),
        stopped: AtomicBool::new(false),
        owner: owner.clone(),
        root: root_path,
    });
    running.insert(id.clone(), action.clone());
    drop(running);
    let mut readers = Vec::new();
    if let Some(reader) = stdout {
        readers.push(capture_reader(reader, quiet_output.clone()));
    }
    if let Some(reader) = stderr {
        readers.push(capture_reader(reader, quiet_output.clone()));
    }
    std::thread::spawn(move || {
        let status = loop {
            let result = action.child.lock().try_wait();
            match result {
                Ok(Some(status)) => break Some(status),
                Ok(None) => std::thread::sleep(Duration::from_millis(25)),
                Err(_) => {
                    action.stop();
                    break None;
                }
            }
        };
        // Reap descendants retaining pipe handles before draining both readers and publishing exit.
        action.stop();
        for reader in readers {
            let _ = reader.join();
        }
        let code = status.as_ref().and_then(std::process::ExitStatus::code);
        let success = status.map(|value| value.success()).unwrap_or(false);
        let output = if success {
            None
        } else {
            Some(quiet_output.lock().clone())
        };
        app.state::<AppState>()
            .action_processes
            .lock()
            .remove(&id);
        let _ = app.emit_to(
            owner.as_str(),
            "git-action:exit",
            GitActionExitEvent {
                id,
                code,
                success,
                output,
            },
        );
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Instant;

    #[test]
    fn async_tags_is_the_last_builtin_action() {
        assert_eq!(defaults().defaults.last().map(|preset| preset.id.as_str()), Some("async-tags"));
        let mut saved = vec![
            GitAction { id: "async-tags".into(), name: "Edited tags".into(), command: "user command".into() },
            GitAction { id: "custom".into(), name: "Custom".into(), command: "echo custom".into() },
        ];
        move_async_tags_last(&mut saved);
        assert_eq!(saved.iter().map(|action| action.id.as_str()).collect::<Vec<_>>(), ["custom", "async-tags"]);
        assert_eq!(saved[1].name, "Edited tags");
        assert_eq!(saved[1].command, "user command");
    }
    #[test]
    fn presets_select_platform_scripts_without_overriding_saved_edits() {
        let preset = Preset {
            id: "example".into(),
            name: "Example".into(),
            windows: "windows script".into(),
            macos: "mac script".into(),
            linux: "linux script".into(),
        };
        assert_eq!(preset_command(&preset, "windows"), "windows script");
        assert_eq!(preset_command(&preset, "macos"), "mac script");
        assert_eq!(preset_command(&preset, "linux"), "linux script");
        let repo = super::super::git_test_repo::TestRepo::new();
        let file = repo.root.join("actions.json");
        let mut config = read(&file).unwrap();
        config.actions[0].name = "My reset".into();
        config.actions[0].command = "echo user script".into();
        save(&file, &config.actions, &config.revision).unwrap();
        let saved = read(&file).unwrap();
        assert_eq!(saved.actions[0].name, "My reset");
        assert_eq!(saved.actions[0].command, "echo user script");
    }
    #[test]
    fn actions_preserve_multiline_scripts_and_reject_stale_or_large_writes() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let file = repo.root.join("actions.json");
        let mut config = read(&file).unwrap();
        assert_eq!(config.actions.len(), 3);
        config.actions[0].name = "My action".into();
        config.actions[0].command = "echo first\necho second\n".into();
        let saved = save(&file, &config.actions, &config.revision).unwrap();
        assert_eq!(saved.actions[0].command, "echo first\necho second\n");
        assert!(save(&file, &config.actions, &config.revision).is_err());
        config.actions[0].command = "x".repeat(defaults().limits.command_bytes + 1);
        assert!(save(&file, &config.actions, &saved.revision).is_err());
        assert!(save(&file, &[], &saved.revision)
            .unwrap()
            .actions
            .is_empty());
    }

    #[test]
    fn quiet_output_keeps_a_bounded_utf8_tail() {
        let output = Arc::new(Mutex::new(String::new()));
        append_quiet_output(&output, &"a".repeat(QUIET_OUTPUT_LIMIT));
        append_quiet_output(&output, "你好");
        let output = output.lock();
        assert!(output.len() <= QUIET_OUTPUT_LIMIT);
        assert!(output.ends_with("你好"));
    }

    #[test]
    fn decodes_utf8_across_individual_pipe_bytes() {
        struct OneByte<'a>(&'a [u8]);
        impl Read for OneByte<'_> {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                if self.0.is_empty() {
                    return Ok(0);
                }
                buf[0] = self.0[0];
                self.0 = &self.0[1..];
                Ok(1)
            }
        }
        let text = "hello \u{1f642}\u{6c49}\u{5b57}";
        let mut output = String::new();
        read_output(OneByte(text.as_bytes()), |chunk| output.push_str(&chunk));
        assert_eq!(output, text);
        output.clear();
        read_output(&b"bad\xff\xe2"[..], |chunk| output.push_str(&chunk));
        assert_eq!(output, "bad\u{fffd}\u{fffd}");
    }

    static NEXT_DIR: AtomicU64 = AtomicU64::new(1);

    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "tide-git-actions-{}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT_DIR.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&path).unwrap();
            Self(crate::paths::canon(&path).unwrap())
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn live_process(root: &Path, owner: &str) -> Arc<GitActionProcess> {
        #[cfg(windows)]
        let command = "ping -n 60 127.0.0.1 >NUL";
        #[cfg(not(windows))]
        let command = "sleep 60";
        let child = shell_command(command, root)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        Arc::new(GitActionProcess {
            _script: None,
            child: Mutex::new(child),
            stopped: AtomicBool::new(false),
            owner: owner.into(),
            root: root.to_path_buf(),
        })
    }

    #[test]
    fn root_release_and_window_cleanup_reap_only_their_owned_processes() {
        let dir = TestDir::new();
        let other_dir = TestDir::new();
        let state = AppState::default();
        state.register_root("main", &dir.0).unwrap();
        state.register_root("other", &other_dir.0).unwrap();
        let first = live_process(&dir.0, "main");
        let other = live_process(&other_dir.0, "other");
        state
            .action_processes
            .lock()
            .insert("first".into(), first.clone());
        state
            .action_processes
            .lock()
            .insert("other".into(), other.clone());
        let started = Instant::now();
        state.unregister_root("main", dir.0.to_str().unwrap());
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(first.child.lock().try_wait().unwrap().is_some());
        assert!(other.child.lock().try_wait().unwrap().is_none());
        state.kill_window_git_actions("other");
        assert!(other.child.lock().try_wait().unwrap().is_some());
        assert!(state.action_processes.lock().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn stop_kills_descendants_and_releases_their_output_pipe() {
        let dir = TestDir::new();
        let mut child = shell_command("sleep 60 & wait", &dir.0)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stdout = child.stdout.take().unwrap();
        let process = GitActionProcess {
            _script: None,
            child: Mutex::new(child),
            stopped: AtomicBool::new(false),
            owner: "main".into(),
            root: dir.0.clone(),
        };
        process.stop();
        let mut output = String::new();
        stdout.read_to_string(&mut output).unwrap();
        assert!(process.child.lock().try_wait().unwrap().is_some());
        process.stop(); // Cleanup is idempotent after reaping.
    }
}
