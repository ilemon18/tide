use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::paths;
use crate::proc;
use crate::state::AppState;

pub mod task;

/// Timeout for network operations (pull / push / fetch)
pub(super) const NET_TIMEOUT: Duration = Duration::from_secs(180);
/// Read-only probes must never leave the status bar or branch menu spinning forever on Windows.
const READ_TIMEOUT: Duration = Duration::from_secs(20);
pub(super) static STASH_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    /// Single-char status: M A D R C T U
    pub status: String,
}

/// Git operation in progress (merge / cherry-pick / revert / rebase)
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitOperation {
    /// merge | cherry-pick | revert | rebase | am; the frontend maps it to a localized label
    pub kind: String,
    pub can_skip: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub is_repo: bool,
    pub branch: String,
    pub head: String,
    pub ahead: i32,
    pub behind: i32,
    pub staged: Vec<GitFile>,
    /// A commit includes the entire index, even when only a subdirectory is open.
    pub staged_outside_root: usize,
    pub staged_fingerprint: String,
    pub changes: Vec<GitFile>,
    pub untracked: Vec<GitFile>,
    /// Unmerged (conflicted) files; status is porcelain v2 two-letter XY: UU/AA/DU/UD/AU/UA/DD
    pub conflicts: Vec<GitFile>,
    pub operation: Option<GitOperation>,
    /// Commit message waiting for the in-progress operation (from MERGE_MSG / rebase message)
    pub pending_message: String,
    pub error: Option<String>,
}

impl GitStatus {
    /// Empty state on failure: is_repo comes from the caller (a repo whose status failed is still
    /// a repo, otherwise the frontend would treat a transient failure as "not in a git repo")
    fn empty(is_repo: bool, message: Option<String>) -> Self {
        Self {
            is_repo,
            branch: String::new(),
            head: String::new(),
            ahead: 0,
            behind: 0,
            staged: Vec::new(),
            staged_outside_root: 0,
            staged_fingerprint: String::new(),
            changes: Vec::new(),
            untracked: Vec::new(),
            conflicts: Vec::new(),
            operation: None,
            pending_message: String::new(),
            error: message,
        }
    }
}

/// Single git invocation wrapper: `GIT_TERMINAL_PROMPT=0` blocks interactive credential prompts
/// (otherwise commands hang), and `GIT_OPTIONAL_LOCKS=0` keeps status from taking index.lock so it
/// coexists with the IDE's own refresh.
pub(super) fn git_cmd(root: &str) -> Command {
    let mut cmd = proc::command("git");
    cmd.arg("-C").arg(root);
    // git must never open an editor: --continue / commit would hang on it
    cmd.args(["-c", "core.editor=true"]);
    if super::git_config::cached_for(root).disable_submodule_recursion {
        cmd.args([
            "-c",
            "submodule.recurse=false",
            "-c",
            "fetch.recurseSubmodules=false",
        ]);
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GIT_OPTIONAL_LOCKS", "0");
    cmd.env("GIT_EDITOR", "true");
    cmd.env("GIT_SEQUENCE_EDITOR", "true");
    cmd.env("GIT_MERGE_AUTOEDIT", "no");
    cmd.env("LC_ALL", "C");
    cmd.env("GIT_PAGER", "cat");
    cmd.stdin(Stdio::null());
    cmd
}

/// Per-command override that prevents every configured Git hook from running during a history rewrite.
/// The empty hooks directory is temporary; repository and global Git configuration stay untouched.
pub(super) struct GitHooksDisabled {
    path: PathBuf,
}

impl GitHooksDisabled {
    pub(super) fn new() -> AppResult<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let temp = std::env::temp_dir();
        let mut last_collision = None;
        for _ in 0..16 {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let path = temp.join(format!(
                "tide-git-no-hooks-{}-{stamp}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            let created = {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::DirBuilderExt;
                    let mut builder = std::fs::DirBuilder::new();
                    builder.mode(0o700).create(&path)
                }
                #[cfg(not(unix))]
                {
                    std::fs::create_dir(&path)
                }
            };
            match created {
                Ok(()) => return Ok(Self { path }),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    last_collision = Some((path, error));
                }
                Err(error) => return Err(AppError::io(&path, error)),
            }
        }
        let (path, error) = last_collision.unwrap_or_else(|| {
            (
                temp,
                std::io::Error::other("could not create an isolated Git hooks directory"),
            )
        });
        Err(AppError::io(&path, error))
    }

    pub(super) fn configure(&self, command: &mut Command) {
        let mut setting = OsString::from("core.hooksPath=");
        setting.push(self.path.as_os_str());
        command.arg("-c").arg(setting);
    }
}

impl Drop for GitHooksDisabled {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir(&self.path);
    }
}

pub(super) fn suppress_history_hooks(operation: &str) -> bool {
    matches!(operation, "rebase" | "merge" | "cherry-pick" | "revert")
}

fn spawn_error(e: std::io::Error) -> AppError {
    AppError::p("git.spawnFailed", [("error", e.to_string())])
}

fn run_bytes(root: &str, args: &[&str]) -> AppResult<(bool, Vec<u8>, String)> {
    let out = git_cmd(root).args(args).output().map_err(spawn_error)?;
    Ok((
        out.status.success(),
        out.stdout,
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

pub(super) fn run_text(root: &str, args: &[&str]) -> AppResult<(bool, String)> {
    let (ok, stdout, stderr) = run_bytes(root, args)?;
    let mut text = String::from_utf8_lossy(&stdout).to_string();
    if !ok {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&stderr);
    }
    Ok((ok, text))
}

/// Timed command runner that drains both pipes while waiting. Reading only after exit would deadlock once a
/// large `git status` / branch listing fills the OS pipe buffer before the timeout can fire.
fn run_bytes_with_deadline(
    root: &str,
    args: &[&str],
    timeout: Duration,
    timeout_code: &'static str,
    stdout_limit: Option<usize>,
) -> AppResult<(bool, Vec<u8>, String)> {
    let mut command = git_cmd(root);
    run_command_with_deadline(
        &mut command,
        args,
        timeout,
        timeout_code,
        stdout_limit,
    )
}

fn run_command_with_deadline(
    command: &mut Command,
    args: &[&str],
    timeout: Duration,
    timeout_code: &'static str,
    stdout_limit: Option<usize>,
) -> AppResult<(bool, Vec<u8>, String)> {
    read_command_with_deadline(command, args, timeout, timeout_code, move |mut stdout_pipe| {
        let mut bytes = Vec::new();
        if let Some(limit) = stdout_limit {
            (&mut stdout_pipe)
                .take(limit as u64)
                .read_to_end(&mut bytes)?;
            std::io::copy(&mut stdout_pipe, &mut std::io::sink())?;
            Ok(bytes)
        } else {
            stdout_pipe.read_to_end(&mut bytes).map(|_| bytes)
        }
    })
}

pub(super) fn read_git_output<T: Send + 'static>(
    root: &str,
    args: &[&str],
    read: impl FnOnce(std::process::ChildStdout) -> std::io::Result<T> + Send + 'static,
) -> AppResult<T> {
    let (ok, output, error) = read_command_with_deadline(
        &mut git_cmd(root), args, READ_TIMEOUT, "git.readTimeout", read,
    )?;
    if !ok {
        return Err(AppError::new(error.trim().to_owned()));
    }
    Ok(output)
}

fn read_command_with_deadline<T: Send + 'static>(
    command: &mut Command,
    args: &[&str],
    timeout: Duration,
    timeout_code: &'static str,
    read: impl FnOnce(std::process::ChildStdout) -> std::io::Result<T> + Send + 'static,
) -> AppResult<(bool, T, String)> {
    let mut child = command
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(spawn_error)?;

    let stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| AppError::new("Git stdout pipe is unavailable"))?;
    let mut stderr_pipe = child
        .stderr
        .take()
        .ok_or_else(|| AppError::new("Git stderr pipe is unavailable"))?;
    let stdout_reader = std::thread::spawn(move || read(stdout_pipe));
    let stderr_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        (&mut stderr_pipe).take(64 * 1024).read_to_end(&mut bytes)?;
        std::io::copy(&mut stderr_pipe, &mut std::io::sink())?;
        Ok::<_, std::io::Error>(bytes)
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() > deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(AppError::c(timeout_code));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(AppError::from(error));
            }
        }
    };

    let stdout = stdout_reader
        .join()
        .map_err(|_| AppError::new("Git stdout reader failed"))??;
    let stderr = stderr_reader
        .join()
        .map_err(|_| AppError::new("Git stderr reader failed"))??;
    Ok((
        status.success(),
        stdout,
        String::from_utf8_lossy(&stderr).to_string(),
    ))
}

/// Read-only git commands share a short deadline so a stuck repo never pins the UI in loading.
fn run_bytes_with_timeout(root: &str, args: &[&str]) -> AppResult<(bool, Vec<u8>, String)> {
    run_bytes_with_deadline(root, args, READ_TIMEOUT, "git.readTimeout", None)
}

pub(super) fn run_text_limited(
    root: &str,
    args: &[&str],
    limit: usize,
) -> AppResult<(bool, String)> {
    let (ok, stdout, error) =
        run_bytes_with_deadline(root, args, READ_TIMEOUT, "git.readTimeout", Some(limit))?;
    Ok((
        ok,
        if ok {
            String::from_utf8_lossy(&stdout).into_owned()
        } else {
            error
        },
    ))
}

pub(super) fn run_text_with_timeout(root: &str, args: &[&str]) -> AppResult<(bool, String)> {
    let (ok, stdout, stderr) = run_bytes_with_timeout(root, args)?;
    let mut text = String::from_utf8_lossy(&stdout).to_string();
    if !ok {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&stderr);
    }
    Ok((ok, text))
}

/// Variant with a timeout, for pull / push which may block on the network
pub(super) fn run_with_timeout(
    root: &str,
    args: &[&str],
    timeout: Duration,
) -> AppResult<(bool, String)> {
    let (ok, stdout, stderr) = run_bytes_with_deadline(root, args, timeout, "git.timeout", None)?;
    let mut text = String::from_utf8_lossy(&stdout).to_string();
    if !ok && !stderr.is_empty() {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&stderr);
    }
    Ok((ok, text))
}

pub(super) fn run_with_timeout_and_hooks_disabled(
    root: &str,
    args: &[&str],
    timeout: Duration,
) -> AppResult<(bool, String)> {
    let hooks = GitHooksDisabled::new()?;
    let mut command = git_cmd(root);
    hooks.configure(&mut command);
    let (ok, stdout, stderr) = run_command_with_deadline(
        &mut command,
        args,
        timeout,
        "git.timeout",
        None,
    )?;
    let mut text = String::from_utf8_lossy(&stdout).to_string();
    if !ok && !stderr.is_empty() {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&stderr);
    }
    Ok((ok, text))
}

/// Repo top-level directory + the real git dir: for worktree / submodule the gitdir is not under
/// `<top>/.git`, and state files like MERGE_MSG / CHERRY_PICK_HEAD live in the gitdir.
struct RepoPaths {
    toplevel: String,
    gitdir: std::path::PathBuf,
}

/// Resolve the overwhelmingly common case without spawning `git rev-parse`: the workspace root is the repo
/// top level (a real .git directory, or a worktree/submodule .git file). Anything else falls back to git.
fn local_repo_paths(root: &str) -> Option<RepoPaths> {
    let root_path = Path::new(root);
    let dot_git = root_path.join(".git");
    let meta = std::fs::metadata(&dot_git).ok()?;
    if meta.is_dir() {
        return Some(RepoPaths {
            toplevel: root.to_string(),
            gitdir: dot_git,
        });
    }
    if !meta.is_file() {
        return None;
    }
    let text = std::fs::read_to_string(&dot_git).ok()?;
    let target = text.lines().next()?.strip_prefix("gitdir:")?.trim();
    if target.is_empty() {
        return None;
    }
    let mut gitdir = std::path::PathBuf::from(target);
    if gitdir.is_relative() {
        gitdir = root_path.join(gitdir);
    }
    if !gitdir.is_dir() {
        return None;
    }
    Some(RepoPaths {
        toplevel: root.to_string(),
        gitdir,
    })
}

fn repo_paths(root: &str) -> AppResult<Option<RepoPaths>> {
    if let Some(paths) = local_repo_paths(root) {
        return Ok(Some(paths));
    }
    let (ok, stdout, _) = run_bytes_with_timeout(
        root,
        &["rev-parse", "--show-toplevel", "--absolute-git-dir"],
    )?;
    if !ok {
        return Ok(None);
    }
    let text = String::from_utf8_lossy(&stdout);
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let Some(toplevel) = lines.next().map(str::to_string) else {
        return Ok(None);
    };
    let gitdir = lines
        .next()
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| Path::new(&toplevel).join(".git"));
    Ok(Some(RepoPaths { toplevel, gitdir }))
}

/// Operation in progress. rebase first: its intermediate state can also leave CHERRY_PICK_HEAD.
fn detect_operation(gitdir: &Path) -> Option<GitOperation> {
    let op = |kind: &str, can_skip: bool| {
        Some(GitOperation {
            kind: kind.to_string(),
            can_skip,
        })
    };
    if gitdir.join("rebase-merge").is_dir() {
        return op("rebase", true);
    }
    if gitdir.join("rebase-apply").is_dir() {
        // git am and rebase share one state directory; the applying marker tells them apart
        return if gitdir.join("rebase-apply/applying").is_file() {
            op("am", true)
        } else {
            op("rebase", true)
        };
    }
    if gitdir.join("CHERRY_PICK_HEAD").is_file() {
        return op("cherry-pick", true);
    }
    if gitdir.join("REVERT_HEAD").is_file() {
        return op("revert", true);
    }
    if gitdir.join("MERGE_HEAD").is_file() {
        return op("merge", false);
    }
    None
}

/// Read the operation's own commit message and drop the `# Conflicts:` comment lines git adds
fn read_pending_message(gitdir: &Path, kind: &str) -> String {
    let candidates: Vec<std::path::PathBuf> = match kind {
        "rebase" => vec![
            gitdir.join("rebase-merge/message"),
            gitdir.join("MERGE_MSG"),
            gitdir.join("rebase-apply/msg"),
            gitdir.join("rebase-apply/final-commit"),
        ],
        // In sequencer mode (cherry-pick / revert queue) the message may land here too
        _ => vec![
            gitdir.join("MERGE_MSG"),
            gitdir.join("sequencer/MERGE_MSG"),
            gitdir.join("SQUASH_MSG"),
        ],
    };
    for path in candidates {
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        if bytes.is_empty() {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        let cleaned = text
            .lines()
            .filter(|line| !line.starts_with('#'))
            .collect::<Vec<_>>()
            .join("\n");
        let trimmed = cleaned.trim_end().to_string();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    String::new()
}

/// Before `--continue`, write the message the user edited back into git's own message file.
/// A failure here does not affect the operation (git still continues with the original message).
fn write_pending_message(gitdir: &Path, kind: &str, message: &str) {
    let path = if kind == "rebase" && gitdir.join("rebase-merge").is_dir() {
        gitdir.join("rebase-merge/message")
    } else if kind == "rebase" && gitdir.join("rebase-apply").is_dir() {
        gitdir.join("rebase-apply/msg")
    } else {
        gitdir.join("MERGE_MSG")
    };
    let mut text = message.trim_end().to_string();
    if !text.ends_with('\n') {
        text.push('\n');
    }
    let _ = std::fs::write(path, text);
}

/// Convert a repo-relative path to a workspace-relative one; when the workspace is only a
/// subdirectory of the repo, only files inside it are shown. git always emits `/`, so on Windows
/// only the case may differ from the prefix; compare case-insensitively.
fn to_workspace_rel(path: &str, prefix: &str) -> Option<String> {
    if prefix.is_empty() {
        return Some(path.to_string());
    }
    let head = path.get(..prefix.len())?;
    let rest = &path[prefix.len()..];
    let same = if cfg!(windows) {
        head.eq_ignore_ascii_case(prefix)
    } else {
        head == prefix
    };
    same.then(|| rest.to_string())
}

fn push_pair(
    status: &mut GitStatus,
    xy: &str,
    path: &str,
    original: Option<&[u8]>,
    prefix: &str,
) {
    let mut chars = xy.chars();
    let x = chars.next().unwrap_or('.');
    let y = chars.next().unwrap_or('.');
    let staged = x != '.' && x != ' ';
    let Some(rel) = to_workspace_rel(path, prefix) else {
        if staged {
            status.staged_outside_root += 1;
        }
        return;
    };
    if staged {
        let old_path = original
            .filter(|_| x == 'R')
            .and_then(|bytes| to_workspace_rel(&String::from_utf8_lossy(bytes), prefix));
        // Moving into the workspace also stages a deletion outside it. Count that side
        // without exposing an out-of-scope path to file actions. Copies leave the source intact.
        if x == 'R' && original.is_some() && old_path.is_none() {
            status.staged_outside_root += 1;
        }
        status.staged.push(GitFile {
            path: rel.clone(),
            old_path,
            status: x.to_string(),
        });
    }
    if y != '.' && y != ' ' {
        status.changes.push(GitFile {
            path: rel,
            old_path: None,
            status: y.to_string(),
        });
    }
}

#[tauri::command(async)]
pub fn git_status(state: State<'_, AppState>, root: String) -> AppResult<GitStatus> {
    let root_path = state.authorize(&root)?;
    read_status(&root_path)
}

pub(super) fn read_status(root_path: &Path) -> AppResult<GitStatus> {
    let root_str = root_path.to_string_lossy().to_string();

    let Some(paths) = repo_paths(&root_str)? else {
        return Ok(GitStatus::empty(false, None));
    };
    let prefix = workspace_prefix(&paths, root_path);

    let (ok, stdout, stderr) = run_bytes_with_timeout(
        &root_str,
        &[
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            // -uall: list untracked directories file by file. The default normal collapses a whole
            // new directory into `? src/new/`, which looks like tracking a folder and opens no diff
            // (same as VSCode).
            "--untracked-files=all",
            "--ignore-submodules=none",
        ],
    )?;

    if !ok {
        let is_repo = run_text_with_timeout(&root_str, &["rev-parse", "--is-inside-work-tree"])
            .is_ok_and(|(ok, value)| ok && value.trim() == "true");
        return Ok(GitStatus::empty(
            is_repo,
            if stderr.trim().is_empty() {
                None
            } else {
                Some(stderr.trim().to_string())
            },
        ));
    }

    // Operation state needs only a few tiny files; not worth another git process
    let operation = detect_operation(&paths.gitdir);
    let pending_message = operation
        .as_ref()
        .map(|op| read_pending_message(&paths.gitdir, &op.kind))
        .unwrap_or_default();

    let mut status = GitStatus {
        is_repo: true,
        branch: String::new(),
        head: String::new(),
        ahead: 0,
        behind: 0,
        staged: Vec::new(),
        staged_outside_root: 0,
        staged_fingerprint: String::new(),
        changes: Vec::new(),
        untracked: Vec::new(),
        conflicts: Vec::new(),
        operation,
        pending_message,
        error: None,
    };

    let records: Vec<&[u8]> = stdout.split(|b| *b == 0).collect();
    let mut staged = Sha256::new();
    let mut i = 0usize;
    while i < records.len() {
        let raw = records[i];
        i += 1;
        if raw.is_empty() {
            continue;
        }
        let line = String::from_utf8_lossy(raw);

        if let Some(rest) = line.strip_prefix("# branch.head ") {
            status.branch = rest.to_string();
            continue;
        }
        if let Some(rest) = line.strip_prefix("# branch.oid ") {
            status.head = if rest == "(initial)" {
                String::new()
            } else {
                rest.to_string()
            };
            continue;
        }
        if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for part in rest.split_whitespace() {
                if let Some(v) = part.strip_prefix('+') {
                    status.ahead = v.parse().unwrap_or(0);
                } else if let Some(v) = part.strip_prefix('-') {
                    status.behind = v.parse().unwrap_or(0);
                }
            }
            continue;
        }
        if line.starts_with("# ") {
            continue;
        }

        let pair = line.starts_with("2 ");
        if pair || line.starts_with("1 ") {
            let original = if pair {
                i += 1;
                records.get(i - 1).copied()
            } else {
                None
            };
            // 1/2 XY sub mH mI mW hH hI [score] path. Hash only the index side,
            // including raw filenames outside the workspace. An unstaged edit can change Y and mW.
            let mut fields = raw.splitn(if pair { 10 } else { 9 }, |byte| *byte == b' ');
            let Some(xy) = fields.nth(1).filter(|xy| xy.len() == 2) else { continue };
            let Some(index_mode) = fields.nth(2) else { continue };
            let Some(index_oid) = fields.nth(2) else { continue };
            let Some(path) = fields.nth(usize::from(pair)) else { continue };
            if xy[0] != b'.' {
                staged.update([xy[0]]);
                staged.update(index_mode);
                staged.update(index_oid);
                staged.update(path);
                staged.update([0]);
                if let Some(source) = original {
                    staged.update(source);
                    staged.update([0]);
                }
            }
            push_pair(&mut status, &String::from_utf8_lossy(xy), &String::from_utf8_lossy(path), original, &prefix);
            continue;
        }

        if line.starts_with("u ") {
            let mut it = line.splitn(11, ' ');
            it.next();
            // Keep both XY letters (UU / AA / DU / ...) so the UI can tell conflict types apart
            let xy = it.next().unwrap_or("UU").to_string();
            for _ in 0..8 {
                it.next();
            }
            if let Some(path) = it.next() {
                if let Some(rel) = to_workspace_rel(path, &prefix) {
                    // Conflicted files get their own group: mixing them into changes would let
                    // "stage all" mark a file still holding <<<<<<< as resolved
                    status.conflicts.push(GitFile {
                        path: rel,
                        old_path: None,
                        status: xy,
                    });
                }
            }
            continue;
        }

        if let Some(path) = line.strip_prefix("? ") {
            // Untracked nested repos are still reported as directories (trailing slash); strip it
            if let Some(rel) = to_workspace_rel(path.trim_end_matches('/'), &prefix) {
                status.untracked.push(GitFile {
                    path: rel,
                    old_path: None,
                    status: "?".to_string(),
                });
            }
            continue;
        }
    }

    if status.branch.is_empty() {
        status.branch = "(detached)".to_string();
    }
    staged.update(status.head.as_bytes());
    staged.update([0]);
    staged.update(status.branch.as_bytes());
    if let Some(op) = &status.operation {
        staged.update([0]);
        staged.update(op.kind.as_bytes());
        staged.update([0]);
        staged.update(status.pending_message.as_bytes());
    }
    status.staged_fingerprint = format!("{:x}", staged.finalize());
    status.staged.sort_by(|a, b| a.path.cmp(&b.path));
    status.changes.sort_by(|a, b| a.path.cmp(&b.path));
    status.untracked.sort_by(|a, b| a.path.cmp(&b.path));
    status.conflicts.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(status)
}

#[tauri::command(async)]
pub fn git_diff(
    state: State<'_, AppState>,
    root: String,
    rel: String,
    staged: bool,
) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let rel_owned = rel.clone();

    let mut args: Vec<&str> = vec![
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "-U3",
    ];
    if staged {
        args.push("--cached");
    }
    args.push("--");
    args.push(&rel_owned);

    let (_, stdout, stderr) = run_bytes(&root_str, &args)?;
    let text = String::from_utf8_lossy(&stdout).to_string();
    if !text.trim().is_empty() {
        return Ok(text);
    }

    if staged || !is_untracked_addition(&root_str, &rel_owned)? {
        if !stderr.trim().is_empty() {
            return Err(AppError::new(stderr.trim().to_string()));
        }
        // Empty patch: the diff view renders its own localized "no changes" state
        return Ok(String::new());
    }

    // Untracked file: diff against /dev/null, which equals "whole file added"
    let (_, raw, _) = run_bytes(
        &root_str,
        &[
            "diff",
            "--no-color",
            "--no-index",
            "--",
            "/dev/null",
            &rel_owned,
        ],
    )?;
    let fallback = String::from_utf8_lossy(&raw).to_string();
    if fallback.trim().is_empty() {
        if !stderr.trim().is_empty() {
            return Err(AppError::new(stderr.trim().to_string()));
        }
        return Ok(String::new());
    }
    Ok(fallback)
}

/// Full patch for the side-by-side view: context large enough to equal the whole file.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffFull {
    pub patch: String,
    pub binary: bool,
    /// The patch was limited (large file / byte cap): the frontend only has part of the content
    pub truncated: bool,
}

#[derive(serde::Deserialize)]
pub(super) struct PreviewValues {
    pub bytes: usize,
    pub lines: usize,
}
#[derive(serde::Deserialize)]
pub(super) struct PreviewRange {
    pub min: usize,
    pub max: usize,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PreviewDefaults {
    pub defaults: PreviewValues,
    pub expanded: PreviewValues,
    pub expanded_blob_multiplier: usize,
    pub bytes: PreviewRange,
    pub lines: PreviewRange,
    light_divisor: usize,
}
pub(super) fn preview_defaults() -> &'static PreviewDefaults {
    static DATA: std::sync::OnceLock<PreviewDefaults> = std::sync::OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/lib/gitPreviewLimits.json"))
            .expect("bundled Git preview limits")
    })
}
pub(super) fn preview_limits(app: &AppHandle) -> PreviewValues {
    diff_preview_limits(app, false)
}

pub(super) fn diff_preview_limits(app: &AppHandle, expanded: bool) -> PreviewValues {
    let settings = super::theme::read_settings(app);
    let defaults = preview_defaults();
    let divisor = if settings.lightweight_mode {
        defaults.light_divisor
    } else {
        1
    };
    if expanded {
        return PreviewValues {
            bytes: defaults.expanded.bytes / divisor,
            lines: defaults.expanded.lines / divisor,
        };
    }
    PreviewValues {
        bytes: (settings.git_diff_preview_bytes as usize)
            .clamp(defaults.bytes.min, defaults.bytes.max)
            / divisor,
        lines: (settings.git_diff_preview_lines as usize)
            .clamp(defaults.lines.min, defaults.lines.max)
            / divisor,
    }
}
pub(super) fn preview_too_large(patch: &str, limits: &PreviewValues) -> bool {
    patch.len() > limits.bytes || patch.lines().take(limits.lines + 1).count() > limits.lines
}
#[cfg(test)]
mod preview_memory_tests {
    use super::*;
    #[test]
    fn oversized_previews_are_empty_before_hunk_parsing() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base\n");
        repo.commit("base");
        repo.write("a", &"line\n".repeat(2001));
        let diff = read_diff_full_with_mode(
            &repo.root,
            "a",
            false,
            false,
            Some(PreviewValues {
                bytes: 204800,
                lines: 2000,
            }),
        )
        .unwrap();
        assert!(diff.truncated);
        assert!(diff.patch.is_empty());
        let expanded = &preview_defaults().expanded;
        let larger = read_diff_full_with_mode(
            &repo.root, "a", false, false,
            Some(PreviewValues { bytes: expanded.bytes, lines: expanded.lines }),
        ).unwrap();
        assert!(!larger.truncated);
        assert_eq!(larger.patch.matches("+line\n").count(), 2001);
        repo.write("a", &"x".repeat(204801));
        let diff = read_diff_full_with_mode(
            &repo.root,
            "a",
            false,
            false,
            Some(PreviewValues {
                bytes: 204800,
                lines: 2000,
            }),
        )
        .unwrap();
        assert!(diff.truncated);
        assert!(diff.patch.is_empty());
        let parsed = parse_file_diff_with_limits(
            &"x".repeat(204801),
            "a",
            None,
            &preview_defaults().defaults,
        );
        assert!(parsed.truncated);
        assert!(parsed.hunks.is_empty());
    }
    #[test]
    fn working_repository_boundary_accepts_unborn_and_linked_worktrees() {
        let repo = super::super::git_test_repo::TestRepo::new();
        assert!(require_work_repo(repo.path()).is_ok());
        repo.write("a", "base");
        repo.commit("base");
        let linked = repo.root.join("linked");
        repo.git(&["worktree", "add", "-b", "review", linked.to_str().unwrap()]);
        assert!(require_work_repo(linked.to_str().unwrap()).is_ok());
        let bare = repo.root.join("bare");
        repo.git(&["init", "--bare", bare.to_str().unwrap()]);
        assert!(require_work_repo(bare.to_str().unwrap()).is_err());
        std::fs::remove_dir_all(repo.root.join(".git")).unwrap();
        std::fs::create_dir(repo.root.join(".git")).unwrap();
        assert!(!read_status(&repo.root).unwrap().is_repo);
        assert!(require_work_repo(repo.path()).is_err());
    }
    #[test]
    fn stash_actions_find_the_selected_sha_after_list_changes() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        repo.commit("base");
        repo.write("a", "older");
        repo.git(&["stash", "push", "-m", "older"]);
        let older = repo.git(&["rev-parse", "refs/stash"]).trim().to_owned();
        repo.write("a", "newer");
        repo.git(&["stash", "push", "-m", "newer"]);
        stash_action(repo.path(), &older, "apply").unwrap();
        assert_eq!(
            std::fs::read_to_string(repo.root.join("a")).unwrap(),
            "older"
        );
        assert_eq!(repo.git(&["stash", "list"]).lines().count(), 2);
        repo.git(&["reset", "--hard", "HEAD"]);
        stash_action(repo.path(), &older, "delete").unwrap();
        assert_eq!(repo.git(&["stash", "list"]).lines().count(), 1);
        assert!(stash_action(repo.path(), &older, "delete").is_err());
    }
}

/// Above this byte count, stop rendering the whole file and fall back to a 3-line-context patch
const MAX_FULL_DIFF_BYTES: usize = 1024 * 1024;
/// Never ship a larger patch to the webview: a giant string crosses IPC and blocks the UI thread
const MAX_PATCH_BYTES: usize = 512 * 1024;
/// Probe both sides before asking git for a whole-file patch; a big file only needs nearby context
const MAX_FULL_CONTEXT_FILE_BYTES: u64 = 1024 * 1024;

/// An empty diff can also mean a clean tracked file or an ignored file.
fn is_untracked_addition(root: &str, rel: &str) -> AppResult<bool> {
    let (ok, paths, _) = run_bytes_with_timeout(
        root,
        &[
            "--literal-pathspecs",
            "ls-files",
            "--others",
            "--exclude-standard",
            "-z",
            "--",
            rel,
        ],
    )?;
    Ok(ok && !paths.is_empty())
}

fn is_tracked(root: &str, rel: &str) -> AppResult<bool> {
    let (ok, _, _) = run_bytes(
        root,
        &[
            "--literal-pathspecs",
            "ls-files",
            "--error-unmatch",
            "--",
            rel,
        ],
    )?;
    Ok(ok)
}

fn diff_args<'a>(context: &'a str, staged: bool) -> Vec<&'a str> {
    let mut args: Vec<&str> = vec![
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        context,
    ];
    if staged {
        args.push("--cached");
    }
    args
}

/// Size of one blob in the index (`:path`) or a revision (`HEAD:path`). Missing / invalid specs are
/// normal (new / deleted / untracked files) and only mean "unknown side".
fn blob_size(root: &str, spec: &str) -> Option<u64> {
    let (ok, stdout, _) = run_bytes(root, &["cat-file", "-s", spec]).ok()?;
    if !ok {
        return None;
    }
    String::from_utf8_lossy(&stdout).trim().parse().ok()
}

/// A whole-file patch is useful only while both sides are small. For a large file the 3-line-context
/// patch keeps the subprocess output, IPC payload and side-by-side row count bounded.
fn needs_context_fallback(root: &str, root_path: &Path, rel: &str, staged: bool) -> bool {
    let worktree = std::fs::metadata(root_path.join(rel)).ok().map(|m| m.len());
    // Unstaged diffs are by far the common path (the change-overview bar asks for one after every save):
    // a stat is enough to catch a large worktree file without adding git subprocesses. A large file being
    // deleted on the index side is rare and still caught by the patch-size check after collection.
    if !staged {
        return worktree.map_or(false, |size| size > MAX_FULL_CONTEXT_FILE_BYTES);
    }
    let largest = blob_size(root, &format!(":{rel}"))
        .into_iter()
        .chain(blob_size(root, &format!("HEAD:{rel}")))
        .max();
    largest.map_or(false, |size| size > MAX_FULL_CONTEXT_FILE_BYTES)
}

/// Cut a patch at the last complete line before `max_bytes`, never splitting a UTF-8 code point.
/// A cut hunk is still readable by the frontend; the warning explains that content was omitted.
fn truncate_patch(patch: &str, max_bytes: usize) -> String {
    if patch.len() <= max_bytes {
        return patch.to_string();
    }
    let mut end = 0;
    for (index, _) in patch.char_indices() {
        if index > max_bytes {
            break;
        }
        end = index;
    }
    let prefix = &patch[..end];
    let cut = prefix.rfind('\n').map_or(end, |line| line + 1);
    patch[..cut].to_string()
}

#[tauri::command(async)]
pub fn git_diff_full(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    rel: String,
    staged: bool,
    against_head: Option<bool>,
    preview: Option<bool>,
    expanded: Option<bool>,
) -> AppResult<GitDiffFull> {
    let root_path = state.authorize(&root)?;
    read_diff_full_with_mode(
        &root_path,
        &rel,
        staged,
        against_head.unwrap_or(false) && !staged,
        preview.unwrap_or(false).then(|| diff_preview_limits(&app, expanded.unwrap_or(false))),
    )
}

pub(super) fn read_diff_full(root_path: &Path, rel: &str, staged: bool) -> AppResult<GitDiffFull> {
    read_diff_full_with_base(root_path, rel, staged, false)
}
fn read_diff_full_with_base(
    root_path: &Path,
    rel: &str,
    staged: bool,
    against_head: bool,
) -> AppResult<GitDiffFull> {
    read_diff_full_with_mode(root_path, rel, staged, against_head, None)
}
fn read_diff_full_with_mode(
    root_path: &Path,
    rel: &str,
    staged: bool,
    against_head: bool,
    preview: Option<PreviewValues>,
) -> AppResult<GitDiffFull> {
    let abs = crate::state::resolve_in_root(root_path, rel)?;
    crate::state::assert_inside(root_path, &abs)?;
    let root_str = root_path.to_string_lossy().to_string();
    let rel_owned = rel.to_owned();
    let has_head =
        !against_head || run_text_with_timeout(&root_str, &["rev-parse", "--verify", "HEAD"])?.0;

    let collect = |context: &str| -> AppResult<String> {
        let mut args = diff_args(context, staged);
        args.insert(0, "--literal-pathspecs");
        if against_head && has_head {
            args.push("HEAD");
        }
        if against_head && !has_head {
            if !is_tracked(&root_str, &rel_owned)? && !is_untracked_addition(&root_str, &rel_owned)? {
                return Ok(String::new());
            }
            args.push("--no-index");
        }
        args.push("--");
        if against_head && !has_head {
            args.push("/dev/null");
        }
        args.push(&rel_owned);
        let (_, stdout, stderr) = run_bytes_with_deadline(
            &root_str,
            &args,
            READ_TIMEOUT,
            "git.readTimeout",
            Some(
                preview
                    .as_ref()
                    .map_or(MAX_FULL_DIFF_BYTES, |limits| limits.bytes)
                    + 1,
            ),
        )?;
        let text = String::from_utf8_lossy(&stdout).to_string();
        if !text.trim().is_empty() {
            return Ok(text);
        }

        if staged || !has_head || !is_untracked_addition(&root_str, &rel_owned)? {
            if !stderr.trim().is_empty() {
                return Err(AppError::new(stderr.trim().to_string()));
            }
            return Ok(String::new());
        }

        // Untracked file: diff against /dev/null, which equals "whole file added"
        let args = [
            "--literal-pathspecs",
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-index",
            context,
            "--",
            "/dev/null",
            &rel_owned,
        ];
        let (_, raw, _) = run_bytes_with_deadline(
            &root_str,
            &args,
            READ_TIMEOUT,
            "git.readTimeout",
            Some(
                preview
                    .as_ref()
                    .map_or(MAX_FULL_DIFF_BYTES, |limits| limits.bytes)
                    + 1,
            ),
        )?;
        let fallback = String::from_utf8_lossy(&raw).to_string();
        if fallback.trim().is_empty() {
            if !stderr.trim().is_empty() {
                return Err(AppError::new(stderr.trim().to_string()));
            }
            return Ok(String::new());
        }
        Ok(fallback)
    };

    let full_context =
        preview.is_none() && !needs_context_fallback(&root_str, &root_path, &rel_owned, staged);
    let mut patch = collect(if full_context { "-U100000" } else { "-U3" })?;
    if preview
        .as_ref()
        .is_some_and(|limits| preview_too_large(&patch, limits))
    {
        return Ok(GitDiffFull {
            patch: String::new(),
            binary: false,
            truncated: true,
        });
    }
    let mut truncated = preview.is_none() && !full_context;
    if full_context && patch.len() > MAX_FULL_DIFF_BYTES {
        patch = collect("-U3")?;
        truncated = true;
    }
    if preview.is_none() && patch.len() > MAX_PATCH_BYTES {
        patch = truncate_patch(&patch, MAX_PATCH_BYTES);
        truncated = true;
    }
    let binary = patch.as_bytes().iter().take(8192).any(|b| *b == 0)
        || patch.lines().any(|line| line.starts_with("Binary files"));
    Ok(GitDiffFull {
        patch,
        binary,
        truncated,
    })
}

// ---- Agent turn snapshots ----

/// A turn card lists at most this many files; the totals still count every changed file.
const MAX_TURN_FILES: usize = 200;

static TURN_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Temp directory the snapshot owns; removed on drop even when Git fails halfway.
struct TempTurnDir(std::path::PathBuf);

impl Drop for TempTurnDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn temp_turn_dir() -> Option<TempTurnDir> {
    let sequence = TURN_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "tide-turn-{}-{sequence}-{stamp}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).ok()?;
    Some(TempTurnDir(dir))
}

/// One turn's baseline: the worktree tree (content of every non-ignored file, tracked or not), the
/// index tree and HEAD. Both trees are unreferenced Git objects, so undo stays available until
/// `git gc` prunes them; that is reported, never guessed at.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TurnSnapshot {
    /// Tree holding the worktree content at the start of the turn
    pub worktree: String,
    /// Tree holding the index content at the start of the turn; absent for a conflicted index
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index: Option<String>,
    /// Older transcripts have no end trees. Never substitute the current worktree for them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after_worktree: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after_index: Option<String>,
}

impl TurnSnapshot {
    fn through(&self, end: &Self) -> Self {
        Self {
            after_worktree: Some(end.worktree.clone()),
            after_index: end.index.clone(),
            ..self.clone()
        }
    }
}

/// Git trees plus the HEAD used for the commit warning.
#[derive(Clone, Serialize, Deserialize)]
pub struct TurnBaseline {
    pub snapshot: TurnSnapshot,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
}

/// One changed file of a finished turn.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnChangeFile {
    /// Workspace-relative path on the new side (what the diff view opens)
    pub path: String,
    /// Rename source, workspace-relative; absent for adds, edits, deletes and copies
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    /// A M D R T; a copy is reported as an add because its source stays in place
    pub status: String,
    pub additions: i64,
    pub deletions: i64,
    pub binary: bool,
}

/// Net change of one agent turn, derived from two baselines (never from HEAD or the index, so work
/// the agent committed still shows up).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnChanges {
    /// Baseline the undo restores; the frontend persists it with the message
    pub snapshot: TurnSnapshot,
    /// HEAD before the turn; `head_changed` warns that undo leaves the commit in place
    #[serde(skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
    pub head_changed: bool,
    pub files: Vec<TurnChangeFile>,
    pub additions: i64,
    pub deletions: i64,
    /// More files changed than the card lists
    pub truncated: bool,
}

/// One file the undo must put back; the frontend forwards the card's own rows.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnRevertTarget {
    pub path: String,
    #[serde(default)]
    pub old_path: Option<String>,
    #[serde(default)]
    pub status: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GitTurnRevertResult {
    pub restored: Vec<String>,
    pub deleted: Vec<String>,
    /// Baseline symlinks / submodules that were left alone
    pub skipped: Vec<String>,
    pub error: Option<AppError>,
}

/// Run Git against a disposable index file, leaving the real index and the worktree untouched.
fn run_with_index(root: &str, index: &Path, args: &[&str]) -> AppResult<(bool, Vec<u8>, String)> {
    let out = git_cmd(root)
        .env("GIT_INDEX_FILE", index)
        .args(args)
        .output()
        .map_err(spawn_error)?;
    Ok((
        out.status.success(),
        out.stdout,
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

/// Repo-relative prefix (`src/`) for a workspace that is a subdirectory; empty at the top level.
fn workspace_prefix(paths: &RepoPaths, root: &Path) -> String {
    match paths::canon(Path::new(&paths.toplevel)) {
        Ok(repo_canon) if repo_canon != root => paths::rel_in(&repo_canon, root)
            .map(|value| {
                if value.is_empty() {
                    String::new()
                } else {
                    format!("{value}/")
                }
            })
            .unwrap_or_default(),
        _ => String::new(),
    }
}

/// Snapshot the worktree into a tree object. Never fails the turn: any problem only means the
/// frontend shows no changes card.
pub(crate) fn turn_snapshot(root: &Path) -> Option<TurnBaseline> {
    let root_str = root.to_string_lossy().to_string();
    let paths = repo_paths(&root_str).ok()??;
    let dir = temp_turn_dir()?;
    let index = dir.0.join("index");
    // A repository without an index yet behaves the same with an empty temp index
    let real_index = paths.gitdir.join("index");
    if real_index.is_file() {
        std::fs::copy(&real_index, &index).ok()?;
    }
    // A conflicted index has no tree. Keep the diff but disable undo for this turn.
    let index_tree = run_with_index(&root_str, &index, &["write-tree"])
        .ok()
        .and_then(|(ok, out, _)| ok.then(|| String::from_utf8_lossy(&out).trim().to_string()))
        .filter(|tree| !tree.is_empty());
    // Stage the workspace subtree into the disposable index: the resulting tree is the turn's
    // baseline content, including files Git does not track yet.
    let staged = run_with_index(&root_str, &index, &["add", "-A", "--", "."])
        .ok()
        .is_some_and(|(ok, _, _)| ok);
    if !staged {
        return None;
    }
    // The worktree tree is read from the staging result, so never from the real index
    let (tree_ok, tree_out, _) = run_with_index(&root_str, &index, &["write-tree"]).ok()?;
    if !tree_ok {
        return None;
    }
    let worktree = String::from_utf8_lossy(&tree_out).trim().to_string();
    if worktree.is_empty() {
        return None;
    }
    let head = run_text(&root_str, &["rev-parse", "--verify", "HEAD"])
        .ok()
        .filter(|(ok, _)| *ok)
        .map(|(_, text)| text.trim().to_string())
        .filter(|sha| !sha.is_empty());
    Some(TurnBaseline {
        snapshot: TurnSnapshot {
            worktree,
            index: index_tree,
            ..TurnSnapshot::default()
        },
        head,
    })
}

fn empty_turn_changes(start: &TurnBaseline, end: &TurnBaseline) -> TurnChanges {
    TurnChanges {
        snapshot: start.snapshot.through(&end.snapshot),
        head: start.head.clone(),
        head_changed: start.head != end.head,
        files: Vec::new(),
        additions: 0,
        deletions: 0,
        truncated: false,
    }
}

/// Net change between two turn baselines: tree to tree, so committed work still shows and no Git
/// state (HEAD, index) has to be inspected.
pub(crate) fn turn_changes(
    root: &Path,
    start: &TurnBaseline,
    end: &TurnBaseline,
    owned: Option<&std::collections::HashSet<String>>,
) -> Option<TurnChanges> {
    let root_str = root.to_string_lossy().to_string();
    let from = start.snapshot.worktree.as_str();
    let to = end.snapshot.worktree.as_str();
    if from == to || owned.is_some_and(|paths| paths.is_empty()) {
        return Some(empty_turn_changes(start, end));
    }

    // Status letters plus rename pairs; `-z` keeps paths verbatim and puts the rename source in
    // its own NUL-separated field, so nothing has to be parsed out of `old => new` text.
    let (status_ok, status_out, _) = run_bytes(
        &root_str,
        &[
            "diff",
            "--name-status",
            "-z",
            "-M",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--relative",
            from,
            to,
            "--",
            ".",
        ],
    )
    .ok()?;
    if !status_ok {
        return None;
    }
    let status_text = String::from_utf8_lossy(&status_out).to_string();
    let mut order: Vec<(String, Option<String>, &'static str)> = Vec::new();
    {
        let mut fields = status_text.split('\0');
        while let Some(meta) = fields.next() {
            if meta.is_empty() {
                continue;
            }
            let Some(letter) = meta.chars().next() else {
                continue;
            };
            let first = fields.next()?;
            if letter == 'R' {
                order.push((fields.next()?.to_string(), Some(first.to_string()), "R"));
            } else {
                let kind = match letter {
                    'A' => "A",
                    'D' => "D",
                    'T' => "T",
                    // A copy leaves its source in place, so only the new file is undone
                    'C' => "A",
                    _ => "M",
                };
                order.push((first.to_string(), None, kind));
            }
        }
    }
    // Filter before counting or truncating. Undoing a rename touches both paths.
    if let Some(paths) = owned {
        order.retain(|(path, old, _)| {
            paths.contains(path) && old.as_ref().is_none_or(|source| paths.contains(source))
        });
    }
    if order.is_empty() {
        return Some(empty_turn_changes(start, end));
    }

    let (num_ok, num_out, _) = run_bytes(
        &root_str,
        &[
            "diff",
            "--numstat",
            "-z",
            "-M",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--relative",
            from,
            to,
            "--",
            ".",
        ],
    )
    .ok()?;
    let mut counts: std::collections::HashMap<String, (i64, i64, bool)> =
        std::collections::HashMap::new();
    if num_ok {
        let text = String::from_utf8_lossy(&num_out).to_string();
        let mut fields = text.split('\0');
        while let Some(record) = fields.next() {
            if record.is_empty() {
                continue;
            }
            let mut parts = record.splitn(3, '\t');
            let add = parts.next().unwrap_or("");
            let del = parts.next().unwrap_or("");
            let path = parts.next().unwrap_or("").to_string();
            // A rename record leaves the path field empty: the next two fields are old and new
            let path = if path.is_empty() {
                let _old = fields.next();
                match fields.next() {
                    Some(new) if !new.is_empty() => new.to_string(),
                    _ => continue,
                }
            } else {
                path
            };
            let binary = add == "-" || del == "-";
            counts.insert(
                path,
                (add.parse().unwrap_or(0), del.parse().unwrap_or(0), binary),
            );
        }
    }

    let mut files = Vec::new();
    let mut additions = 0i64;
    let mut deletions = 0i64;
    let mut changed = 0usize;
    for (rel, old_path, status) in order {
        let (add, del, binary) = counts.get(&rel).copied().unwrap_or((0, 0, false));
        changed += 1;
        additions += add;
        deletions += del;
        if files.len() < MAX_TURN_FILES {
            files.push(TurnChangeFile {
                path: rel,
                old_path,
                status: status.to_string(),
                additions: add,
                deletions: del,
                binary,
            });
        }
    }
    Some(TurnChanges {
        snapshot: start.snapshot.through(&end.snapshot),
        head: start.head.clone(),
        head_changed: start.head != end.head,
        files,
        additions,
        deletions,
        truncated: changed > MAX_TURN_FILES,
    })
}

/// Paths that can never be a workspace-relative file we are willing to touch.
fn invalid_turn_path(rel: &str) -> bool {
    rel.is_empty()
        || rel.contains('\0')
        || rel.contains('\n')
        || rel.contains('\r')
        || Path::new(rel).is_absolute()
        || rel
            .split(|c| c == '/' || c == '\\')
            .any(|segment| segment.is_empty() || matches!(segment, "." | "..") || segment.eq_ignore_ascii_case(".git"))
}

/// Delete files the turn created, then drop the directories it left empty (never above the root).
fn prune_turn_dirs(root: &Path, file: &Path) {
    let mut current = file.parent();
    while let Some(dir) = current {
        if dir == root || !dir.starts_with(root) {
            break;
        }
        if std::fs::remove_dir(dir).is_err() {
            break;
        }
        current = dir.parent();
    }
}

/// Read one object per request so a full stdout pipe never stalls a long list of requests.
/// Resolve all content before touching the worktree, including the source side of renames.
fn read_blobs(root: &str, shas: &[&str]) -> AppResult<Vec<Vec<u8>>> {
    use std::io::{BufRead, BufReader};

    if shas.is_empty() {
        return Ok(Vec::new());
    }
    let mut child = git_cmd(root)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(spawn_error)?;
    let missing = || AppError::c("git.turnSnapshotMissing");
    let mut read = || -> AppResult<Vec<Vec<u8>>> {
        let mut stdin = child.stdin.take().ok_or_else(missing)?;
        let mut stdout = BufReader::new(child.stdout.take().ok_or_else(missing)?);
        let mut blobs = Vec::with_capacity(shas.len());
        for &sha in shas {
            writeln!(stdin, "{sha}")?;
            let mut header = String::new();
            stdout.read_line(&mut header)?;
            let mut parts = header.split_whitespace();
            if parts.next() != Some(sha) || parts.next() != Some("blob") {
                return Err(missing());
            }
            let size = parts.next().and_then(|s| s.parse::<usize>().ok()).ok_or_else(missing)?;
            let mut content = vec![0; size];
            stdout.read_exact(&mut content)?;
            let mut newline = [0];
            stdout.read_exact(&mut newline)?;
            if newline != [b'\n'] {
                return Err(missing());
            }
            blobs.push(content);
        }
        Ok(blobs)
    };
    let result = read();
    if !child.wait().map_err(spawn_error)?.success() {
        return Err(missing());
    }
    result
}

/// Transcript fields are untrusted. Only full tree object IDs can become revision arguments.
fn turn_tree<'a>(root: &str, oid: Option<&'a str>) -> AppResult<&'a str> {
    let missing = || AppError::c("git.turnSnapshotMissing");
    let oid = oid
        .filter(|v| matches!(v.len(), 40 | 64) && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(missing)?;
    let (ok, kind, _) = run_bytes_with_timeout(root, &["cat-file", "-t", oid])?;
    if !ok || String::from_utf8_lossy(&kind).trim() != "tree" {
        return Err(missing());
    }
    Ok(oid)
}

fn turn_paths<'a>(root: &Path, files: &'a [TurnRevertTarget]) -> AppResult<Vec<&'a str>> {
    if files.is_empty() || files.len() > MAX_TURN_FILES {
        return Err(AppError::c("path.invalidEmpty"));
    }
    let mut result = Vec::new();
    for file in files {
        if (file.status == "R") != file.old_path.is_some() {
            return Err(AppError::p("path.invalid", [("path", file.path.clone())]));
        }
        for rel in file.old_path.iter().chain(std::iter::once(&file.path)) {
            if invalid_turn_path(rel) || (cfg!(windows) && rel.contains('\\')) || result.contains(&rel.as_str()) {
                return Err(AppError::p("path.invalid", [("path", rel.clone())]));
            }
            crate::state::resolve_in_root(root, rel)?;
            result.push(rel.as_str());
        }
    }
    Ok(result)
}

fn turn_diff(
    root: &Path,
    snapshot: &TurnSnapshot,
    files: &[TurnRevertTarget],
    limits: &PreviewValues,
) -> AppResult<GitDiffFull> {
    let paths = turn_paths(root, files)?;
    let cwd = root.to_string_lossy();
    let from = turn_tree(&cwd, Some(&snapshot.worktree))?;
    let to = turn_tree(&cwd, snapshot.after_worktree.as_deref())?;
    let mut args = vec![
        "--literal-pathspecs", "diff", "--relative", "--no-color", "--no-ext-diff",
        "--no-textconv", "-M", from, to, "--",
    ];
    args.extend(paths);
    let (ok, patch) = run_text_limited(&cwd, &args, limits.bytes + 1)?;
    if !ok {
        return Err(AppError::new(patch));
    }
    let truncated = preview_too_large(&patch, limits);
    Ok(GitDiffFull {
        binary: patch.lines().any(|line| line.starts_with("Binary files ")),
        patch: if truncated { String::new() } else { patch },
        truncated,
    })
}

#[tauri::command(async)]
pub fn git_turn_diff(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    snapshot: TurnSnapshot,
    files: Vec<TurnRevertTarget>,
    expanded: Option<bool>,
) -> AppResult<GitDiffFull> {
    let root = state.authorize(&root)?;
    turn_diff(&root, &snapshot, &files, &diff_preview_limits(&app, expanded.unwrap_or(false)))
}

fn turn_conflict(rel: &str) -> AppError {
    AppError::p("git.turnFileChanged", [("path", rel.to_string())])
}

fn turn_output<'a>(
    root: &str,
    mut args: Vec<&'a str>,
    paths: &[&'a str],
) -> AppResult<Vec<u8>> {
    args.push("--");
    args.extend_from_slice(paths);
    // At most one raw record per path, including two full SHA-256 IDs and both modes.
    let limit = paths.iter().map(|path| path.len() + 192).sum::<usize>();
    let (ok, data, error) = run_bytes_with_deadline(
        root, &args, READ_TIMEOUT, "git.readTimeout", Some(limit + 1),
    )?;
    if data.len() > limit {
        return Err(turn_conflict(paths[0]));
    }
    if !ok {
        return Err(AppError::new(error));
    }
    Ok(data)
}

struct TurnEntry {
    before: Option<String>,
    after: Option<String>,
    checked: Option<TurnFileStamp>,
    #[cfg(unix)]
    executable: bool,
    #[cfg(unix)]
    after_executable: bool,
}

/// Reconstruct both sides from Git, never from a status letter in the chat file. With rename
/// detection off the original and new names are independent paths and must both pass preflight.
fn turn_entries(
    root: &str,
    from: &str,
    to: &str,
    paths: &[&str],
) -> AppResult<std::collections::HashMap<String, TurnEntry>> {
    let raw = turn_output(root, vec![
        "--literal-pathspecs", "diff", "--relative", "--raw", "--no-abbrev", "--no-renames",
        "--no-ext-diff", "--no-textconv", "-z", from, to,
    ], paths)?;
    let mut entries = std::collections::HashMap::new();
    let mut fields = raw.split(|byte| *byte == 0);
    while let Some(meta) = fields.next().filter(|s| !s.is_empty()) {
        let invalid = || AppError::c("git.turnSnapshotMissing");
        let rel = std::str::from_utf8(fields.next().ok_or_else(invalid)?).map_err(|_| invalid())?;
        let header = std::str::from_utf8(meta).map_err(|_| invalid())?;
        let values: Vec<_> = header.trim_start_matches(':').split_whitespace().collect();
        let [old_mode, new_mode, old, new, _] = values.as_slice() else {
            return Err(invalid());
        };
        let valid_mode = |mode: &str| matches!(mode, "100644" | "100755" | "000000");
        if !paths.contains(&rel) || !valid_mode(old_mode) || !valid_mode(new_mode) {
            return Err(AppError::p("git.turnRevertBlocked", [("path", rel.to_string())]));
        }
        entries.insert(rel.to_string(), TurnEntry {
            before: (*old_mode != "000000").then(|| old.to_string()),
            after: (*new_mode != "000000").then(|| new.to_string()),
            checked: None,
            #[cfg(unix)]
            executable: *old_mode == "100755",
            #[cfg(unix)]
            after_executable: *new_mode == "100755",
        });
    }
    for path in paths {
        if !entries.contains_key(*path) {
            return Err(turn_conflict(path));
        }
    }
    Ok(entries)
}

/// Detect replacements while Git is hashing other paths or checking the index.
#[derive(PartialEq)]
struct TurnFileStamp {
    len: u64,
    modified: std::time::SystemTime,
    #[cfg(unix)]
    inode: u64,
    #[cfg(unix)]
    mode: u32,
}

fn turn_file_stamp(root: &Path, abs: &Path, rel: &str) -> AppResult<Option<TurnFileStamp>> {
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;

    crate::state::assert_inside(root, abs)?;
    for ancestor in abs.ancestors().skip(1).take_while(|p| *p != root) {
        if ancestor.is_symlink() {
            return Err(turn_conflict(rel));
        }
    }
    match std::fs::symlink_metadata(abs) {
        Ok(meta) if !meta.is_file() => {
            Err(AppError::p("git.turnRevertBlocked", [("path", rel.to_string())]))
        }
        Ok(meta) => Ok(Some(TurnFileStamp {
            len: meta.len(),
            modified: meta.modified().map_err(|e| AppError::io(abs, e))?,
            #[cfg(unix)]
            inode: meta.ino(),
            #[cfg(unix)]
            mode: meta.mode(),
        })),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(AppError::io(abs, error)),
    }
}

/// A case-insensitive volume can still resolve the old spelling. Only accept that alias if the
/// directory contains exactly the new spelling and the selected rename includes both names.
fn turn_rename_alias(abs: &Path, rel: &str, files: &[TurnRevertTarget]) -> AppResult<bool> {
    let Some(file) = files.iter().find(|file| {
        file.old_path.as_deref() == Some(rel) && file.path.eq_ignore_ascii_case(rel)
            && Path::new(&file.path).parent() == Path::new(rel).parent()
    }) else {
        return Ok(false);
    };
    let Some(parent) = abs.parent() else {
        return Ok(false);
    };
    let new_name = Path::new(&file.path).file_name();
    let mut found = false;
    for entry in std::fs::read_dir(parent)? {
        let name = entry?.file_name();
        if Some(name.as_os_str()) == abs.file_name() {
            return Ok(false);
        }
        found |= Some(name.as_os_str()) == new_name;
    }
    Ok(found)
}

fn check_turn_files(
    root: &Path,
    paths: &[&str],
    files: &[TurnRevertTarget],
    entries: &mut std::collections::HashMap<String, TurnEntry>,
    mut changed: impl FnMut(&str) -> AppResult<()>,
) -> AppResult<()> {
    let mut present = Vec::new();
    for &rel in paths {
        let abs = crate::state::resolve_in_root(root, rel)?;
        let entry = entries.get_mut(rel).ok_or_else(|| turn_conflict(rel))?;
        let stamp = turn_file_stamp(root, &abs, rel)?;
        if entry.after.is_none() {
            if stamp.is_some() && !turn_rename_alias(&abs, rel, files)? {
                changed(rel)?;
            }
            continue;
        }
        let Some(stamp) = stamp else {
            changed(rel)?;
            continue;
        };
        #[cfg(unix)]
        if (stamp.mode & 0o100 != 0) != entry.after_executable {
            changed(rel)?;
            continue;
        }
        entry.checked = Some(stamp);
        present.push(rel);
    }
    // Hash the selected files directly. Git status omits untracked additions and may reuse a
    // same-size stat cache entry even though the user has since replaced the content.
    if !present.is_empty() {
        let data = turn_output(&root.to_string_lossy(), vec!["hash-object"], &present)?;
        let hashes = String::from_utf8_lossy(&data);
        let mut lines = hashes.lines();
        for rel in present {
            if lines.next() != entries[rel].after.as_deref() {
                changed(rel)?;
            }
        }
    }
    Ok(())
}

/// A file needs another look if the current Git diff starts before or ends after
/// the captured turn. Compare the actual files, including untracked additions.
fn turn_review_paths(
    root: &Path,
    snapshot: &TurnSnapshot,
    files: &[TurnRevertTarget],
    has_head: bool,
) -> AppResult<Vec<String>> {
    let paths = turn_paths(root, files)?;
    let cwd = root.to_string_lossy();
    let from = turn_tree(&cwd, Some(&snapshot.worktree))?;
    let to = turn_tree(&cwd, snapshot.after_worktree.as_deref())?;
    let mut entries = turn_entries(&cwd, from, to, &paths)?;
    let mut changed = std::collections::HashSet::new();
    if has_head {
        let raw = turn_output(&cwd, vec![
            "--literal-pathspecs", "diff", "--relative", "--name-only", "--no-renames",
            "--no-ext-diff", "--no-textconv", "-z", from, "HEAD",
        ], &paths)?;
        for path in String::from_utf8_lossy(&raw).split_terminator('\0') {
            if !paths.contains(&path) {
                return Err(turn_conflict(path));
            }
            changed.insert(path.to_owned());
        }
    } else {
        // An unborn branch starts from an empty tree.
        changed.extend(entries.iter().filter(|(_, entry)| entry.before.is_some()).map(|(path, _)| path.clone()));
    }
    check_turn_files(root, &paths, files, &mut entries, |rel| {
        changed.insert(rel.to_owned());
        Ok(())
    })?;
    Ok(files.iter().filter(|file| changed.contains(&file.path)
        || file.old_path.as_ref().is_some_and(|old| changed.contains(old)))
        .map(|file| file.path.clone()).collect())
}

#[tauri::command(async)]
pub fn git_turn_review_paths(
    state: State<'_, AppState>,
    root: String,
    snapshot: TurnSnapshot,
    files: Vec<TurnRevertTarget>,
    has_head: bool,
) -> AppResult<Vec<String>> {
    turn_review_paths(&state.authorize(&root)?, &snapshot, &files, has_head)
}

fn revert_turn(
    root: &Path,
    snapshot: &TurnSnapshot,
    files: &[TurnRevertTarget],
) -> AppResult<GitTurnRevertResult> {
    revert_turn_with(root, snapshot, files, |_, _| Ok(()))
}

fn revert_turn_with(
    root: &Path,
    snapshot: &TurnSnapshot,
    files: &[TurnRevertTarget],
    prepare: impl FnOnce(&mut [Vec<u8>], &[&str]) -> AppResult<()>,
) -> AppResult<GitTurnRevertResult> {
    let paths = turn_paths(root, files)?;
    let cwd = root.to_string_lossy();
    let from = turn_tree(&cwd, Some(&snapshot.worktree))?;
    let to = turn_tree(&cwd, snapshot.after_worktree.as_deref())?;
    let before_index = turn_tree(&cwd, snapshot.index.as_deref())?;
    let after_index = turn_tree(&cwd, snapshot.after_index.as_deref())?;
    let mut entries = turn_entries(&cwd, from, to, &paths)?;
    for file in files {
        let entry = &entries[&file.path];
        let matches = match (file.status.as_str(), file.old_path.as_ref()) {
            ("R", Some(old)) => entries[old].after.is_none() && entry.before.is_none(),
            ("A", None) => entry.before.is_none(),
            ("D", None) => entry.after.is_none(),
            ("M", None) => entry.before.is_some() && entry.after.is_some(),
            _ => false,
        };
        if !matches {
            return Err(turn_conflict(&file.path));
        }
    }
    let (restore, shas): (Vec<_>, Vec<_>) = paths
        .iter()
        .filter_map(|&path| entries[path].before.as_deref().map(|sha| (path, sha)))
        .unzip();
    let mut blobs = read_blobs(&cwd, &shas)?;
    let index_diff = |revisions: &[&str]| {
        let mut args = vec![
            "--literal-pathspecs", "diff", "--relative", "--name-only", "--no-renames",
            "--no-ext-diff", "--no-textconv", "-z",
        ];
        args.extend_from_slice(revisions);
        turn_output(&cwd, args, &paths)
    };
    // Only entries actually staged/unstaged by the turn need to be written back. This also
    // avoids sending untracked files absent from both indexes to git restore.
    let index_delta = index_diff(&[before_index, after_index])?;
    let changed = String::from_utf8_lossy(&index_delta);
    let index_paths: Vec<_> = changed.split_terminator('\0').collect();
    if let Some(path) = index_paths.iter().copied().find(|path| !paths.contains(path)) {
        return Err(turn_conflict(path));
    }
    let check_index = || -> AppResult<()> {
        let staged = index_diff(&["--cached", after_index])?;
        if let Some(path) = staged.split(|b| *b == 0).next().filter(|p| !p.is_empty()) {
            return Err(turn_conflict(&String::from_utf8_lossy(path)));
        }
        Ok(())
    };
    check_turn_files(root, &paths, files, &mut entries, |rel| Err(turn_conflict(rel)))?;
    prepare(&mut blobs, &index_paths)?;
    check_index()?;
    let checked_path = |rel: &str| {
        let abs = crate::state::resolve_in_root(root, rel)?;
        if turn_file_stamp(root, &abs, rel)? != entries[rel].checked {
            return Err(turn_conflict(rel));
        }
        Ok(abs)
    };

    let mut result = GitTurnRevertResult {
        restored: Vec::new(),
        deleted: Vec::new(),
        skipped: Vec::new(),
        error: None,
    };
    // Preserve reconciliation details even if the OS fails partway through a write.
    let mut apply = || -> AppResult<()> {
        for &rel in &paths {
            if entries[rel].before.is_some() {
                continue;
            }
            let abs = checked_path(rel)?;
            std::fs::remove_file(&abs).map_err(|e| AppError::io(&abs, e))?;
            prune_turn_dirs(root, &abs);
            result.deleted.push(rel.to_string());
        }
        for (rel, data) in restore.iter().zip(blobs.iter()) {
            let abs = checked_path(rel)?;
            if let Some(parent) = abs.parent() {
                std::fs::create_dir_all(parent).map_err(|e| AppError::io(&abs, e))?;
            }
            paths::write_atomic(&abs, data).map_err(|e| AppError::io(&abs, e))?;
            result.restored.push(rel.to_string());
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut perms = std::fs::metadata(&abs).map_err(|e| AppError::io(&abs, e))?.permissions();
                // Git records only the executable bit. Keep the actual access permissions
                // of an edited file rather than inheriting the replacement temp file's umask.
                let entry = &entries[*rel];
                let existing = entry.checked.as_ref().map_or(perms.mode(), |stamp| stamp.mode) & 0o777;
                let mode = if entry.executable == entry.after_executable && entry.checked.is_some() {
                    existing
                } else if entry.executable {
                    existing | ((existing & 0o444) >> 2) | 0o100
                } else {
                    existing & !0o111
                };
                perms.set_mode(mode);
                std::fs::set_permissions(&abs, perms).map_err(|e| AppError::io(&abs, e))?;
            }
        }
        if !index_paths.is_empty() {
            check_index()?;
            let source = format!("--source={before_index}");
            let mut args = vec!["--literal-pathspecs", "restore", "--staged", &source, "--"];
            args.extend(index_paths.iter().copied());
            let (ok, _, error) = run_bytes(&cwd, &args)?;
            if !ok {
                return Err(AppError::new(error));
            }
        }
        Ok(())
    };
    let error = apply().err();
    result.error = error;
    Ok(result)
}

#[tauri::command(async)]
pub fn git_turn_revert(
    state: State<'_, AppState>,
    root: String,
    snapshot: TurnSnapshot,
    files: Vec<TurnRevertTarget>,
) -> AppResult<GitTurnRevertResult> {
    let root_path = state.authorize(&root)?;
    let _guard = super::agent::exclusive_worktree(&root_path).ok_or_else(|| AppError::c("git.taskBusy"))?;
    revert_turn(&root_path, &snapshot, &files)
}

#[tauri::command(async)]
pub fn git_stage(state: State<'_, AppState>, root: String, paths: Vec<String>) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    stage_paths(&root_path, &paths)
}

fn stage_paths(root_path: &Path, paths: &[String]) -> AppResult<()> {
    let root_str = root_path.to_string_lossy().to_string();
    if paths.is_empty() {
        return Ok(());
    }
    for rel in paths {
        let abs = crate::state::resolve_in_root(root_path, rel)?;
        crate::state::assert_inside(root_path, &abs)?;
    }
    let mut args: Vec<String> = vec![
        "--literal-pathspecs".into(),
        "add".into(),
        "-A".into(),
        "--".into(),
    ];
    args.extend(paths.iter().cloned());
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let (ok, text) = run_text(&root_str, &refs)?;
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn git_unstage(state: State<'_, AppState>, root: String, paths: Vec<String>) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    unstage_paths(&root_path, &paths)
}

fn unstage_paths(root_path: &Path, paths: &[String]) -> AppResult<()> {
    let root_str = root_path.to_string_lossy().to_string();
    if paths.is_empty() {
        return Ok(());
    }
    for rel in paths {
        let abs = crate::state::resolve_in_root(root_path, rel)?;
        crate::state::assert_inside(root_path, &abs)?;
    }
    let mut args: Vec<String> = vec![
        "--literal-pathspecs".into(),
        "restore".into(),
        "--staged".into(),
        "--".into(),
    ];
    args.extend(paths.iter().cloned());
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let (ok, text) = run_text_with_timeout(&root_str, &refs)?;
    if ok {
        return Ok(());
    }
    // An index lock, missing path or damaged HEAD must not turn a failed restore into a
    // staged deletion. Only allow removal when Git positively identifies an unborn branch.
    const UNBORN: &str = "# branch.oid (initial)\0";
    let (status_ok, header) = run_text_limited(
        &root_str,
        &["status", "--porcelain=v2", "--branch", "-z", "-uno", "--ignore-submodules=all"],
        UNBORN.len(),
    )?;
    if !status_ok || header != UNBORN {
        return Err(AppError::new(text.trim().to_owned()));
    }
    let mut fallback: Vec<String> = vec![
        "--literal-pathspecs".into(),
        "rm".into(),
        "--cached".into(),
        "-r".into(),
        "-q".into(),
        "--".into(),
    ];
    fallback.extend(paths.iter().cloned());
    let frefs: Vec<&str> = fallback.iter().map(|s| s.as_str()).collect();
    let (ok2, text2) = run_text_with_timeout(&root_str, &frefs)?;
    if !ok2 {
        return Err(AppError::new(format!("{}\n{}", text.trim(), text2.trim())));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn git_discard(
    state: State<'_, AppState>,
    root: String,
    paths: Vec<String>,
    from_index: Option<bool>,
) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    discard_paths(&root_path, &paths, from_index.unwrap_or(false))
}

fn discard_paths(root_path: &Path, paths: &[String], from_index: bool) -> AppResult<()> {
    let root_str = root_path.to_string_lossy().to_string();
    if paths.is_empty() {
        return Ok(());
    }

    for rel in paths {
        let abs = crate::state::resolve_in_root(root_path, rel)?;
        crate::state::assert_inside(root_path, &abs)?;
    }

    let mut check: Vec<&str> = vec!["--literal-pathspecs", "ls-files", "-u", "-z", "--"];
    check.extend(paths.iter().map(|path| path.as_str()));
    let (ok, unmerged, error) = run_bytes(&root_str, &check)?;
    if !ok {
        return Err(AppError::new(error));
    }
    if !unmerged.is_empty() {
        return Err(AppError::c("git.conflictCannotDiscard"));
    }

    let mut tracked = Vec::new();
    let mut untracked = Vec::new();
    let mut list = vec!["--literal-pathspecs", "ls-files", "-z", "--"];
    list.extend(paths.iter().map(|path| path.as_str()));
    let (ok, listed, error) = run_bytes(&root_str, &list)?;
    if !ok {
        return Err(AppError::new(error));
    }
    let indexed: std::collections::HashSet<&[u8]> = listed
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
        .collect();
    for rel in paths {
        if indexed.contains(rel.as_bytes()) {
            // Some Git versions report success while skipping a nonempty directory at a
            // tracked file path. Reject before restoring anything, preserving local contents.
            let abs = crate::state::resolve_in_root(root_path, rel)?;
            match std::fs::symlink_metadata(&abs) {
                Ok(meta) if meta.is_dir() => {
                    return Err(AppError::p("git.discardDirectory", [("path", rel.clone())]));
                }
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into());
                }
                _ => {}
            }
            tracked.push(rel.as_str());
        } else if from_index {
            return Err(AppError::p("git.notTracked", [("path", rel.clone())]));
        } else {
            untracked.push(rel);
        }
    }

    if !tracked.is_empty() {
        let mut args = vec!["--literal-pathspecs", "restore", "--worktree"];
        if !from_index {
            args.push("--source=HEAD");
        }
        args.push("--");
        args.extend(tracked);
        let (ok, text) = run_text(&root_str, &args)?;
        if !ok {
            return Err(AppError::new(text));
        }
    }

    for rel in untracked {
        let abs = crate::state::resolve_in_root(root_path, rel)?;
        crate::state::assert_inside(root_path, &abs)?;
        if abs.is_file() {
            std::fs::remove_file(&abs)?;
        }
    }
    Ok(())
}

/// Successful paths are reported even when a later operation fails.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GitDiscardResult {
    pub restored: Vec<String>,
    pub deleted: Vec<String>,
    pub error: Option<AppError>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GitRemoveResult {
    pub deleted: Vec<String>,
    pub error: Option<AppError>,
}

fn source_file(root: &Path, rel: &str) -> AppResult<std::path::PathBuf> {
    let abs = crate::state::resolve_in_root(root, rel)?;
    if let Some(parent) = abs.parent() {
        crate::state::assert_inside(root, parent)?;
    }
    if rel
        .split(['/', '\\'])
        .any(|part| part.eq_ignore_ascii_case(".git"))
    {
        return Err(AppError::p(
            "path.outsideWorkspace",
            [("path", rel.to_owned())],
        ));
    }
    let meta = std::fs::symlink_metadata(&abs)?;
    if meta.is_dir() {
        return Err(AppError::p(
            "git.fileActionDirectory",
            [("path", rel.to_owned())],
        ));
    }
    if !meta.is_file() && !meta.file_type().is_symlink() {
        return Err(AppError::p(
            "git.fileActionStatusChanged",
            [("path", rel.to_owned())],
        ));
    }
    if !meta.file_type().is_symlink() {
        crate::state::assert_inside(root, &abs)?;
    }
    Ok(abs)
}

fn preflight_source_files(root: &Path, paths: &[String], untracked_only: bool) -> AppResult<()> {
    let status = read_status(root)?;
    let valid: std::collections::HashSet<&str> = if untracked_only {
        status
            .untracked
            .iter()
            .map(|file| file.path.as_str())
            .collect()
    } else {
        status
            .staged
            .iter()
            .chain(&status.changes)
            .chain(&status.untracked)
            .chain(&status.conflicts)
            .map(|file| file.path.as_str())
            .collect()
    };
    for rel in paths {
        source_file(root, rel)?;
        if !valid.contains(rel.as_str()) {
            return Err(AppError::p(
                "git.fileActionStatusChanged",
                [("path", rel.clone())],
            ));
        }
    }
    Ok(())
}

fn remove_source_files(root: &Path, paths: &[String]) -> AppResult<GitRemoveResult> {
    preflight_source_files(root, paths, false)?;
    let mut result = GitRemoveResult {
        deleted: Vec::new(),
        error: None,
    };
    let mut seen = std::collections::HashSet::new();
    for rel in paths {
        if !seen.insert(rel) {
            continue;
        }
        let removal = source_file(root, rel)
            .and_then(|abs| std::fs::remove_file(abs).map_err(AppError::from));
        if let Err(error) = removal {
            result.error = Some(error);
            break;
        }
        result.deleted.push(rel.clone());
    }
    Ok(result)
}

#[tauri::command(async)]
pub fn git_remove_files(
    state: State<'_, AppState>,
    root: String,
    paths: Vec<String>,
) -> AppResult<GitRemoveResult> {
    let root = state.authorize(&root)?;
    remove_source_files(&root, &paths)
}

static IGNORE_WRITE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn ignore_pattern(rel: &str) -> AppResult<String> {
    if rel.contains(['\n', '\r']) {
        return Err(AppError::p(
            "git.ignoreUnrepresentable",
            [("path", rel.to_owned())],
        ));
    }
    let mut pattern = String::from("/");
    for ch in rel.chars() {
        if matches!(ch, '\\' | '*' | '?' | '[' | ']' | ' ' | '\t') {
            pattern.push('\\');
        }
        pattern.push(ch);
    }
    Ok(pattern)
}

fn ignore_source_files(root: &Path, paths: &[String]) -> AppResult<()> {
    let _guard = IGNORE_WRITE_LOCK.lock();
    preflight_source_files(root, paths, true)?;
    let patterns: Vec<String> = paths
        .iter()
        .map(|rel| ignore_pattern(rel))
        .collect::<AppResult<_>>()?;
    let target = root.join(".gitignore");
    match std::fs::symlink_metadata(&target) {
        Ok(meta) if meta.file_type().is_symlink() => {
            return Err(AppError::c("fs.symlinkUnsupported"))
        }
        Ok(meta) if !meta.is_file() => {
            return Err(AppError::p(
                "git.fileActionDirectory",
                [("path", ".gitignore".to_owned())],
            ));
        }
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error.into()),
        _ => {}
    }
    let mut contents = match std::fs::read_to_string(&target) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(error.into()),
    };
    let newline = if contents.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut seen: std::collections::HashSet<String> = contents.lines().map(str::to_owned).collect();
    let mut changed = false;
    for pattern in patterns {
        if !seen.insert(pattern.clone()) {
            continue;
        }
        if !contents.is_empty() && !contents.ends_with('\n') {
            contents.push_str(newline);
        }
        contents.push_str(&pattern);
        contents.push_str(newline);
        changed = true;
    }
    if changed {
        paths::write_atomic(&target, contents.as_bytes())?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn git_ignore_files(
    state: State<'_, AppState>,
    root: String,
    paths: Vec<String>,
) -> AppResult<()> {
    let root = state.authorize(&root)?;
    ignore_source_files(&root, &paths)
}

#[tauri::command(async)]
pub fn git_discard_changes(
    state: State<'_, AppState>,
    root: String,
    tracked_paths: Vec<String>,
    untracked_paths: Vec<String>,
) -> AppResult<GitDiscardResult> {
    let root_path = state.authorize(&root)?;
    discard_changes(&root_path, &tracked_paths, &untracked_paths)
}

fn validate_discard_file(root: &Path, rel: &str) -> AppResult<std::path::PathBuf> {
    let abs = crate::state::resolve_in_root(root, rel)?;
    crate::state::assert_inside(root, &abs)?;
    match std::fs::symlink_metadata(&abs) {
        Ok(meta) if meta.is_dir() => {
            return Err(AppError::p(
                "git.discardDirectory",
                [("path", rel.to_string())],
            ));
        }
        Ok(meta) if !meta.is_file() && !meta.file_type().is_symlink() => {
            return Err(AppError::p(
                "git.discardStatusChanged",
                [("path", rel.to_string())],
            ));
        }
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error.into()),
        _ => {}
    }
    Ok(abs)
}

fn discard_changes(
    root: &Path,
    tracked: &[String],
    untracked: &[String],
) -> AppResult<GitDiscardResult> {
    preflight_discard(root, tracked, untracked)?;

    let mut result = GitDiscardResult {
        restored: Vec::new(),
        deleted: Vec::new(),
        error: None,
    };

    // Restore every tracked file in one `git restore` process. The previous per-file loop spawned
    // several Git processes for every row, which made a large discard-all feel like it had hung.
    if !tracked.is_empty() {
        if let Err(error) = discard_paths(root, tracked, true) {
            result.error = Some(error);
            return Ok(result);
        }
        result.restored.extend(tracked.iter().cloned());
    }

    if !untracked.is_empty() {
        // One index probe protects all untracked files. Doing `git ls-files` once per file was the
        // other half of the large-list slowdown; removal itself is a cheap filesystem operation.
        let root_str = root.to_string_lossy().to_string();
        let mut check: Vec<&str> = vec!["--literal-pathspecs", "ls-files", "-z", "--"];
        check.extend(untracked.iter().map(|path| path.as_str()));
        let (ok, indexed, error) = run_bytes(&root_str, &check)?;
        if !ok {
            result.error = Some(AppError::new(error));
            return Ok(result);
        }
        let indexed: std::collections::HashSet<&[u8]> = indexed
            .split(|byte| *byte == 0)
            .filter(|path| !path.is_empty())
            .collect();
        if let Some(rel) = untracked
            .iter()
            .find(|rel| indexed.contains(rel.as_bytes()))
        {
            result.error = Some(AppError::p(
                "git.discardStatusChanged",
                [("path", rel.clone())],
            ));
            return Ok(result);
        }

        for rel in untracked {
            let abs = match validate_discard_file(root, rel) {
                Ok(abs) => abs,
                Err(error) => {
                    result.error = Some(error);
                    return Ok(result);
                }
            };
            if let Err(error) = std::fs::remove_file(abs) {
                result.error = Some(error.into());
                return Ok(result);
            }
            result.deleted.push(rel.clone());
        }
    }

    Ok(result)
}

#[cfg(test)]
fn apply_discard_change(root: &Path, rel: &str, tracked: bool) -> AppResult<()> {
    // Repeat the boundary/type check just before touching each path.
    let abs = validate_discard_file(root, rel)?;
    if tracked {
        discard_paths(root, &[rel.to_string()], true)
    } else {
        // A concurrent git add must never turn an untracked deletion into a tracked deletion.
        let (ok, indexed, error) = run_bytes(
            &root.to_string_lossy(),
            &["--literal-pathspecs", "ls-files", "-z", "--", rel],
        )?;
        if !ok {
            return Err(AppError::new(error));
        }
        if !indexed.is_empty() {
            return Err(AppError::p(
                "git.discardStatusChanged",
                [("path", rel.to_string())],
            ));
        }
        std::fs::remove_file(abs)?;
        Ok(())
    }
}

#[cfg(test)]
fn discard_changes_with(
    root: &Path,
    tracked: &[String],
    untracked: &[String],
    mut apply: impl FnMut(&str, bool) -> AppResult<()>,
) -> AppResult<GitDiscardResult> {
    preflight_discard(root, tracked, untracked)?;
    let mut result = GitDiscardResult {
        restored: Vec::new(),
        deleted: Vec::new(),
        error: None,
    };
    for (paths, is_tracked) in [(tracked, true), (untracked, false)] {
        for rel in paths {
            if let Err(error) = apply(rel, is_tracked) {
                result.error = Some(error);
                return Ok(result);
            }
            if is_tracked {
                result.restored.push(rel.clone());
            } else {
                result.deleted.push(rel.clone());
            }
        }
    }
    Ok(result)
}

/// Validate the complete confirmation snapshot before any mutation. In particular, never silently
/// filter paths that were staged, ignored, conflicted or otherwise reclassified.
fn preflight_discard(root: &Path, tracked: &[String], untracked: &[String]) -> AppResult<()> {
    for rel in tracked.iter().chain(untracked) {
        validate_discard_file(root, rel)?;
    }
    let status = read_status(root)?;
    if let Some(error) = status.error {
        return Err(AppError::new(error));
    }
    let mut seen = std::collections::HashSet::new();
    for (paths, expected) in [(tracked, &status.changes), (untracked, &status.untracked)] {
        for rel in paths {
            if status.conflicts.iter().any(|file| &file.path == rel) {
                return Err(AppError::c("git.conflictCannotDiscard"));
            }
            if !seen.insert(rel) || !expected.iter().any(|file| &file.path == rel) {
                return Err(AppError::p(
                    "git.discardStatusChanged",
                    [("path", rel.clone())],
                ));
            }
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn git_commit(
    state: State<'_, AppState>,
    root: String,
    message: String,
    options: Option<super::git_ui::GitCommitOptions>,
) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    commit_with_options(&root_path, &message, &options.unwrap_or_default())
}

fn check_submodules_enabled(root: &str) -> AppResult<bool> {
    let (ok, value) =
        run_text_with_timeout(root, &["config", "--bool", "--get", "tide.checkSubmodules"])?;
    Ok(ok && value.trim() == "true")
}
pub(super) fn submodule_push_prefix(root: &str) -> AppResult<Vec<String>> {
    Ok(if check_submodules_enabled(root)? {
        vec!["-c".into(), "push.recurseSubmodules=check".into()]
    } else {
        vec![]
    })
}
fn check_submodule_worktrees(root: &str) -> AppResult<()> {
    use super::git_graph::{bounded, strings};
    let status = bounded(
        root,
        &strings(&["submodule", "status", "--recursive"]),
        64 * 1024,
        None,
    )?;
    let mut paths: Vec<String> = String::from_utf8_lossy(&status)
        .lines()
        .filter(|line| line.starts_with('-'))
        .filter_map(|line| line.split_once(' ').map(|(_, path)| path.to_owned()))
        .collect();
    if paths.is_empty() {
        // Each probe emits only its module path. The untracked-file probe reads one byte, never a full list into the shell.
        let script = r#"if ! git diff --quiet || ! git diff --cached --quiet || test -n "$(git ls-files --others --exclude-standard | head -c 1)"; then printf '%s\n' "$displaypath"; fi"#;
        let dirty = bounded(
            root,
            &strings(&["submodule", "foreach", "--quiet", "--recursive", script]),
            64 * 1024,
            None,
        )?;
        paths.extend(
            String::from_utf8_lossy(&dirty)
                .lines()
                .filter(|line| !line.is_empty())
                .map(String::from),
        );
    }
    if !paths.is_empty() {
        return Err(AppError::p(
            "git.submoduleChanges",
            [("paths", paths.join(", "))],
        ));
    }
    Ok(())
}

fn reviewed_operation(root_path: &Path, expected: &str) -> AppResult<Option<GitOperation>> {
    let current = read_status(root_path)?;
    if !current.is_repo || current.error.is_some() || !current.conflicts.is_empty()
        || current.staged_fingerprint != expected
    {
        return Err(AppError::c("git.stagedChanged"));
    }
    Ok(current.operation)
}

pub(super) fn commit_with_options(
    root_path: &Path,
    message: &str,
    options: &super::git_ui::GitCommitOptions,
) -> AppResult<String> {
    let root_str = root_path.to_string_lossy().to_string();
    if message.trim().is_empty() {
        return Err(AppError::c("git.emptyMessage"));
    }
    if check_submodules_enabled(&root_str)? {
        check_submodule_worktrees(&root_str)?;
    }

    let hooks = if options.amend {
        Some(GitHooksDisabled::new()?)
    } else {
        None
    };
    // git_cmd() sends stdin to /dev/null by default, but commit -F - reads the message from stdin:
    // this must be a pipe, otherwise git sees EOF and wrongly reports "empty commit message".
    let mut command = git_cmd(&root_str);
    if let Some(hooks) = &hooks {
        hooks.configure(&mut command);
    }
    if let Some(identity) = &options.identity {
        super::git_ui::validate_identity(identity)?;
        command
            .env("GIT_COMMITTER_NAME", &identity.name)
            .env("GIT_COMMITTER_EMAIL", &identity.email)
            .env("GIT_AUTHOR_NAME", &identity.name)
            .env("GIT_AUTHOR_EMAIL", &identity.email);
    }
    if let Some(expected) = &options.expected_staged {
        if reviewed_operation(root_path, expected)?.is_some() {
            return Err(AppError::c("git.stagedChanged"));
        }
    }
    command.args(["commit", "-F", "-"]);
    if options.amend {
        command.arg("--amend");
    }
    if options.skip_hooks {
        command.arg("--no-verify");
    }
    if options.amend && options.reset_author {
        command.arg("--reset-author");
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(spawn_error)?;

    {
        // After take() the pipe closes at the end of this scope, so git sees EOF and commits
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::c("git.messagePipe"))?;
        let mut text = message.trim_end().to_string();
        if !text.ends_with('\n') {
            text.push('\n');
        }
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| AppError::p("git.messageWriteFailed", [("error", e.to_string())]))?;
        stdin.flush().map_err(AppError::from)?;
    }

    let out = child.wait_with_output().map_err(AppError::from)?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if !out.status.success() {
        let msg = if stderr.trim().is_empty() {
            stdout
        } else {
            stderr
        };
        return Err(friendly_commit_error(msg.trim()));
    }
    Ok(stdout.trim().to_string())
}

/// git's own English hints do not help users much, so the known ones become actionable errors.
/// The real cause (message never reaching git) was fixed in git_commit; this is just a fallback.
fn friendly_commit_error(raw: &str) -> AppError {
    if raw.contains("Aborting commit due to empty commit message") {
        return AppError::c("git.emptyCommitMessage");
    }
    if raw.contains("nothing to commit") || raw.contains("no changes added to commit") {
        return AppError::c("git.nothingStaged");
    }
    // Anything else is git's own output: show it as-is, no translation
    AppError::new(raw)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitUndoResult {
    pub message: String,
    /// Post-reset status saves the frontend a second status round-trip; None falls back to a normal refresh.
    pub status: Option<GitStatus>,
}

/// Undo the last commit: changes stay staged, and the full message of the undone commit is
/// returned so the frontend can refill the commit box. For the only commit, delete the branch ref
/// (back to unborn) and leave index and worktree untouched.
#[tauri::command(async)]
pub fn git_undo_commit(state: State<'_, AppState>, root: String) -> AppResult<GitUndoResult> {
    let root_path = state.authorize(&root)?;
    undo_commit(&root_path)
}

/// Reject history / worktree rewrites while merge, rebase, cherry-pick, revert or `git am` is running.
/// Shared by undo-last-commit and reset-all so both fail with the same localized operation error.
pub(super) fn ensure_no_operation(root_str: &str) -> AppResult<()> {
    match repo_paths(root_str)? {
        Some(paths) => {
            if let Some(op) = detect_operation(&paths.gitdir) {
                // One code per operation so each language can phrase it naturally
                let code = match op.kind.as_str() {
                    "rebase" => "git.rebaseInProgress",
                    "am" => "git.amInProgress",
                    "cherry-pick" => "git.cherryPickInProgress",
                    "revert" => "git.revertInProgress",
                    _ => "git.mergeInProgress",
                };
                return Err(AppError::c(code));
            }
            // Batch revert / cherry-pick have no CHERRY_PICK_HEAD, only the sequencer directory
            if paths.gitdir.join("sequencer").is_dir() {
                return Err(AppError::c("git.sequencerRunning"));
            }
            Ok(())
        }
        None => Err(AppError::c("git.notRepo")),
    }
}

fn undo_commit(root_path: &Path) -> AppResult<GitUndoResult> {
    let root_str = root_path.to_string_lossy().to_string();
    ensure_no_operation(&root_str)?;

    // HEAD must exist
    let (head_ok, _) = run_text(&root_str, &["rev-parse", "--verify", "HEAD"])?;
    if !head_ok {
        return Err(AppError::c("git.noCommitToUndo"));
    }

    // Read the message first: after reset only the reflog is left
    let (msg_ok, message) = run_text(&root_str, &["log", "-1", "--format=%B"])?;
    let message = if msg_ok {
        message.trim().to_string()
    } else {
        String::new()
    };

    let (parent_ok, _) = run_text(&root_str, &["rev-parse", "--verify", "HEAD~1"])?;
    let (ok, text) = if parent_ok {
        // soft: index and worktree untouched, so the user can commit again right away
        run_text(&root_str, &["reset", "--soft", "HEAD~1"])?
    } else {
        // The only commit: delete the branch ref back to unborn, index and worktree untouched
        // (files stay staged). A detached HEAD has no ref to delete, so reject it explicitly.
        let (on_branch, _) = run_text(&root_str, &["symbolic-ref", "--quiet", "HEAD"])?;
        if !on_branch {
            return Err(AppError::c("git.detachedUndo"));
        }
        run_text(&root_str, &["update-ref", "-d", "HEAD"])?
    };
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    let status = read_status(root_path).ok();
    Ok(GitUndoResult { message, status })
}

#[tauri::command(async)]
pub fn git_stash(
    state: State<'_, AppState>,
    root: String,
    message: Option<String>,
    identity: Option<super::git_ui::GitIdentity>,
    keep_index: Option<bool>,
) -> AppResult<String> {
    let _guard = STASH_LOCK.lock();
    let root_path = state.authorize(&root)?;
    if message.is_none() && identity.is_none() && !keep_index.unwrap_or(false) {
        return stash_push(&root_path);
    }
    ensure_no_operation(&root_path.to_string_lossy())?;
    let mut args: Vec<String> = Vec::new();
    if let Some(identity) = identity {
        super::git_ui::validate_identity(&identity)?;
        args.extend([
            "-c".into(),
            format!("user.name={}", identity.name),
            "-c".into(),
            format!("user.email={}", identity.email),
        ]);
    }
    args.extend(["stash".into(), "push".into()]);
    if keep_index.unwrap_or(false) {
        args.push("--keep-index".into());
    }
    if let Some(message) = message.filter(|value| !value.trim().is_empty()) {
        if message.contains('\0') || message.len() > 4000 {
            return Err(AppError::c("git.invalidStashMessage"));
        }
        args.extend(["-m".into(), message]);
    }
    let refs: Vec<_> = args.iter().map(String::as_str).collect();
    let (ok, text) = run_with_timeout(&root_path.to_string_lossy(), &refs, NET_TIMEOUT)?;
    if !ok {
        return Err(AppError::new(text));
    }
    Ok(text)
}

/// Stash the tracked index + worktree changes. Untracked files stay in place: a GUI "stash" that
/// silently hides newly created files is more surprising than git's own default.
fn stash_push(root: &Path) -> AppResult<String> {
    let root_str = root.to_string_lossy().to_string();
    ensure_no_operation(&root_str)?;
    let (ok, text) = run_text(&root_str, &["stash", "push"])?;
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(text)
}

#[tauri::command(async)]
pub fn git_stash_pop(
    state: State<'_, AppState>,
    root: String,
    sha: Option<String>,
) -> AppResult<String> {
    let _guard = STASH_LOCK.lock();
    let root_path = state.authorize(&root)?;
    ensure_no_operation(&root_path.to_string_lossy())?;
    if let Some(sha) = sha {
        return stash_pop_selected(&root_path, &sha);
    }
    stash_pop(&root_path)
}

pub(super) fn stash_pop_selected(root: &Path, sha: &str) -> AppResult<String> {
    ensure_no_operation(&root.to_string_lossy())?;
    if !matches!(sha.len(), 40 | 64) || !sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::c("git.stashMissing"));
    }
    let root = root.to_string_lossy();
    let (ok, listed) = run_text_with_timeout(&root, &["stash", "list", "--format=%gd%x00%H"])?;
    if !ok
        || !listed
            .lines()
            .any(|line| line.split_once('\0').is_some_and(|(_, id)| id == sha))
    {
        return Err(AppError::c("git.stashMissing"));
    }
    let (ok, applied) = run_with_timeout(&root, &["stash", "apply", sha], NET_TIMEOUT)?;
    if !ok {
        return Err(AppError::new(applied));
    }
    let (_, current) = run_text_with_timeout(&root, &["stash", "list", "--format=%gd%x00%H"])?;
    let selector = current.lines().find_map(|line| {
        line.split_once('\0')
            .filter(|(_, id)| *id == sha)
            .map(|(selector, _)| selector)
    });
    if let Some(selector) = selector {
        let (ok, text) = run_with_timeout(&root, &["stash", "drop", selector], NET_TIMEOUT)?;
        if !ok {
            return Err(AppError::new(text));
        }
    }
    Ok(applied)
}

fn stash_selector(root: &str, sha: &str) -> AppResult<String> {
    super::git_graph::valid_sha(sha)?;
    let bytes = super::git_graph::bounded(
        root,
        &super::git_graph::strings(&["stash", "list", "--format=%gd%x00%H"]),
        512 * 1024,
        None,
    )?;
    String::from_utf8_lossy(&bytes)
        .lines()
        .find_map(|line| {
            line.split_once('\0')
                .filter(|(_, id)| *id == sha)
                .map(|(selector, _)| selector.to_owned())
        })
        .ok_or_else(|| AppError::c("git.stashMissing"))
}
pub(super) fn require_work_repo(root: &str) -> AppResult<()> {
    let (ok, value) = run_text_with_timeout(root, &["rev-parse", "--is-inside-work-tree"])?;
    if !ok || value.trim() != "true" {
        return Err(AppError::c("git.notRepo"));
    }
    Ok(())
}
#[tauri::command(async)]
pub fn git_stash_action(
    state: State<'_, AppState>,
    root: String,
    sha: String,
    action: String,
) -> AppResult<String> {
    let _guard = STASH_LOCK.lock();
    stash_action(&state.authorize(&root)?.to_string_lossy(), &sha, &action)
}
fn stash_action(root: &str, sha: &str, action: &str) -> AppResult<String> {
    require_work_repo(&root)?;
    ensure_no_operation(&root)?;
    let selector = stash_selector(&root, &sha)?;
    let args = match action {
        "apply" => vec!["stash", "apply", &sha],
        "delete" => vec!["stash", "drop", &selector],
        _ => return Err(AppError::c("git.invalidQuery")),
    };
    let (ok, output) = run_with_timeout(&root, &args, NET_TIMEOUT)?;
    if !ok {
        return Err(AppError::new(output));
    }
    Ok(output)
}

/// Pop the latest stash. A conflict makes git exit non-zero after partially applying the stash;
/// the raw git output is returned so the frontend can refresh first and then show the conflict.
fn stash_pop(root: &Path) -> AppResult<String> {
    let root_str = root.to_string_lossy().to_string();
    let (ok, text) = run_text(&root_str, &["stash", "pop"])?;
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(text)
}

#[tauri::command(async)]
pub fn git_stash_count(state: State<'_, AppState>, root: String) -> AppResult<u32> {
    let root_path = state.authorize(&root)?;
    stash_count(&root_path)
}

/// Number of stash entries; only asked when the "more actions" menu opens, never on status polls.
fn stash_count(root: &Path) -> AppResult<u32> {
    let root_str = root.to_string_lossy().to_string();
    let (ok, stdout, stderr) = run_bytes(&root_str, &["stash", "list"])?;
    if !ok {
        return Err(AppError::new(stderr.trim().to_string()));
    }
    Ok(stdout
        .split(|byte| *byte == b'\n')
        .filter(|line| !line.is_empty())
        .count() as u32)
}

#[tauri::command(async)]
pub fn git_reset_all(state: State<'_, AppState>, root: String) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    reset_all(&root_path)
}

/// `git reset --hard HEAD`: clears staged and unstaged tracked changes, keeps untracked files.
fn reset_all(root: &Path) -> AppResult<()> {
    let root_str = root.to_string_lossy().to_string();
    ensure_no_operation(&root_str)?;

    let (head_ok, _) = run_text(&root_str, &["rev-parse", "--verify", "HEAD"])?;
    if !head_ok {
        return Err(AppError::c("git.noCommitToReset"));
    }

    let (ok, text) = run_text(&root_str, &["reset", "--hard", "HEAD"])?;
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn git_pull(
    state: State<'_, AppState>,
    root: String,
    identity: Option<super::git_ui::GitIdentity>,
) -> AppResult<super::git_assist::PullOutcome> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy();
    let preferences = super::git_config::load_project(&root_str)?;
    // Frontend fetches first; integrate the actual upstream without a second network phase.
    let (ok, upstream) = run_text_with_timeout(
        &root_str,
        &["rev-parse", "--symbolic-full-name", "@{upstream}"],
    )?;
    if !ok {
        return Err(AppError::c("git.noUpstream"));
    }
    let name = upstream
        .trim()
        .strip_prefix("refs/remotes/")
        .ok_or_else(|| AppError::c("git.noUpstream"))?;
    let (ok, mode) = run_text_with_timeout(&root_str, &["config", "--get", "pull.rebase"])?;
    // Preserve Git's merge.ff / merge.log and rebase modes rather than rewriting them.
    let rebase = if ok {
        matches!(mode.trim(), "true" | "merges" | "interactive" | "preserve")
    } else {
        preferences.pull_rebase
    };
    let branch = super::git_ui::current(&root_str)?;
    super::git_assist::pull(&root_str, &branch, "HEAD", Some(upstream.trim()), || {
        super::git_ui::integrate_branch(
            &root_path,
            &super::git_ui::BranchTarget {
                name: name.to_owned(),
                kind: "remote".into(),
            },
            rebase,
            identity.as_ref(),
        )
    })
}

#[tauri::command(async)]
pub fn git_push(state: State<'_, AppState>, root: String) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let mut args = submodule_push_prefix(&root_str)?;
    args.push("push".into());
    let borrowed: Vec<_> = args.iter().map(String::as_str).collect();
    let (ok, text) = run_with_timeout(&root_str, &borrowed, NET_TIMEOUT)?;
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(text.trim().to_string())
}
/// Sync remote branches only: no merge, no push, just update remote-tracking refs
#[tauri::command(async)]
pub fn git_fetch(state: State<'_, AppState>, root: String) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    super::git_config::load_project(&root_str)?;
    // No point running fetch without a remote; give a clear message instead
    let (remote_ok, remotes) = run_text(&root_str, &["remote"])?;
    if !remote_ok || remotes.trim().is_empty() {
        return Err(AppError::c("git.noRemote"));
    }
    let (ok, text) = run_with_timeout(&root_str, &["fetch", "--all", "--prune"], NET_TIMEOUT)?;
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(text.trim().to_string())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CommitFile {
    pub path: String,
    pub additions: i32,
    pub deletions: i32,
    pub binary: bool,
}

/// Commit metadata for the blame hover card. Per-line diffs travel separately through
/// `git_commit_file_diff`, so a card that moves between lines reuses the same metadata.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub email: String,
    pub author_time: i64,
    pub commit_time: i64,
    pub subject: String,
    pub body: String,
    pub files: Vec<CommitFile>,
    pub additions: i32,
    pub deletions: i32,
    pub merge: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    /// context | add | del
    pub kind: String,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    /// Line content without the leading +/-/space marker
    pub text: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub old_start: u32,
    pub old_count: u32,
    pub new_start: u32,
    pub new_count: u32,
    pub header: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileDiff {
    /// Path inside the introducing commit (blame `origPath`), not the current worktree path.
    pub path: String,
    /// Set for rename-only commits so the card can explain the move.
    pub renamed_from: Option<String>,
    pub additions: i32,
    pub deletions: i32,
    pub hunks: Vec<DiffHunk>,
    pub truncated: bool,
}

/// Per-hunk cap: the card scrolls, but one enormous hunk must not be shipped whole.
const MAX_HUNK_LINES: usize = 200;
/// Whole-file cap: the frontend caches all hunks of the commit's file version to reuse across lines.
const MAX_DIFF_LINES: usize = 2000;

/// Parse "@@ -a[,b] +c[,d] @@ …" into (old_start, old_count, new_start, new_count).
/// An omitted count means one line; `-0,0` is the empty side of a pure addition.
fn parse_hunk_header(line: &str) -> Option<(u32, u32, u32, u32)> {
    let rest = line.strip_prefix("@@ ")?;
    let end = rest.find(" @@")?;
    let mut parts = rest[..end].split(' ');
    let old = parts.next()?.strip_prefix('-')?;
    let new = parts.next()?.strip_prefix('+')?;
    let range = |value: &str| -> Option<(u32, u32)> {
        let mut bits = value.split(',');
        let start: u32 = bits.next()?.parse().ok()?;
        let count: u32 = bits.next().and_then(|v| v.parse().ok()).unwrap_or(1);
        Some((start, count))
    };
    let (old_start, old_count) = range(old)?;
    let (new_start, new_count) = range(new)?;
    Some((old_start, old_count, new_start, new_count))
}

/// A hunk contains the target when the target is inside its new-file line range. Deletion-only
/// hunks (`new_count == 0`) never contain a line that still exists on the new side.
fn hunk_contains(hunk: &DiffHunk, target: u32) -> bool {
    target > 0
        && hunk.new_count > 0
        && target >= hunk.new_start
        && target < hunk.new_start + hunk.new_count
}

/// Structure a single-file unified patch. `target_line` filters to the exact hunk that contains
/// that new-side line; a miss returns no hunks (there is deliberately no nearest-hunk fallback).
#[cfg(test)]
fn parse_file_diff(patch: &str, path: &str, target_line: Option<u32>) -> CommitFileDiff {
    parse_file_diff_with_limits(patch, path, target_line, &preview_defaults().defaults)
}
fn parse_file_diff_with_limits(
    patch: &str,
    path: &str,
    target_line: Option<u32>,
    limits: &PreviewValues,
) -> CommitFileDiff {
    if preview_too_large(patch, limits) {
        return CommitFileDiff {
            path: path.into(),
            renamed_from: None,
            additions: 0,
            deletions: 0,
            hunks: vec![],
            truncated: true,
        };
    }
    let mut renamed_from = None;
    let mut additions = 0i32;
    let mut deletions = 0i32;
    let mut hunks: Vec<DiffHunk> = Vec::new();
    let mut current: Option<DiffHunk> = None;
    let mut old_no = 0u32;
    let mut new_no = 0u32;

    for line in patch.lines() {
        if line.starts_with("@@") {
            if let Some(hunk) = current.take() {
                hunks.push(hunk);
            }
            let Some((old_start, old_count, new_start, new_count)) = parse_hunk_header(line) else {
                continue;
            };
            old_no = old_start;
            new_no = new_start;
            current = Some(DiffHunk {
                old_start,
                old_count,
                new_start,
                new_count,
                header: line.to_string(),
                lines: Vec::new(),
            });
            continue;
        }

        if let Some(hunk) = current.as_mut() {
            if line.is_empty() {
                continue;
            }
            match line.as_bytes()[0] {
                // No-newline marker: annotates the previous line and consumes no line number.
                b'\\' => continue,
                b'+' => {
                    additions += 1;
                    hunk.lines.push(DiffLine {
                        kind: "add".to_string(),
                        old_line: None,
                        new_line: Some(new_no),
                        text: line[1..].to_string(),
                    });
                    new_no = new_no.saturating_add(1);
                }
                b'-' => {
                    deletions += 1;
                    hunk.lines.push(DiffLine {
                        kind: "del".to_string(),
                        old_line: Some(old_no),
                        new_line: None,
                        text: line[1..].to_string(),
                    });
                    old_no = old_no.saturating_add(1);
                }
                b' ' => {
                    hunk.lines.push(DiffLine {
                        kind: "context".to_string(),
                        old_line: Some(old_no),
                        new_line: Some(new_no),
                        text: line[1..].to_string(),
                    });
                    old_no = old_no.saturating_add(1);
                    new_no = new_no.saturating_add(1);
                }
                _ => {}
            }
            continue;
        }

        if let Some(value) = line.strip_prefix("rename from ") {
            renamed_from = Some(value.to_string());
        }
    }
    if let Some(hunk) = current.take() {
        hunks.push(hunk);
    }

    let mut truncated = false;
    let mut emitted = 0usize;
    let mut kept: Vec<DiffHunk> = Vec::new();
    for mut hunk in hunks {
        if let Some(target) = target_line.filter(|n| *n > 0) {
            if !hunk_contains(&hunk, target) {
                continue;
            }
            // A targeted hover must still find a line beyond the cached hunk prefix.
            if hunk.lines.len() > MAX_HUNK_LINES {
                hunk.lines.retain(|line| line.new_line == Some(target));
            }
        }
        if hunk.lines.len() > MAX_HUNK_LINES || emitted + hunk.lines.len() > MAX_DIFF_LINES {
            truncated = true;
            let room = MAX_DIFF_LINES.saturating_sub(emitted).min(MAX_HUNK_LINES);
            hunk.lines.truncate(room);
        }
        emitted += hunk.lines.len();
        kept.push(hunk);
        if emitted >= MAX_DIFF_LINES {
            truncated = true;
            break;
        }
    }

    CommitFileDiff {
        path: path.to_string(),
        renamed_from,
        additions,
        deletions,
        hunks: kept,
        truncated,
    }
}

/// Parent list of a commit; more than one parent means the diff must be taken against its first parent.
fn commit_is_merge(root: &str, sha: &str) -> AppResult<bool> {
    let (ok, text) = run_text(root, &["show", "-s", "--format=%P", sha])?;
    Ok(ok && text.split_whitespace().count() > 1)
}

/// Commit details for the inline blame hover card: metadata only, no per-line diff.
#[tauri::command(async)]
pub fn git_commit_detail(
    state: State<'_, AppState>,
    root: String,
    sha: String,
) -> AppResult<CommitDetail> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let sha = sha.trim();
    if sha.is_empty() || sha.len() > 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::c("git.invalidSha"));
    }

    // Basic info: fields are NUL separated, so newlines in the commit body cannot break parsing
    let (ok, stdout, stderr) = run_bytes(
        &root_str,
        &[
            "show",
            "-s",
            // %P comes along so merge detection needs no separate rev-list call
            "--format=%H%x00%h%x00%an%x00%ae%x00%at%x00%ct%x00%s%x00%b%x00%P",
            sha,
        ],
    )?;
    if !ok {
        return Err(AppError::new(stderr.trim().to_string()));
    }
    let text = String::from_utf8_lossy(&stdout);
    let mut parts = text.split('\0');
    let full_sha = parts.next().unwrap_or("").trim().to_string();
    let short_sha = parts.next().unwrap_or("").trim().to_string();
    let author = parts.next().unwrap_or("").to_string();
    let email = parts.next().unwrap_or("").to_string();
    let author_time = parts.next().unwrap_or("").trim().parse().unwrap_or(0);
    let commit_time = parts.next().unwrap_or("").trim().parse().unwrap_or(0);
    let subject = parts.next().unwrap_or("").to_string();
    let body = parts.next().unwrap_or("").trim().to_string();
    let parents = parts.next().unwrap_or("");

    // Parent count: >1 means a merge commit, whose numstat is usually empty
    let merge = parents.split_whitespace().count() > 1;
    let parent_sha = format!("{sha}^1");

    let num_result = if merge {
        run_bytes(
            &root_str,
            &["diff", "--numstat", "-M", parent_sha.as_str(), sha],
        )?
    } else {
        run_bytes(
            &root_str,
            &["show", "--numstat", "--format=", "--root", "-M", sha],
        )?
    };
    let (num_ok, num_out, _) = num_result;
    let mut files = Vec::new();
    let mut additions = 0;
    let mut deletions = 0;
    if num_ok {
        for line in String::from_utf8_lossy(&num_out).lines() {
            let mut it = line.split('\t');
            let add = it.next().unwrap_or("");
            let del = it.next().unwrap_or("");
            let path = it.next().unwrap_or("");
            if path.is_empty() {
                continue;
            }
            let binary = add == "-" || del == "-";
            let a: i32 = add.parse().unwrap_or(0);
            let d: i32 = del.parse().unwrap_or(0);
            additions += a;
            deletions += d;
            // The card lists only the first 200 files; totals still use everything
            if files.len() < 200 {
                files.push(CommitFile {
                    path: path.to_string(),
                    additions: a,
                    deletions: d,
                    binary,
                });
            }
        }
    }

    Ok(CommitDetail {
        sha: full_sha,
        short_sha,
        author,
        email,
        author_time,
        commit_time,
        subject,
        body,
        files,
        additions,
        deletions,
        merge,
    })
}

/// Diff of one file at the commit's own path. The card passes blame's `origPath` so renames stay
/// correct; `target_line` (new side) narrows the result to the exact hunk containing that line.
#[tauri::command(async)]
pub fn git_commit_file_diff(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    sha: String,
    path: String,
    target_line: Option<u32>,
) -> AppResult<CommitFileDiff> {
    let preview = diff_preview_limits(&app, target_line.is_some());
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let sha = sha.trim();
    if sha.is_empty() || sha.len() > 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::c("git.invalidSha"));
    }
    let path = path.trim();
    if path.is_empty() {
        return Err(AppError::new("No file path"));
    }
    // The path comes from the frontend and may only exist in an older commit, so containment is
    // checked against the nearest existing ancestor.
    let abs = crate::state::resolve_in_root(&root_path, path)?;
    crate::state::assert_inside(&root_path, &abs)?;

    let merge = commit_is_merge(&root_str, sha)?;
    let parent_sha = format!("{sha}^1");
    let result = if merge {
        run_bytes_with_deadline(
            &root_str,
            &[
                "diff",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--unified=3",
                "-M",
                parent_sha.as_str(),
                sha,
                "--",
                path,
            ],
            READ_TIMEOUT,
            "git.readTimeout",
            Some(preview.bytes + 1),
        )?
    } else {
        run_bytes_with_deadline(
            &root_str,
            &[
                "show",
                "--format=",
                "--root",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--unified=3",
                "-M",
                sha,
                "--",
                path,
            ],
            READ_TIMEOUT,
            "git.readTimeout",
            Some(preview.bytes + 1),
        )?
    };
    let (ok, stdout, stderr) = result;
    if !ok {
        return Err(AppError::new(stderr.trim().to_string()));
    }
    Ok(parse_file_diff_with_limits(
        &String::from_utf8_lossy(&stdout),
        path,
        target_line,
        &preview,
    ))
}

/// Working-tree card for uncommitted blame rows. `None` means the repository has no HEAD yet
/// (an unborn branch), where `git diff HEAD` cannot run and the card shows an explanation.
#[tauri::command(async)]
pub fn git_working_tree_diff(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    rel: String,
    target_line: Option<u32>,
) -> AppResult<Option<CommitFileDiff>> {
    let preview = diff_preview_limits(&app, target_line.is_some());
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let abs = crate::state::resolve_in_root(&root_path, &rel)?;
    crate::state::assert_inside(&root_path, &abs)?;

    let (head_ok, _) = run_text(&root_str, &["rev-parse", "--verify", "HEAD"])?;
    let tracked = is_tracked(&root_str, &rel)?;
    if !tracked {
        if !is_untracked_addition(&root_str, &rel)? {
            return Ok(None);
        }
        // Untracked files have no HEAD side: diff against /dev/null so every line is an addition.
        let (_, stdout, _) = run_bytes_with_deadline(
            &root_str,
            &[
                "--literal-pathspecs",
                "diff",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--no-index",
                "--unified=3",
                "--",
                "/dev/null",
                &rel,
            ],
            READ_TIMEOUT,
            "git.readTimeout",
            Some(preview.bytes + 1),
        )?;
        return Ok(Some(parse_file_diff_with_limits(
            &String::from_utf8_lossy(&stdout),
            &rel,
            target_line,
            &preview,
        )));
    }
    if !head_ok {
        return Ok(None);
    }
    let (ok, stdout, stderr) = run_bytes_with_deadline(
        &root_str,
        &[
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--unified=3",
            "HEAD",
            "--",
            &rel,
        ],
        READ_TIMEOUT,
        "git.readTimeout",
        Some(preview.bytes + 1),
    )?;
    if !ok {
        return Err(AppError::new(stderr.trim().to_string()));
    }
    Ok(Some(parse_file_diff_with_limits(
        &String::from_utf8_lossy(&stdout),
        &rel,
        target_line,
        &preview,
    )))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitBranch {
    /// Local branches use the short name (main); remote branches carry the remote (origin/main)
    pub name: String,
    /// local | remote
    pub kind: String,
    pub current: bool,
    pub upstream: String,
    pub ahead: u32,
    pub behind: u32,
    /// Full object id; display code abbreviates it, commands validate the complete SHA.
    pub sha: String,
    pub time: i64,
    pub subject: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranches {
    pub current: String,
    pub detached: bool,
    pub branches: Vec<GitBranch>,
}

fn read_branches(root: &str) -> AppResult<GitBranches> {
    let (ok, stdout, stderr) = run_bytes_with_timeout(
        root,
        &[
            "for-each-ref",
            // Full object ids stay in the payload: the UI abbreviates for display, while graph jumps
            // and history actions require a complete commit id.
            "--format=%(refname)%00%(refname:short)%00%(HEAD)%00%(upstream:short)%00%(objectname)%00%(committerdate:unix)%00%(upstream:track)%00%(contents:subject)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    if !ok {
        return Err(AppError::new(stderr.trim().to_string()));
    }

    let text = String::from_utf8_lossy(&stdout);
    let mut branches: Vec<GitBranch> = Vec::new();
    // `%(HEAD)` already marks the ref HEAD points at, so deriving the current branch here costs no
    // extra git process. Detached or unborn HEAD has no marked ref: the same state the old
    // `rev-parse --abbrev-ref HEAD` probe reported as detached.
    let mut current = String::new();
    for line in text.lines() {
        if line.is_empty() {
            continue;
        }
        let mut parts = line.split('\0');
        let full = parts.next().unwrap_or("");
        let name = parts.next().unwrap_or("");
        let head = parts.next().unwrap_or("").trim();
        let upstream = parts.next().unwrap_or("");
        let sha = parts.next().unwrap_or("");
        let time = parts.next().unwrap_or("").trim().parse().unwrap_or(0);
        let (ahead, behind) = super::git_graph::tracking_counts(parts.next().unwrap_or(""));
        let subject = parts.next().unwrap_or("");
        if name.is_empty() {
            continue;
        }
        let is_remote = full.starts_with("refs/remotes/");
        // origin/HEAD is just a symref, not a switchable branch
        if is_remote && full.ends_with("/HEAD") {
            continue;
        }
        let is_current = head == "*";
        if is_current && !is_remote {
            current = name.to_string();
        }
        branches.push(GitBranch {
            name: name.to_string(),
            kind: if is_remote {
                "remote".to_string()
            } else {
                "local".to_string()
            },
            current: is_current,
            upstream: upstream.to_string(),
            ahead,
            behind,
            sha: sha.to_string(),
            time,
            subject: subject.to_string(),
        });
    }

    // Local branches first, each sorted by name
    branches.sort_by(|a, b| {
        let rank = |k: &str| if k == "local" { 0u8 } else { 1u8 };
        rank(&a.kind)
            .cmp(&rank(&b.kind))
            .then_with(|| a.name.cmp(&b.name))
    });

    let detached = current.is_empty();
    Ok(GitBranches {
        current,
        detached,
        branches,
    })
}

#[tauri::command(async)]
pub fn git_branches(state: State<'_, AppState>, root: String) -> AppResult<GitBranches> {
    let root = state.authorize(&root)?.to_string_lossy().to_string();
    read_branches(&root)
}

#[tauri::command(async)]
pub fn git_checkout(
    state: State<'_, AppState>,
    root: String,
    branch: String,
    kind: String,
) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    super::git_config::load_project(&root_str)?;
    let name = branch.trim();
    if name.is_empty() {
        return Err(AppError::c("git.emptyBranch"));
    }
    // A name starting with - would be read by git as an option
    if name.starts_with('-') {
        return Err(AppError::c("git.invalidBranch"));
    }

    if kind == "remote" {
        // origin/feature -> feature: switch to a local branch of the same name, else create a tracking one
        let local = name.split_once('/').map(|(_, rest)| rest).unwrap_or(name);
        let (exists, _) = run_text_with_timeout(
            &root_str,
            &["rev-parse", "--verify", &format!("refs/heads/{local}")],
        )?;
        let (ok, text) = if exists {
            run_text(&root_str, &["checkout", local])?
        } else {
            run_text(&root_str, &["checkout", "-t", name])?
        };
        if !ok {
            return Err(AppError::new(text.trim().to_string()));
        }
        return Ok(text.trim().to_string());
    }

    let (ok, text) = run_text(&root_str, &["checkout", name])?;
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(text.trim().to_string())
}

/// Create a branch from the current HEAD and switch to it. Validation is left to git; errors go to
/// the frontend as a toast.
#[tauri::command(async)]
pub fn git_branch_create(
    state: State<'_, AppState>,
    root: String,
    branch: String,
    checkout: Option<bool>,
) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let name = branch.trim();
    if name.is_empty() {
        return Err(AppError::c("git.emptyBranch"));
    }
    // A name starting with - would be read by git as an option
    if name.starts_with('-') {
        return Err(AppError::c("git.invalidBranch"));
    }

    // Validate the name first so failures show git's own hint, clearer than checkout's error
    let (valid, text) = run_text_with_timeout(&root_str, &["check-ref-format", "--branch", name])?;
    if !valid {
        return Err(AppError::new(text.trim().to_string()));
    }

    let (ok, text) = if checkout.unwrap_or(true) {
        run_text(&root_str, &["checkout", "-b", name])?
    } else {
        run_text(&root_str, &["branch", name, "HEAD"])?
    };
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(text.trim().to_string())
}

/// Whether a file is currently unmerged (conflicted).
/// The frontend asks only when the content really has conflict markers, so normal file opens
/// are not slowed down.
#[tauri::command(async)]
pub fn git_unmerged(state: State<'_, AppState>, root: String, rel: String) -> AppResult<bool> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let abs = crate::state::resolve_in_root(&root_path, &rel)?;
    crate::state::assert_inside(&root_path, &abs)?;
    let (ok, stdout, _) = run_bytes(&root_str, &["ls-files", "-u", "-z", "--", &rel])?;
    Ok(ok && !stdout.is_empty())
}

/// Continue the operation in progress. When message is non-empty it is written back into git's
/// message file first, so what the user edited becomes the final commit message.
#[tauri::command(async)]
pub fn git_continue(
    state: State<'_, AppState>,
    root: String,
    message: Option<String>,
    expected_staged: String,
    identity: Option<super::git_ui::GitIdentity>,
) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let paths = repo_paths(&root_str)?.ok_or_else(|| AppError::c("git.notRepo"))?;
    let op = reviewed_operation(&root_path, &expected_staged)?
        .ok_or_else(|| AppError::c("git.noOperation"))?;
    let hooks = if suppress_history_hooks(&op.kind) {
        Some(GitHooksDisabled::new()?)
    } else {
        None
    };

    if let Some(text) = message.as_ref().filter(|m| !m.trim().is_empty()) {
        write_pending_message(&paths.gitdir, &op.kind, text.trim());
    }

    let args: Vec<&str> = match op.kind.as_str() {
        // merge has no --continue; commit picks up MERGE_MSG (already written back)
        "merge" => vec!["commit", "--no-edit"],
        "cherry-pick" => vec!["cherry-pick", "--continue"],
        "revert" => vec!["revert", "--continue"],
        "rebase" => vec!["rebase", "--continue"],
        "am" => vec!["am", "--continue"],
        other => {
            return Err(AppError::p(
                "git.unsupportedContinue",
                [("operation", other.to_string())],
            ))
        }
    };

    let mut owned: Vec<String> = Vec::new();
    if let Some(identity) = identity {
        super::git_ui::validate_identity(&identity)?;
        owned.extend([
            "-c".into(),
            format!("user.name={}", identity.name),
            "-c".into(),
            format!("user.email={}", identity.email),
        ]);
    }
    owned.extend(args.into_iter().map(str::to_owned));
    let mut command = git_cmd(&root_str);
    if let Some(hooks) = &hooks {
        hooks.configure(&mut command);
    }
    if op.kind == "rebase" {
        super::git_graph_actions::configure_rebase_editor(&mut command, &paths.gitdir)?;
    }
    command.args(&owned);
    let result = super::git_graph::run_command_timeout(
        &mut command,
        &root_str,
        &owned,
        64 * 1024,
        None,
        None,
        120,
    );
    super::git_graph_actions::cleanup_rebase_plan(&paths.gitdir);
    let text = String::from_utf8_lossy(&result?).into_owned();
    Ok(text.trim().to_string())
}

#[tauri::command(async)]
pub fn git_abort(state: State<'_, AppState>, root: String) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let paths = repo_paths(&root_str)?.ok_or_else(|| AppError::c("git.notRepo"))?;
    let op = detect_operation(&paths.gitdir).ok_or_else(|| AppError::c("git.noOperation"))?;
    let args = [op.kind.as_str(), "--abort"];
    let (ok, text) = if suppress_history_hooks(&op.kind) {
        run_with_timeout_and_hooks_disabled(&root_str, &args, Duration::from_secs(120))?
    } else {
        run_with_timeout(&root_str, &args, Duration::from_secs(120))?
    };
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    super::git_graph_actions::cleanup_rebase_plan(&paths.gitdir);
    Ok(text.trim().to_string())
}

#[tauri::command(async)]
pub fn git_skip(state: State<'_, AppState>, root: String) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let paths = repo_paths(&root_str)?.ok_or_else(|| AppError::c("git.notRepo"))?;
    let op = detect_operation(&paths.gitdir).ok_or_else(|| AppError::c("git.noOperation"))?;
    if !op.can_skip {
        return Err(AppError::c("git.mergeCannotSkip"));
    }
    let args = [op.kind.as_str(), "--skip"];
    let (ok, text) = if suppress_history_hooks(&op.kind) {
        run_with_timeout_and_hooks_disabled(&root_str, &args, Duration::from_secs(120))?
    } else {
        run_with_timeout(&root_str, &args, Duration::from_secs(120))?
    };
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    super::git_graph_actions::cleanup_rebase_plan(&paths.gitdir);
    Ok(text.trim().to_string())
}

/// Regenerate conflict markers from the index: restore a file the user mangled back into
/// <<<<<<< / ======= / >>>>>>> form
#[tauri::command(async)]
pub fn git_conflict_reset(state: State<'_, AppState>, root: String, rel: String) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    let root_str = root_path.to_string_lossy().to_string();
    let abs = crate::state::resolve_in_root(&root_path, &rel)?;
    crate::state::assert_inside(&root_path, &abs)?;
    let (ok, text) = run_text(&root_str, &["checkout", "--merge", "--", &rel])?;
    if !ok {
        return Err(AppError::new(text.trim().to_string()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn branch_payload_keeps_full_commit_ids() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base\n");
        let sha = repo.commit("base");
        let branches = super::read_branches(repo.path()).unwrap();
        assert_eq!(branches.current, "main");
        assert_eq!(branches.branches[0].sha, sha);
        assert_eq!(branches.branches[0].sha.len(), 40);
    }

    #[test]
    fn branch_payload_includes_ahead_and_behind_counts() {
        let local = super::super::git_test_repo::TestRepo::new();
        let remote = super::super::git_test_repo::TestRepo::new();
        remote.git(&["config", "core.bare", "true"]);
        local.write("base", "base");
        local.commit("base");
        local.git(&["remote", "add", "origin", remote.root.join(".git").to_str().unwrap()]);
        local.git(&["push", "-u", "origin", "main"]);
        local.write("local-only", "ahead");
        local.commit("local ahead");

        let peer = super::super::git_test_repo::TestRepo::new();
        peer.git(&["remote", "add", "origin", remote.root.join(".git").to_str().unwrap()]);
        peer.git(&["fetch", "origin"]);
        peer.git(&["reset", "--hard", "origin/main"]);
        peer.write("remote-only", "behind");
        peer.commit("remote behind");
        peer.git(&["push", "origin", "main"]);
        local.git(&["fetch", "origin"]);

        let branches = super::read_branches(local.path()).unwrap();
        let main = branches.branches.iter().find(|branch| branch.name == "main").unwrap();
        assert_eq!((main.ahead, main.behind), (1, 1));
    }

    #[test]
    fn branch_payload_derives_detached_head_from_the_ref_scan() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base\n");
        let sha = repo.commit("base");
        repo.git(&["checkout", "-q", "--detach", sha.as_str()]);
        let branches = super::read_branches(repo.path()).unwrap();
        assert!(branches.detached);
        assert_eq!(branches.current, "");
        assert!(branches.branches.iter().all(|branch| !branch.current));
        assert_eq!(
            branches.branches.iter().find(|branch| branch.name == "main").unwrap().sha,
            sha
        );
    }

    #[test]
    fn diff_marks_skip_ignored_files_but_keep_new_and_tracked_changes() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write(".gitignore", "*.json\n!new.json\n");
        repo.write("local.json", "local\n");
        repo.write("new.json", "new\n");
        for against_head in [false, true] {
            let diff = super::read_diff_full_with_base(&repo.root, "local.json", false, against_head)
                .unwrap();
            assert!(diff.patch.is_empty());
        }
        let new = super::read_diff_full(&repo.root, "new.json", false).unwrap();
        assert!(new.patch.contains("+new"));

        repo.git(&["add", "-f", "local.json"]);
        let staged = super::read_diff_full(&repo.root, "local.json", true).unwrap();
        assert!(staged.patch.contains("+local"));
        repo.write("local.json", "edited\n");
        let edited = super::read_diff_full(&repo.root, "local.json", false).unwrap();
        assert!(edited.patch.contains("-local") && edited.patch.contains("+edited"));
    }

    #[test]
    fn working_graph_diff_includes_staged_and_unstaged_changes_and_unborn_files() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base\n");
        repo.commit("base");
        repo.write("a", "staged\n");
        repo.git(&["add", "a"]);
        let diff = super::read_diff_full_with_base(&repo.root, "a", false, true).unwrap();
        assert!(diff.patch.contains("-base") && diff.patch.contains("+staged"));
        repo.write("a", "working\n");
        let diff = super::read_diff_full_with_base(&repo.root, "a", false, true).unwrap();
        assert!(diff.patch.contains("-base") && diff.patch.contains("+working"));
        let unborn = super::super::git_test_repo::TestRepo::new();
        unborn.write("a", "new\n");
        unborn.git(&["add", "a"]);
        assert!(
            super::read_diff_full_with_base(&unborn.root, "a", false, true)
                .unwrap()
                .patch
                .contains("+new")
        );
    }

    #[test]
    fn submodule_preflight_rejects_dirty_modules_and_enables_push_check() {
        let parent = super::super::git_test_repo::TestRepo::new();
        let child = super::super::git_test_repo::TestRepo::new();
        child.write("a", "base");
        child.commit("base");
        parent.write("base", "base");
        parent.commit("base");
        parent.git(&[
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "add",
            child.path(),
            "module",
        ]);
        parent.commit("module");
        assert!(super::check_submodule_worktrees(parent.path()).is_ok());
        std::fs::write(parent.root.join("module/a"), "changed").unwrap();
        assert_eq!(
            super::check_submodule_worktrees(parent.path())
                .unwrap_err()
                .code,
            "git.submoduleChanges"
        );
        parent.git(&["config", "tide.checkSubmodules", "true"]);
        assert_eq!(
            super::submodule_push_prefix(parent.path()).unwrap(),
            ["-c", "push.recurseSubmodules=check"]
        );
        parent.git(&["config", "tide.checkSubmodules", "false"]);
        assert!(super::submodule_push_prefix(parent.path())
            .unwrap()
            .is_empty());
    }
    use super::{
        apply_discard_change, commit_is_merge, discard_changes, discard_changes_with,
        discard_paths, git_cmd, local_repo_paths, parse_file_diff, parse_hunk_header, read_status,
        repo_paths, reset_all, revert_turn, run_bytes_with_timeout, run_text, stash_count,
        stash_pop, stash_push, truncate_patch, turn_changes, turn_snapshot, undo_commit,
        TurnRevertTarget, TurnSnapshot,
    };
    use std::io::Write;
    use std::path::PathBuf;
    use std::process::Stdio;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static NEXT_REPO: AtomicU64 = AtomicU64::new(0);

    struct TestRepo {
        root: PathBuf,
    }

    impl TestRepo {
        fn new() -> Self {
            let timestamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let ordinal = NEXT_REPO.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "tide-git-discard-{}-{timestamp}-{ordinal}",
                std::process::id(),
            ));
            std::fs::create_dir_all(&root).unwrap();
            let repo = Self {
                root: crate::paths::canon(&root).unwrap(),
            };
            repo.git(&["init", "-q"]);
            repo.git(&["config", "user.name", "Tide tests"]);
            repo.git(&["config", "user.email", "tests@example.invalid"]);
            repo.git(&["config", "core.autocrlf", "false"]);
            repo.git(&["config", "core.hooksPath", ".git/no-hooks"]);
            repo
        }

        fn git(&self, args: &[&str]) -> String {
            let (ok, text) = run_text(self.root.to_str().unwrap(), args).unwrap();
            assert!(ok, "git {args:?}: {text}");
            text
        }

        fn write(&self, rel: &str, content: &str) {
            std::fs::write(self.root.join(rel), content).unwrap();
        }

        fn read(&self, rel: &str) -> String {
            std::fs::read_to_string(self.root.join(rel)).unwrap()
        }

        fn commit(&self) {
            self.commit_with("baseline");
        }

        fn commit_with(&self, message: &str) {
            self.git(&["add", "--all"]);
            self.git(&["-c", "commit.gpgsign=false", "commit", "-qm", message]);
        }

        fn path(&self) -> &str {
            self.root.to_str().unwrap()
        }

        fn discard(&self, paths: &[&str], from_index: bool) -> crate::error::AppResult<()> {
            let paths = paths
                .iter()
                .map(|path| (*path).to_string())
                .collect::<Vec<_>>();
            discard_paths(&self.root, &paths, from_index)
        }
    }

    impl Drop for TestRepo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn project_identity_reads_repository_includes_and_preserves_config() {
        let repo = TestRepo::new();
        repo.git(&["config", "--unset", "user.name"]);
        repo.git(&["config", "--unset", "user.email"]);
        repo.write(
            ".git/identity",
            "[user]\n name = Included user\n email = included@example.invalid\n",
        );
        repo.git(&["config", "include.path", "identity"]);
        let before = repo.read(".git/config");
        let info = super::super::git_ui::read_identity(repo.path()).unwrap();
        assert_eq!(info.effective.name, "Included user");
        assert_eq!(info.effective.email, "included@example.invalid");
        assert!(!info.use_global);
        assert_eq!(repo.read(".git/config"), before);

        repo.write(".git/identity", "[user]\n name = First\n name = Last\n email =\n");
        let override_info = super::super::git_ui::read_identity(repo.path()).unwrap();
        assert_eq!(override_info.effective.name, "Last");
        assert!(override_info.effective.email.is_empty());
        assert!(!override_info.use_global);
    }
    #[test]
    fn project_preferences_preserve_git_modes_and_ignore_other_apps_config() {
        let repo = TestRepo::new();
        repo.write(".git/sourcetreeconfig", "[core]\nautorefresh = true\nautorefreshremotes = false\ndisablerecursiveoperations = true\n");
        repo.git(&["config", "merge.log", "25"]);
        repo.git(&["config", "merge.ff", "only"]);
        repo.git(&["config", "pull.rebase", "merges"]);
        let before = repo.read(".git/config");
        let preferences = super::super::git_config::load_project(repo.path()).unwrap();
        assert!(preferences.merge_log && preferences.pull_rebase);
        assert!(!preferences.merge_no_ff && !preferences.auto_refresh);
        assert!(preferences.background_fetch);
        assert!(!preferences.disable_submodule_recursion);
        assert_eq!(repo.read(".git/config"), before);
        repo.git(&["config", "--local", "tide.autoRefresh", "true"]);
        assert!(
            super::super::git_config::load_project(repo.path())
                .unwrap()
                .auto_refresh
        );
        for key in [
            "tide.mergeAutoCommit",
            "merge.log",
            "pull.rebase",
            "tide.backgroundFetch",
        ] {
            repo.git(&["config", "--local", key, "false"]);
        }
        let disabled = super::super::git_config::load_project(repo.path()).unwrap();
        assert!(!disabled.merge_auto_commit && !disabled.merge_log && !disabled.pull_rebase);
        assert!(!disabled.background_fetch);
    }
    #[test]
    fn literal_stage_and_unstage_do_not_expand_metacharacters() {
        let repo = TestRepo::new();
        repo.write("baseline", "base");
        repo.commit();
        repo.write("[ab].txt", "literal");
        repo.write("a.txt", "other");
        super::stage_paths(&repo.root, &["[ab].txt".into()]).unwrap();
        assert_eq!(
            repo.git(&["diff", "--cached", "--name-only"]).trim(),
            "[ab].txt"
        );
        super::unstage_paths(&repo.root, &["[ab].txt".into()]).unwrap();
        assert!(repo.git(&["diff", "--cached", "--name-only"]).is_empty());
    }

    #[test]
    fn unstage_on_an_unborn_branch_keeps_other_entries_and_the_worktree() {
        let repo = TestRepo::new();
        repo.write("[ab].txt", "literal");
        repo.write("a.txt", "other");
        repo.git(&["add", "--all"]);
        super::unstage_paths(&repo.root, &["[ab].txt".into()]).unwrap();
        assert_eq!(repo.git(&["ls-files"]).trim(), "a.txt");
        assert_eq!(repo.read("[ab].txt"), "literal");
    }

    #[test]
    fn unstage_keeps_the_original_restore_error_and_index_when_head_exists() {
        let repo = TestRepo::new();
        repo.write("a", "base");
        repo.commit();
        repo.write("a", "staged");
        repo.git(&["add", "a"]);
        repo.write(".git/index.lock", "busy");
        let (ok, original) = run_text(
            repo.path(),
            &["--literal-pathspecs", "restore", "--staged", "--", "a"],
        ).unwrap();
        assert!(!ok);
        let error = super::unstage_paths(&repo.root, &["a".into()]).unwrap_err();
        assert_eq!(error.params["message"], original.trim());
        assert_eq!(repo.git(&["show", ":a"]), "staged");
    }

    #[cfg(unix)]
    #[test]
    fn batch_remove_unlinks_a_symlink_without_touching_its_outside_target() {
        let repo = TestRepo::new();
        let outside = TestRepo::new();
        outside.write("target", "keep");
        std::os::unix::fs::symlink(outside.root.join("target"), repo.root.join("link")).unwrap();
        assert_eq!(
            super::remove_source_files(&repo.root, &["link".into()])
                .unwrap()
                .deleted,
            vec!["link"]
        );
        assert_eq!(outside.read("target"), "keep");
    }
    #[test]
    fn batch_remove_preflights_all_targets_and_preserves_the_index() {
        let repo = TestRepo::new();
        repo.write("a", "base");
        repo.write("b", "base");
        repo.commit();
        repo.write("a", "stage");
        repo.git(&["add", "a"]);
        repo.write("a", "worktree");
        assert!(
            super::remove_source_files(&repo.root, &["a".into(), "../outside".into()]).is_err()
        );
        assert_eq!(repo.read("a"), "worktree");
        let index = repo.git(&["show", ":a"]);
        let result = super::remove_source_files(&repo.root, &["a".into()]).unwrap();
        assert_eq!(result.deleted, vec!["a"]);
        assert!(!repo.root.join("a").exists());
        assert_eq!(repo.git(&["show", ":a"]), index);
    }
    #[test]
    fn ignored_names_are_literal_and_existing_rules_are_preserved() {
        let repo = TestRepo::new();
        repo.write(".gitignore", "# keep\r\nexisting\r\n");
        repo.commit();
        repo.write("[ab] space.txt", "file");
        repo.write("a space.txt", "other");
        super::ignore_source_files(&repo.root, &["[ab] space.txt".into()]).unwrap();
        assert!(repo
            .read(".gitignore")
            .starts_with("# keep\r\nexisting\r\n"));
        assert!(
            run_text(repo.path(), &["check-ignore", "--", "[ab] space.txt"])
                .unwrap()
                .0
        );
        assert!(
            !run_text(repo.path(), &["check-ignore", "--", "a space.txt"])
                .unwrap()
                .0
        );
        assert!(super::ignore_source_files(&repo.root, &[".gitignore".into()]).is_err());
        assert!(super::ignore_pattern("line\nbreak").is_err());
    }
    #[test]
    fn selected_stash_pop_applies_an_older_entry_and_keeps_newer_entry() {
        let repo = TestRepo::new();
        repo.write("a", "base");
        repo.commit();
        repo.write("a", "older");
        repo.git(&["stash", "push", "-m", "older"]);
        let older = repo.git(&["rev-parse", "stash@{0}"]).trim().to_owned();
        repo.write("a", "newer");
        repo.git(&["stash", "push", "-m", "newer"]);
        let newer = repo.git(&["rev-parse", "stash@{0}"]).trim().to_owned();
        super::stash_pop_selected(&repo.root, &older).unwrap();
        assert_eq!(repo.read("a"), "older");
        assert_eq!(repo.git(&["rev-parse", "stash@{0}"]).trim(), newer);
        assert_eq!(stash_count(&repo.root).unwrap(), 1);
        assert!(super::stash_pop_selected(&repo.root, &older).is_err());
    }
    #[test]
    fn selected_stash_conflicts_do_not_drop_the_entry() {
        let repo = TestRepo::new();
        repo.write("a", "base\n");
        repo.commit();
        repo.write("a", "stash\n");
        repo.git(&["stash", "push", "-m", "conflict"]);
        let sha = repo.git(&["rev-parse", "stash@{0}"]).trim().to_owned();
        repo.write("a", "committed\n");
        repo.commit();
        assert!(super::stash_pop_selected(&repo.root, &sha).is_err());
        assert_eq!(stash_count(&repo.root).unwrap(), 1);
        assert!(repo.read("a").contains("<<<<<<<"));
    }
    #[test]
    fn temporary_commit_identity_and_amend_never_change_git_config() {
        let repo = TestRepo::new();
        repo.git(&["config", "commit.gpgsign", "false"]);
        repo.write("a", "base");
        repo.commit();
        let before = repo.read(".git/config");
        let options = super::super::git_ui::GitCommitOptions {
            amend: true,
            reset_author: true,
            identity: Some(super::super::git_ui::GitIdentity {
                name: "Temporary".into(),
                email: "temp@example.invalid".into(),
            }),
            ..Default::default()
        };
        super::commit_with_options(&repo.root, "amended", &options).unwrap();
        assert_eq!(
            repo.git(&["log", "-1", "--format=%an <%ae>"]).trim(),
            "Temporary <temp@example.invalid>"
        );
        assert_eq!(repo.git(&["log", "-1", "--format=%s"]).trim(), "amended");
        assert_eq!(repo.read(".git/config"), before);
    }
    #[cfg(unix)]
    #[test]
    fn commit_hooks_run_unless_explicitly_bypassed() {
        use std::os::unix::fs::PermissionsExt;
        let repo = TestRepo::new();
        repo.git(&["config", "commit.gpgsign", "false"]);
        repo.write("a", "base");
        repo.commit();
        let hooks = repo.root.join(".git/no-hooks");
        std::fs::create_dir_all(&hooks).unwrap();
        let hook = hooks.join("pre-commit");
        std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        repo.write("a", "changed");
        repo.git(&["add", "a"]);
        assert!(super::commit_with_options(&repo.root, "blocked", &Default::default()).is_err());
        let options = super::super::git_ui::GitCommitOptions {
            skip_hooks: true,
            ..Default::default()
        };
        super::commit_with_options(&repo.root, "allowed", &options).unwrap();
    }
    #[test]
    fn branch_delete_protects_current_and_requires_force_for_unmerged_commits() {
        use super::super::git_ui::{delete_branch, BranchTarget};
        let repo = TestRepo::new();
        repo.write("a", "base");
        repo.commit();
        let current = repo.git(&["branch", "--show-current"]).trim().to_owned();
        assert_eq!(
            delete_branch(
                repo.path(),
                &BranchTarget {
                    name: current.clone(),
                    kind: "local".into()
                },
                false,
                true
            )
            .unwrap_err()
            .code,
            "git.currentBranchCannotDelete"
        );
        repo.git(&["checkout", "-qb", "side"]);
        repo.write("a", "side");
        repo.commit();
        repo.git(&["checkout", "-q", &current]);
        let side = BranchTarget {
            name: "side".into(),
            kind: "local".into(),
        };
        assert!(delete_branch(repo.path(), &side, false, false).is_err());
        assert!(
            delete_branch(repo.path(), &side, false, true)
                .unwrap()
                .local_deleted
        );
    }
    #[test]
    fn force_push_lease_rejects_remote_updates_not_yet_fetched() {
        let repo = TestRepo::new();
        let remote = TestRepo::new();
        remote.git(&["config", "receive.denyCurrentBranch", "ignore"]);
        repo.write("a", "base");
        repo.commit();
        repo.git(&["remote", "add", "origin", remote.path()]);
        let current = repo.git(&["branch", "--show-current"]).trim().to_owned();
        repo.git(&["push", "-u", "origin", &current]);
        remote.git(&["checkout", "-q", &current]);
        remote.write("remote", "new");
        remote.commit();
        let expected = remote.git(&["rev-parse", "HEAD"]);
        assert!(super::super::git_ui::force_push(repo.path()).is_err());
        assert_eq!(remote.git(&["rev-parse", "HEAD"]), expected);
    }
    #[test]
    fn remote_rename_updates_only_the_selected_ref_atomically() {
        use super::super::git_ui::{rename_branch, BranchTarget};
        let repo = TestRepo::new();
        let remote = TestRepo::new();
        remote.git(&["config", "receive.denyDeleteCurrent", "ignore"]);
        remote.git(&["config", "receive.denyCurrentBranch", "ignore"]);
        repo.write("a", "base");
        repo.commit();
        repo.git(&["remote", "add", "origin", remote.path()]);
        repo.git(&["push", "origin", "HEAD:refs/heads/old"]);
        repo.git(&["fetch", "origin"]);
        rename_branch(
            repo.path(),
            &BranchTarget {
                name: "origin/old".into(),
                kind: "remote".into(),
            },
            "new",
        )
        .unwrap();
        assert!(
            run_text(remote.path(), &["show-ref", "--verify", "refs/heads/new"])
                .unwrap()
                .0
        );
        assert!(
            !run_text(remote.path(), &["show-ref", "--verify", "refs/heads/old"])
                .unwrap()
                .0
        );
    }
    #[test]
    fn local_repo_paths_handles_git_directory_and_gitdir_file() {
        let repo = TestRepo::new();
        let root = repo.root.to_str().unwrap();
        let paths = local_repo_paths(root).unwrap();
        assert_eq!(paths.toplevel, root);
        assert_eq!(paths.gitdir, repo.root.join(".git"));

        std::fs::remove_dir_all(repo.root.join(".git")).unwrap();
        let gitdir = repo.root.join("actual-git-dir");
        std::fs::create_dir(&gitdir).unwrap();
        std::fs::write(repo.root.join(".git"), "gitdir: actual-git-dir\n").unwrap();
        let linked = local_repo_paths(root).unwrap();
        assert_eq!(linked.gitdir, gitdir);
    }

    #[test]
    fn repo_paths_falls_back_for_a_workspace_subdirectory() {
        let repo = TestRepo::new();
        let subdir = repo.root.join("nested");
        std::fs::create_dir(&subdir).unwrap();
        assert!(local_repo_paths(subdir.to_str().unwrap()).is_none());
        let paths = repo_paths(subdir.to_str().unwrap()).unwrap().unwrap();
        assert_eq!(PathBuf::from(paths.toplevel), repo.root);
    }

    #[test]
    fn filtered_commit_tracks_renames_and_rejects_restaging_outside_the_workspace() {
        let repo = TestRepo::new();
        let root = repo.root.join("app");
        std::fs::create_dir(&root).unwrap();
        repo.git(&["config", "status.renames", "true"]);
        repo.git(&["config", "commit.gpgsign", "false"]);
        repo.write("app/old name", "move me\n");
        repo.write("other", "base\n");
        repo.commit();
        repo.git(&["mv", "app/old name", "app/new name"]);
        repo.write("other", "first\n");
        repo.git(&["add", "other"]);
        let status = super::read_status(&root).unwrap();
        assert_eq!(status.staged.len(), 1);
        assert_eq!(status.staged[0].path, "new name");
        assert_eq!(status.staged[0].old_path.as_deref(), Some("old name"));
        assert_eq!(status.staged_outside_root, 1);
        repo.write("other", "unstaged edit\n");
        assert_eq!(super::read_status(&root).unwrap().staged_fingerprint, status.staged_fingerprint);
        let mut options = super::super::git_ui::GitCommitOptions {
            expected_staged: Some(status.staged_fingerprint),
            ..Default::default()
        };
        repo.write("other", "second version\n");
        repo.git(&["add", "other"]);
        let error = super::commit_with_options(&root, "stale", &options).unwrap_err();
        assert_eq!(error.code, "git.stagedChanged");
        assert_eq!(repo.git(&["show", "HEAD:other"]), "base\n");
        options.expected_staged = Some(super::read_status(&root).unwrap().staged_fingerprint);
        super::commit_with_options(&root, "confirmed", &options).unwrap();
        assert_eq!(repo.git(&["show", "HEAD:other"]), "second version\n");
    }

    #[test]
    fn continuing_requires_the_reviewed_operation_message_and_index() {
        let repo = TestRepo::new();
        repo.write("a.txt", "base\n");
        repo.commit();
        let head = repo.git(&["rev-parse", "HEAD"]);
        repo.write(".git/MERGE_HEAD", &head);
        repo.write(".git/MERGE_MSG", "Merge feature\n");
        let fingerprint = read_status(&repo.root).unwrap().staged_fingerprint;
        let reviewed = || super::reviewed_operation(&repo.root, &fingerprint);
        assert_eq!(reviewed().unwrap().unwrap().kind, "merge");
        repo.write(".git/MERGE_MSG", "Merge other\n");
        assert_eq!(reviewed().err().unwrap().code, "git.stagedChanged");
        repo.write(".git/MERGE_MSG", "Merge feature\n");
        repo.write("a.txt", "changed\n");
        repo.git(&["add", "a.txt"]);
        assert_eq!(reviewed().err().unwrap().code, "git.stagedChanged");
    }

    #[test]
    fn incoming_rename_counts_the_hidden_deletion_without_exposing_its_path() {
        let repo = TestRepo::new();
        let root = repo.root.join("app");
        std::fs::create_dir(&root).unwrap();
        repo.git(&["config", "status.renames", "true"]);
        repo.write("outside.txt", "incoming\n");
        repo.commit();
        repo.git(&["mv", "outside.txt", "app/inside.txt"]);
        let status = read_status(&root).unwrap();
        assert_eq!(status.staged.len(), 1);
        assert_eq!(status.staged[0].status, "R");
        assert_eq!(status.staged[0].path, "inside.txt");
        assert_eq!(status.staged[0].old_path, None);
        assert_eq!(status.staged_outside_root, 1);
        let full = read_status(&repo.root).unwrap();
        assert_eq!(full.staged_outside_root, 0);
        assert_eq!(full.staged[0].old_path.as_deref(), Some("outside.txt"));
    }

    #[test]
    fn undo_commit_returns_message_and_fresh_status() {
        let repo = TestRepo::new();
        repo.write("a.txt", "one\n");
        repo.commit();
        repo.write("a.txt", "two\n");
        repo.commit();

        let result = undo_commit(&repo.root).unwrap();
        assert_eq!(result.message, "baseline");
        let status = result.status.expect("post-reset status");
        assert_eq!(status.staged.len(), 1);
        assert_eq!(status.staged[0].path, "a.txt");
        assert_eq!(repo.read("a.txt"), "two\n");
    }

    #[test]
    fn stash_push_and_pop_round_trip() {
        let repo = TestRepo::new();
        repo.write("a.txt", "head\n");
        repo.commit();
        repo.write("a.txt", "work\n");

        assert_eq!(stash_count(&repo.root).unwrap(), 0);
        stash_push(&repo.root).unwrap();
        assert_eq!(repo.read("a.txt"), "head\n");
        assert_eq!(stash_count(&repo.root).unwrap(), 1);

        stash_pop(&repo.root).unwrap();
        assert_eq!(repo.read("a.txt"), "work\n");
        assert_eq!(stash_count(&repo.root).unwrap(), 0);
    }

    #[test]
    fn reset_all_clears_staged_and_unstaged_but_keeps_untracked() {
        let repo = TestRepo::new();
        for path in ["staged.txt", "unstaged.txt"] {
            repo.write(path, "head\n");
        }
        repo.commit();

        repo.write("staged.txt", "staged work\n");
        repo.write("unstaged.txt", "unstaged work\n");
        repo.git(&["add", "staged.txt"]);
        repo.write("untracked.txt", "keep me\n");

        reset_all(&repo.root).unwrap();

        assert_eq!(repo.read("staged.txt"), "head\n");
        assert_eq!(repo.read("unstaged.txt"), "head\n");
        assert_eq!(repo.read("untracked.txt"), "keep me\n");
        let status = read_status(&repo.root).unwrap();
        assert!(status.staged.is_empty());
        assert!(status.changes.is_empty());
        assert_eq!(status.untracked.len(), 1);
    }

    #[test]
    fn reset_all_rejects_during_an_operation() {
        let repo = TestRepo::new();
        repo.write("a.txt", "head\n");
        repo.commit();
        std::fs::write(repo.root.join(".git/MERGE_HEAD"), "deadbeef\n").unwrap();

        let error = reset_all(&repo.root).unwrap_err();
        assert_eq!(error.code, "git.mergeInProgress");
    }

    #[test]
    fn discard_from_index_preserves_staged_untracked_and_other_files() {
        let repo = TestRepo::new();
        for path in ["first.txt", "second.txt", "untouched.txt"] {
            repo.write(path, "head\n");
        }
        repo.commit();
        repo.write("first.txt", "staged\n");
        repo.git(&["add", "--", "first.txt"]);
        let index = repo.git(&["ls-files", "--stage", "-z"]);
        repo.write("first.txt", "unstaged\n");
        repo.write("second.txt", "unstaged\n");
        repo.write("untouched.txt", "keep\n");
        repo.write("new.txt", "untracked\n");
        let other = TestRepo::new();
        other.write("first.txt", "other repo\n");

        repo.discard(&["first.txt", "second.txt"], true).unwrap();

        assert_eq!(repo.read("first.txt"), "staged\n");
        assert_eq!(repo.read("second.txt"), "head\n");
        assert_eq!(repo.read("untouched.txt"), "keep\n");
        assert_eq!(repo.read("new.txt"), "untracked\n");
        assert_eq!(other.read("first.txt"), "other repo\n");
        assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), index);
        repo.discard(&["first.txt", "second.txt"], true).unwrap();
        assert_eq!(repo.read("first.txt"), "staged\n");
    }

    #[test]
    fn discard_from_index_restores_deleted_files_and_staged_additions_without_head() {
        let repo = TestRepo::new();
        repo.write("new.txt", "staged addition\n");
        repo.git(&["add", "--", "new.txt"]);
        std::fs::remove_file(repo.root.join("new.txt")).unwrap();
        repo.discard(&["new.txt"], true).unwrap();
        assert_eq!(repo.read("new.txt"), "staged addition\n");
        repo.commit();
        std::fs::remove_file(repo.root.join("new.txt")).unwrap();
        repo.discard(&["new.txt"], true).unwrap();
        assert_eq!(repo.read("new.txt"), "staged addition\n");
    }

    #[test]
    fn discard_treats_special_paths_literally() {
        let repo = TestRepo::new();
        let paths = ["[literal].txt", "--space 'é'.txt"];
        for path in paths.iter().copied().chain(["l.txt"]) {
            repo.write(path, "head\n");
        }
        repo.commit();
        for path in paths.iter().copied().chain(["l.txt"]) {
            repo.write(path, "modified\n");
        }
        repo.discard(&paths, true).unwrap();
        for path in paths {
            assert_eq!(repo.read(path), "head\n");
        }
        assert_eq!(repo.read("l.txt"), "modified\n");
    }

    #[cfg(unix)]
    #[test]
    fn discard_handles_pathspec_magic_and_newlines_in_names() {
        let repo = TestRepo::new();
        let paths = [":(glob)*.txt", "line\nbreak.txt"];
        for path in paths.iter().copied().chain(["other.txt"]) {
            repo.write(path, "head\n");
        }
        repo.commit();
        for path in paths.iter().copied().chain(["other.txt"]) {
            repo.write(path, "modified\n");
        }
        repo.discard(&paths, true).unwrap();
        for path in paths {
            assert_eq!(repo.read(path), "head\n");
        }
        assert_eq!(repo.read("other.txt"), "modified\n");
    }

    #[test]
    fn discard_from_index_rejects_untracked_files_before_restoring_anything() {
        let repo = TestRepo::new();
        repo.write("tracked.txt", "head\n");
        repo.commit();
        repo.write("tracked.txt", "modified\n");
        repo.write("new.txt", "keep\n");
        let error = repo.discard(&["tracked.txt", "new.txt"], true).unwrap_err();
        assert_eq!(error.code, "git.notTracked");
        assert_eq!(repo.read("tracked.txt"), "modified\n");
        assert_eq!(repo.read("new.txt"), "keep\n");
    }

    #[test]
    fn discard_rejects_conflicts_before_restoring_other_files() {
        let repo = TestRepo::new();
        repo.write("conflict.txt", "head\n");
        repo.write("other.txt", "head\n");
        repo.commit();
        let blob = repo.git(&["rev-parse", "HEAD:conflict.txt"]);
        let mut child = git_cmd(repo.root.to_str().unwrap())
            .args(["update-index", "--index-info"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let entries = format!(
            "0 {}\tconflict.txt\n100644 {blob} 1\tconflict.txt\n100644 {blob} 2\tconflict.txt\n100644 {blob} 3\tconflict.txt\n",
            "0".repeat(blob.trim().len()),
            blob = blob.trim(),
        );
        child
            .stdin
            .take()
            .unwrap()
            .write_all(entries.as_bytes())
            .unwrap();
        assert!(child.wait().unwrap().success());
        repo.write("conflict.txt", "<<<<<<< ours\n=======\n>>>>>>> theirs\n");
        repo.write("other.txt", "keep\n");
        let index = repo.git(&["ls-files", "--stage", "-z"]);
        let error = repo
            .discard(&["other.txt", "conflict.txt"], true)
            .unwrap_err();
        assert_eq!(error.code, "git.conflictCannotDiscard");
        assert_eq!(repo.read("other.txt"), "keep\n");
        assert!(repo.read("conflict.txt").starts_with("<<<<<<<"));
        assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), index);
        repo.discard(&["other.txt"], true).unwrap();
        assert_eq!(repo.read("other.txt"), "head\n");
        assert!(repo.read("conflict.txt").starts_with("<<<<<<<"));
        assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), index);
    }

    #[test]
    fn discard_reports_git_probe_and_restore_failures() {
        let repo = TestRepo::new();
        repo.write("new.txt", "staged\n");
        repo.git(&["add", "--", "new.txt"]);
        repo.write("new.txt", "modified\n");
        let error = repo.discard(&["new.txt"], false).unwrap_err();
        assert_eq!(error.code, "message");
        assert!(!error.params["message"].is_empty());
        assert_eq!(repo.read("new.txt"), "modified\n");
        std::fs::write(repo.root.join(".git/index"), b"broken index").unwrap();
        let error = repo.discard(&["new.txt"], true).unwrap_err();
        assert_eq!(error.code, "message");
        assert!(!error.params["message"].is_empty());
        assert_eq!(repo.read("new.txt"), "modified\n");
    }

    #[test]
    fn default_discard_keeps_head_restore_and_untracked_deletion() {
        let repo = TestRepo::new();
        repo.write("tracked.txt", "head\n");
        repo.commit();
        repo.write("tracked.txt", "staged\n");
        repo.git(&["add", "--", "tracked.txt"]);
        repo.write("tracked.txt", "modified\n");
        repo.write("new.txt", "delete\n");
        let index = repo.git(&["ls-files", "--stage", "-z"]);
        repo.discard(&["tracked.txt", "new.txt"], false).unwrap();
        assert_eq!(repo.read("tracked.txt"), "head\n");
        assert!(!repo.root.join("new.txt").exists());
        assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), index);
    }

    #[test]
    fn discard_from_index_reports_restore_failure_without_removing_untracked_contents() {
        let repo = TestRepo::new();
        repo.write("tracked.txt", "head\n");
        repo.write("other.txt", "head\n");
        repo.commit();
        repo.write("other.txt", "modified\n");
        std::fs::remove_file(repo.root.join("tracked.txt")).unwrap();
        std::fs::create_dir(repo.root.join("tracked.txt")).unwrap();
        repo.write("tracked.txt/untracked.txt", "keep\n");
        let index = repo.git(&["ls-files", "--stage", "-z"]);
        for from_index in [true, false] {
            let error = repo
                .discard(&["other.txt", "tracked.txt"], from_index)
                .unwrap_err();
            assert_eq!(error.code, "git.discardDirectory");
            assert_eq!(error.params["path"], "tracked.txt");
            assert_eq!(repo.read("other.txt"), "modified\n");
            assert_eq!(repo.read("tracked.txt/untracked.txt"), "keep\n");
            assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), index);
        }
    }

    fn names(paths: &[&str]) -> Vec<String> {
        paths.iter().map(|path| (*path).to_string()).collect()
    }

    #[test]
    fn bulk_discard_restores_index_and_deletes_only_listed_untracked_files() {
        let repo = TestRepo::new();
        repo.write("tracked", "head");
        repo.commit();
        repo.write("tracked", "staged");
        repo.git(&["add", "tracked"]);
        repo.write("tracked", "worktree");
        repo.write("new", "delete");
        repo.write("other", "keep");
        let index = repo.git(&["ls-files", "--stage", "-z"]);
        let result = discard_changes(&repo.root, &names(&["tracked"]), &names(&["new"])).unwrap();
        assert!(result.error.is_none());
        assert_eq!(result.restored, names(&["tracked"]));
        assert_eq!(result.deleted, names(&["new"]));
        assert_eq!(repo.read("tracked"), "staged");
        assert!(!repo.root.join("new").exists());
        assert_eq!(repo.read("other"), "keep");
        assert_eq!(repo.git(&["ls-files", "--stage", "-z"]), index);
    }

    #[test]
    fn bulk_discard_untracked_only_and_literal_filenames() {
        let repo = TestRepo::new();
        let files = if cfg!(windows) {
            names(&["space name", "-dash", "[literal]"])
        } else {
            names(&["space name", "-dash", ":[literal]", "line\nbreak"])
        };
        for path in &files {
            repo.write(path, "delete");
        }
        let result = discard_changes(&repo.root, &[], &files).unwrap();
        assert!(result.error.is_none());
        assert!(result.restored.is_empty());
        assert_eq!(result.deleted, files);
        for path in &files {
            assert!(!repo.root.join(path).exists());
        }
    }

    #[test]
    fn bulk_discard_rejects_reclassified_snapshot_before_any_changes() {
        let repo = TestRepo::new();
        repo.write("tracked", "base");
        repo.commit();
        repo.write("tracked", "keep");
        repo.write("new", "now staged");
        repo.git(&["add", "new"]);
        let error =
            discard_changes(&repo.root, &names(&["tracked"]), &names(&["new"])).unwrap_err();
        assert_eq!(error.code, "git.discardStatusChanged");
        assert_eq!(repo.read("tracked"), "keep");
        assert_eq!(repo.read("new"), "now staged");
        repo.git(&["rm", "--cached", "tracked"]);
        let error = discard_changes(&repo.root, &names(&["tracked"]), &[]).unwrap_err();
        assert_eq!(error.code, "git.discardStatusChanged");
        assert_eq!(repo.read("tracked"), "keep");
    }

    #[test]
    fn bulk_discard_rejects_directories_and_unsafe_paths_before_mutation() {
        let repo = TestRepo::new();
        repo.write("tracked", "base");
        repo.write("placeholder", "base");
        repo.commit();
        repo.write("tracked", "keep");
        std::fs::remove_file(repo.root.join("placeholder")).unwrap();
        std::fs::create_dir(repo.root.join("placeholder")).unwrap();
        repo.write("placeholder/child", "keep");
        let error =
            discard_changes(&repo.root, &names(&["tracked", "placeholder"]), &[]).unwrap_err();
        assert_eq!(error.code, "git.discardDirectory");
        for path in ["placeholder", "../outside", repo.root.to_str().unwrap()] {
            assert!(discard_changes(&repo.root, &names(&["tracked"]), &names(&[path])).is_err());
            assert_eq!(repo.read("tracked"), "keep");
            assert_eq!(repo.read("placeholder/child"), "keep");
        }
    }

    #[test]
    fn bulk_discard_stops_at_first_failure_and_reports_successful_prefix() {
        let repo = TestRepo::new();
        repo.write("tracked", "base");
        repo.commit();
        repo.write("tracked", "restore");
        for path in ["first", "fails", "last"] {
            repo.write(path, "keep");
        }
        let result = discard_changes_with(
            &repo.root,
            &names(&["tracked"]),
            &names(&["first", "fails", "last"]),
            |rel, tracked| {
                // Deterministic external change after preflight: never delete a directory recursively.
                if rel == "fails" {
                    std::fs::remove_file(repo.root.join(rel)).unwrap();
                    std::fs::create_dir(repo.root.join(rel)).unwrap();
                    repo.write("fails/child", "keep");
                }
                apply_discard_change(&repo.root, rel, tracked)
            },
        )
        .unwrap();
        assert_eq!(result.restored, names(&["tracked"]));
        assert_eq!(result.deleted, names(&["first"]));
        assert_eq!(result.error.unwrap().code, "git.discardDirectory");
        assert_eq!(repo.read("tracked"), "base");
        assert!(!repo.root.join("first").exists());
        assert_eq!(repo.read("fails/child"), "keep");
        assert_eq!(repo.read("last"), "keep");
    }

    #[test]
    fn bulk_discard_rejects_conflicts_before_deleting_untracked_files() {
        let repo = TestRepo::new();
        repo.write("conflict", "base");
        repo.commit();
        let base = repo.git(&["rev-parse", "HEAD"]).trim().to_string();
        repo.git(&["checkout", "-qb", "side"]);
        repo.write("conflict", "side");
        repo.commit();
        repo.git(&["checkout", "-qb", "other", &base]);
        repo.write("conflict", "other");
        repo.commit();
        let (ok, _) = run_text(repo.root.to_str().unwrap(), &["merge", "side"]).unwrap();
        assert!(!ok);
        repo.write("new", "keep");
        let error =
            discard_changes(&repo.root, &names(&["conflict"]), &names(&["new"])).unwrap_err();
        assert_eq!(error.code, "git.conflictCannotDiscard");
        assert_eq!(repo.read("new"), "keep");
    }

    #[cfg(unix)]
    #[test]
    fn bulk_discard_unlinks_symlinks_without_deleting_targets() {
        use std::os::unix::fs::symlink;
        let repo = TestRepo::new();
        repo.write("target", "keep");
        symlink("target", repo.root.join("link")).unwrap();
        symlink("missing", repo.root.join("dangling")).unwrap();
        let result = discard_changes(&repo.root, &[], &names(&["link", "dangling"])).unwrap();
        assert!(result.error.is_none());
        assert_eq!(repo.read("target"), "keep");
        assert!(std::fs::symlink_metadata(repo.root.join("link")).is_err());
        assert!(std::fs::symlink_metadata(repo.root.join("dangling")).is_err());
        symlink(std::env::temp_dir(), repo.root.join("escape")).unwrap();
        assert!(discard_changes(&repo.root, &[], &names(&["escape"])).is_err());
        assert!(std::fs::symlink_metadata(repo.root.join("escape")).is_ok());
    }

    #[test]
    fn bulk_discard_supports_workspace_subdirectories() {
        let repo = TestRepo::new();
        std::fs::create_dir(repo.root.join("sub")).unwrap();
        repo.write("sub/tracked", "base");
        repo.commit();
        repo.write("sub/tracked", "changed");
        repo.write("sub/new", "delete");
        let result = discard_changes(
            &repo.root.join("sub"),
            &names(&["tracked"]),
            &names(&["new"]),
        )
        .unwrap();
        assert!(result.error.is_none());
        assert_eq!(repo.read("sub/tracked"), "base");
        assert!(!repo.root.join("sub/new").exists());
    }

    #[test]
    fn truncate_patch_keeps_complete_lines_and_valid_utf8() {
        let patch = "第一行\n第二行\n第三行\n";
        let cut = truncate_patch(patch, 12);
        assert_eq!(cut, "第一行\n");
        assert!(cut.is_char_boundary(cut.len()));
    }

    #[test]
    fn truncate_patch_leaves_short_input_untouched() {
        let patch = "short\n";
        assert_eq!(truncate_patch(patch, 100), patch);
    }

    fn turn_targets(changes: &super::TurnChanges) -> Vec<TurnRevertTarget> {
        changes
            .files
            .iter()
            .map(|file| TurnRevertTarget {
                path: file.path.clone(),
                old_path: file.old_path.clone(),
                status: file.status.clone(),
            })
            .collect()
    }

    #[test]
    fn turn_snapshot_reports_every_kind_of_change_with_line_counts() {
        let repo = TestRepo::new();
        repo.write("keep.txt", "same\n");
        repo.write("edit.txt", "a\nb\nc\n");
        repo.write("gone.txt", "bye\n");
        repo.write("move.txt", "m\n");
        repo.commit();
        let start = turn_snapshot(&repo.root).expect("baseline");
        repo.write("edit.txt", "a\nB\nc\nd\n");
        repo.write("added.txt", "n1\nn2\n");
        std::fs::remove_file(repo.root.join("gone.txt")).unwrap();
        std::fs::rename(repo.root.join("move.txt"), repo.root.join("moved.txt")).unwrap();
        let end = turn_snapshot(&repo.root).expect("end");
        let changes = turn_changes(&repo.root, &start, &end, None).expect("changes");

        let find = |path: &str| changes.files.iter().find(|file| file.path == path);
        let edit = find("edit.txt").expect("edit");
        assert_eq!(
            (edit.status.as_str(), edit.additions, edit.deletions),
            ("M", 2, 1)
        );
        let added = find("added.txt").expect("added");
        assert_eq!((added.status.as_str(), added.additions), ("A", 2));
        let gone = find("gone.txt").expect("delete");
        assert_eq!((gone.status.as_str(), gone.deletions), ("D", 1));
        let moved = find("moved.txt").expect("rename");
        assert_eq!(moved.status, "R");
        assert_eq!(moved.old_path.as_deref(), Some("move.txt"));
        assert!(find("keep.txt").is_none());
        assert_eq!((changes.additions, changes.deletions), (4, 2));

        let mut owned = std::collections::HashSet::from(["edit.txt".into(), "moved.txt".into()]);
        let scoped = turn_changes(&repo.root, &start, &end, Some(&owned)).unwrap();
        assert_eq!(scoped.files.len(), 1);
        assert_eq!(scoped.files[0].path, "edit.txt");
        assert_eq!((scoped.additions, scoped.deletions), (2, 1));
        owned.insert("move.txt".into());
        let scoped = turn_changes(&repo.root, &start, &end, Some(&owned)).unwrap();
        assert_eq!(scoped.files.len(), 2);
        assert!(!changes.head_changed);
        assert!(!changes.truncated);
    }

    #[test]
    fn turn_diff_uses_only_the_captured_trees_and_literal_workspace_paths() {
        let repo = TestRepo::new();
        let root = repo.root.join("app");
        std::fs::create_dir(&root).unwrap();
        repo.write("app/[a].txt", "original\n");
        repo.write("app/a.txt", "other\n");
        repo.write("outside.txt", "outside\n");
        repo.commit();
        repo.write("app/[a].txt", "dirty before\n");
        let start = turn_snapshot(&root).unwrap();
        repo.write("app/[a].txt", "agent\n");
        repo.write("app/a.txt", "unselected\n");
        repo.write("outside.txt", "external change\n");
        repo.commit();
        let end = turn_snapshot(&root).unwrap();
        let changes = turn_changes(&root, &start, &end, None).unwrap();
        assert_eq!(changes.files.len(), 2);
        let mut files = turn_targets(&changes);
        files.retain(|file| file.path == "[a].txt");
        repo.write("app/[a].txt", "later\n");
        let diff = super::turn_diff(&root, &changes.snapshot, &files, &super::preview_defaults().defaults).unwrap();
        assert!(diff.patch.contains("-dirty before\n+agent"));
        assert!(!diff.patch.contains("unselected"));
        assert!(!diff.patch.contains("later"));
        let limits = super::PreviewValues { bytes: 16, lines: 2 };
        let limited = super::turn_diff(&root, &changes.snapshot, &files, &limits).unwrap();
        assert!(limited.truncated && limited.patch.is_empty());

        repo.write("app/[a].txt", "agent\n");
        let result = revert_turn(&root, &changes.snapshot, &files).unwrap();
        assert!(result.error.is_none());
        assert_eq!(repo.read("app/[a].txt"), "dirty before\n");
        assert_eq!(repo.read("app/a.txt"), "unselected\n");
        assert_eq!(repo.git(&["show", ":app/a.txt"]), "unselected\n");
        assert_eq!(repo.read("outside.txt"), "external change\n");
    }

    #[test]
    fn turn_review_finds_preexisting_edits_and_later_changes_without_touching_the_index() {
        let repo = TestRepo::new();
        let root = repo.root.join("app");
        std::fs::create_dir(&root).unwrap();
        repo.write("app/a", "base\n");
        repo.write("app/old", "renamed\n");
        repo.write("app/delete", "remove\n");
        repo.commit();
        repo.write("app/a", "before turn\n");
        let start = turn_snapshot(&root).unwrap();
        repo.write("app/a", "turn update\n");
        repo.write("app/[a]", "one\n");
        std::fs::rename(root.join("old"), root.join("new")).unwrap();
        std::fs::remove_file(root.join("delete")).unwrap();
        let end = turn_snapshot(&root).unwrap();
        let changes = turn_changes(&root, &start, &end, None).unwrap();
        let files = turn_targets(&changes);
        let review = || {
            let mut paths = super::turn_review_paths(&root, &changes.snapshot, &files, true).unwrap();
            paths.sort();
            paths
        };
        assert_eq!(review(), vec!["a"]);
        repo.write("app/[a]", "two\n");
        repo.write("app/old", "restored source\n");
        repo.write("app/delete", "recreated\n");
        repo.write("outside", "ignore\n");
        repo.git(&["add", "outside"]);
        let index = repo.git(&["write-tree"]);
        assert_eq!(review(), vec!["[a]", "a", "delete", "new"]);
        assert_eq!(repo.git(&["write-tree"]), index);
        assert_eq!(repo.read("app/[a]"), "two\n");
    }

    #[test]
    fn turn_review_on_an_unborn_branch_distinguishes_new_and_preexisting_files() {
        let repo = TestRepo::new();
        repo.write("existing", "before\n");
        let start = turn_snapshot(&repo.root).unwrap();
        repo.write("existing", "updated\n");
        repo.write("added", "new\n");
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();
        let files = turn_targets(&changes);
        assert_eq!(super::turn_review_paths(&repo.root, &changes.snapshot, &files, false).unwrap(), vec!["existing"]);
    }

    #[test]
    fn turn_undo_checks_the_entire_selection_including_same_size_untracked_edits() {
        let repo = TestRepo::new();
        repo.write("a.txt", "base\n");
        repo.commit();
        let start = turn_snapshot(&repo.root).unwrap();
        repo.write("a.txt", "agent\n");
        repo.write("b.txt", "new\n");
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();
        let mut files = turn_targets(&changes);
        repo.write("b.txt", "own\n");
        let error = revert_turn(&repo.root, &changes.snapshot, &files).unwrap_err();
        assert_eq!(error.code, "git.turnFileChanged");
        assert_eq!(error.params["path"], "b.txt");
        assert_eq!(repo.read("a.txt"), "agent\n");
        files.retain(|file| file.path == "a.txt");
        assert!(revert_turn(&repo.root, &changes.snapshot, &files).unwrap().error.is_none());
        assert_eq!(repo.read("a.txt"), "base\n");
        assert_eq!(repo.read("b.txt"), "own\n");
    }

    #[test]
    fn turn_undo_guards_index_only_changes_and_restores_the_original_staged_version() {
        let repo = TestRepo::new();
        repo.write("a.txt", "base\n");
        repo.commit();
        repo.write("a.txt", "staged before\n");
        repo.git(&["add", "a.txt"]);
        repo.write("a.txt", "before\n");
        let start = turn_snapshot(&repo.root).unwrap();
        repo.write("a.txt", "staged by agent\n");
        repo.git(&["add", "a.txt"]);
        repo.write("a.txt", "agent\n");
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();
        let files = turn_targets(&changes);
        repo.git(&["add", "a.txt"]);
        let error = revert_turn(&repo.root, &changes.snapshot, &files).unwrap_err();
        assert_eq!(error.code, "git.turnFileChanged");
        assert_eq!(repo.git(&["show", ":a.txt"]), "agent\n");
        assert_eq!(repo.read("a.txt"), "agent\n");
        repo.write("a.txt", "staged by agent\n");
        repo.git(&["add", "a.txt"]);
        repo.write("a.txt", "agent\n");
        assert!(revert_turn(&repo.root, &changes.snapshot, &files).unwrap().error.is_none());
        assert_eq!(repo.read("a.txt"), "before\n");
        assert_eq!(repo.git(&["show", ":a.txt"]), "staged before\n");
    }

    #[test]
    fn turn_undo_requires_both_sides_of_a_rename_to_match() {
        let repo = TestRepo::new();
        repo.write("old.txt", "content\n");
        repo.commit();
        let start = turn_snapshot(&repo.root).unwrap();
        repo.git(&["mv", "old.txt", "new.txt"]);
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();
        let files = turn_targets(&changes);
        assert_eq!(files[0].status, "R");
        repo.write("old.txt", "recreated\n");
        let error = revert_turn(&repo.root, &changes.snapshot, &files).unwrap_err();
        assert_eq!(error.code, "git.turnFileChanged");
        assert_eq!(repo.read("new.txt"), "content\n");
        assert_eq!(repo.read("old.txt"), "recreated\n");
        std::fs::remove_file(repo.root.join("old.txt")).unwrap();
        let result = revert_turn(&repo.root, &changes.snapshot, &files).unwrap();
        assert!(result.error.is_none());
        assert_eq!(repo.read("old.txt"), "content\n");
        assert!(!repo.root.join("new.txt").exists());
        assert!(repo.git(&["diff", "--cached", "--name-only"]).is_empty());
    }

    #[test]
    fn turn_undo_restores_the_spelling_of_a_case_only_rename() {
        let repo = TestRepo::new();
        repo.write("Name.txt", "content\n");
        repo.commit();
        let start = turn_snapshot(&repo.root).unwrap();
        repo.git(&["mv", "Name.txt", "temporary.txt"]);
        repo.git(&["mv", "temporary.txt", "name.txt"]);
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();
        let result = revert_turn(&repo.root, &changes.snapshot, &turn_targets(&changes)).unwrap();
        assert!(result.error.is_none());
        let names = std::fs::read_dir(&repo.root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect::<Vec<_>>();
        assert!(names.iter().any(|name| name.to_str() == Some("Name.txt")));
        assert!(!names.iter().any(|name| name.to_str() == Some("name.txt")));
        assert_eq!(repo.read("Name.txt"), "content\n");
    }

    #[test]
    fn turn_undo_restores_pre_turn_content_and_drops_created_files() {
        let repo = TestRepo::new();
        repo.write("tracked.txt", "base\n");
        repo.write("staged.txt", "base2\n");
        repo.commit();
        // Dirty before the turn: the undo must return to this, not to HEAD
        repo.write("tracked.txt", "dirty-before\n");
        repo.write("staged.txt", "staged-before\n");
        repo.git(&["add", "staged.txt"]);
        let start = turn_snapshot(&repo.root).unwrap();
        repo.write("tracked.txt", "agent\n");
        repo.write("staged.txt", "agent-staged\n");
        std::fs::create_dir_all(repo.root.join("created/deep")).unwrap();
        repo.write("created/deep/new.txt", "new\n");
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();
        assert!(changes
            .files
            .iter()
            .any(|file| file.path == "created/deep/new.txt"));

        let result = revert_turn(&repo.root, &changes.snapshot, &turn_targets(&changes)).unwrap();
        assert!(result.error.is_none(), "{:?}", result.error);
        assert_eq!(repo.read("tracked.txt"), "dirty-before\n");
        assert_eq!(repo.read("staged.txt"), "staged-before\n");
        assert!(!repo.root.join("created/deep/new.txt").exists());
        assert!(!repo.root.join("created").exists());
        assert!(result.restored.contains(&"tracked.txt".to_string()));
        assert!(result.deleted.contains(&"created/deep/new.txt".to_string()));
        // The staging area went back to its pre-turn content as well
        let staged = repo.git(&["diff", "--cached", "--name-only"]);
        assert!(staged.contains("staged.txt"), "{staged}");
    }

    #[test]
    fn turn_undo_keeps_work_committed_but_files_return_to_the_baseline() {
        let repo = TestRepo::new();
        repo.write("a.txt", "base\n");
        repo.commit();
        let start = turn_snapshot(&repo.root).unwrap();
        repo.write("a.txt", "agent\n");
        repo.commit();
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();
        assert!(changes.head_changed, "a commit must be reported");

        let result = revert_turn(&repo.root, &changes.snapshot, &turn_targets(&changes)).unwrap();
        assert!(result.error.is_none());
        assert_eq!(repo.read("a.txt"), "base\n");
        // The commit itself stays; the warning in the confirm dialog explains that
        assert_ne!(repo.git(&["rev-list", "--count", "HEAD"]).trim(), "1");
    }

    #[test]
    fn turn_undo_rejects_pruned_snapshots_and_escaping_paths() {
        let repo = TestRepo::new();
        repo.write("a.txt", "one\n");
        repo.commit();
        let start = turn_snapshot(&repo.root).unwrap();
        // Keep the size different so Git cannot reuse a cached stat entry on coarse-timestamp filesystems.
        repo.write("a.txt", "changed contents\n");
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();
        assert_eq!(changes.files.len(), 1, "the test needs a captured worktree change");

        let pruned = TurnSnapshot {
            worktree: "0".repeat(40),
            ..changes.snapshot.clone()
        };
        let error = revert_turn(&repo.root, &pruned, &turn_targets(&changes)).unwrap_err();
        assert_eq!(error.code, "git.turnSnapshotMissing");
        assert_eq!(super::turn_review_paths(&repo.root, &pruned, &turn_targets(&changes), true).unwrap_err().code, "git.turnSnapshotMissing");

        for after_worktree in [None, Some("--help".to_string()), Some("HEAD".to_string())] {
            let invalid = TurnSnapshot { after_worktree, ..changes.snapshot.clone() };
            let error = revert_turn(&repo.root, &invalid, &turn_targets(&changes)).unwrap_err();
            assert_eq!(error.code, "git.turnSnapshotMissing");
        }
        assert_eq!(repo.read("a.txt"), "changed contents\n");

        let escaping = [TurnRevertTarget {
            path: "../outside.txt".into(),
            old_path: None,
            status: "A".into(),
        }];
        let error = revert_turn(&repo.root, &changes.snapshot, &escaping).unwrap_err();
        assert_eq!(error.code, "path.invalid");
        assert_eq!(super::turn_review_paths(&repo.root, &changes.snapshot, &escaping, true).unwrap_err().code, "path.invalid");
    }

    #[test]
    fn turn_undo_refuses_a_directory_occupying_a_baseline_file() {
        let repo = TestRepo::new();
        repo.write("a.txt", "one\n");
        repo.commit();
        let start = turn_snapshot(&repo.root).unwrap();
        std::fs::remove_file(repo.root.join("a.txt")).unwrap();
        std::fs::create_dir(repo.root.join("a.txt")).unwrap();
        repo.write("a.txt/inner.txt", "x\n");
        let end = turn_snapshot(&repo.root).unwrap();
        let changes = turn_changes(&repo.root, &start, &end, None).unwrap();

        let error =
            revert_turn(&repo.root, &changes.snapshot, &turn_targets(&changes)).unwrap_err();
        assert_eq!(error.code, "git.turnRevertBlocked");
    }

    #[test]
    fn parses_hunk_headers_with_and_without_counts() {
        assert_eq!(
            parse_hunk_header("@@ -1,3 +4,5 @@ fn ctx"),
            Some((1, 3, 4, 5))
        );
        assert_eq!(parse_hunk_header("@@ -7 +7 @@"), Some((7, 1, 7, 1)));
        assert_eq!(parse_hunk_header("@@ -0,0 +1,2 @@"), Some((0, 0, 1, 2)));
        assert_eq!(parse_hunk_header("not a hunk"), None);
    }

    #[test]
    fn structures_add_delete_and_context_lines_and_ignores_no_newline_markers() {
        let patch = "\
diff --git a/a.ts b/a.ts\n\
index 111..222 100644\n\
--- a/a.ts\n\
+++ b/a.ts\n\
@@ -1,2 +1,3 @@\n\
\x20old\n\
-gone\n\
+new\n\
+added\n\\ No newline at end of file\n";
        let diff = parse_file_diff(patch, "a.ts", None);
        assert_eq!(diff.additions, 2);
        assert_eq!(diff.deletions, 1);
        assert_eq!(diff.hunks.len(), 1);
        let hunk = &diff.hunks[0];
        assert_eq!(
            (
                hunk.old_start,
                hunk.old_count,
                hunk.new_start,
                hunk.new_count
            ),
            (1, 2, 1, 3)
        );
        assert_eq!(hunk.lines.len(), 4);
        assert_eq!(hunk.lines[0].kind, "context");
        assert_eq!(hunk.lines[0].old_line, Some(1));
        assert_eq!(hunk.lines[0].new_line, Some(1));
        assert_eq!(hunk.lines[1].kind, "del");
        assert_eq!(hunk.lines[1].new_line, None);
        assert_eq!(hunk.lines[2].kind, "add");
        assert_eq!(hunk.lines[2].new_line, Some(2));
        assert_eq!(hunk.lines[3].new_line, Some(3));
        assert!(!diff.truncated);
    }

    #[test]
    fn filters_to_the_exact_hunk_and_never_falls_back() {
        let patch = "\
@@ -1 +1 @@\n\
-a\n\
+b\n\
@@ -20 +20 @@\n\
-c\n\
+d\n";
        let hit = parse_file_diff(patch, "a.ts", Some(20));
        assert_eq!(hit.hunks.len(), 1);
        assert_eq!(hit.hunks[0].new_start, 20);
        // The stats still describe the whole file's changes, not only the shown hunk.
        assert_eq!(hit.additions, 2);
        assert_eq!(hit.deletions, 2);

        let long = format!("@@ -0,0 +1,301 @@\n{}+last\n", "+first\n".repeat(300));
        let exact = parse_file_diff(&long, "a.ts", Some(301));
        assert_eq!(exact.hunks[0].lines[0].text, "last");
        assert!(!exact.truncated);

        let miss = parse_file_diff(patch, "a.ts", Some(7));
        assert!(miss.hunks.is_empty());
        assert_eq!(miss.additions, 2);
    }

    #[test]
    fn reports_rename_only_commits_without_hunks() {
        let patch = "\
diff --git a/old.ts b/new.ts\n\
similarity index 100%\n\
rename from old.ts\n\
rename to new.ts\n";
        let diff = parse_file_diff(patch, "new.ts", None);
        assert_eq!(diff.renamed_from.as_deref(), Some("old.ts"));
        assert!(diff.hunks.is_empty());
        assert_eq!(diff.additions, 0);
        assert_eq!(diff.deletions, 0);
    }

    #[test]
    fn diffs_a_merge_commit_against_its_first_parent() {
        let repo = TestRepo::new();
        repo.write("base.txt", "base\n");
        repo.commit_with("base");
        repo.git(&["checkout", "-q", "-b", "side"]);
        repo.write("side.txt", "side change\n");
        repo.commit_with("side");
        repo.git(&["checkout", "-q", "-"]);
        repo.write("main.txt", "main change\n");
        repo.commit_with("main");
        repo.git(&["merge", "--no-ff", "-q", "-m", "merge", "side"]);

        let sha = repo.git(&["rev-parse", "HEAD"]).trim().to_string();
        assert!(commit_is_merge(repo.path(), &sha).unwrap());
        let parent = format!("{sha}^1");
        let (ok, out, _) = run_bytes_with_timeout(
            repo.path(),
            &[
                "diff",
                "--no-color",
                "--unified=3",
                parent.as_str(),
                sha.as_str(),
                "--",
                "side.txt",
            ],
        )
        .unwrap();
        assert!(ok);
        let diff = parse_file_diff(&String::from_utf8_lossy(&out), "side.txt", None);
        assert!(!diff.hunks.is_empty());
    }
}
