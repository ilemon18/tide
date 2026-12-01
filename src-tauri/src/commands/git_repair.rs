//! Diagnosis is read-only. Cleanup re-scans known Git locks and matches their exact fingerprints.
use super::{git, git_config};
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLock {
    pub path: String,
    pub fingerprint: String,
    pub age_seconds: u64,
    pub eligible: bool,
}
fn active(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        return std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(path)
            .is_err();
    }
    #[cfg(not(windows))]
    {
        use crate::proc;

        let args = super::git_graph::strings(&["-t", "--", &path.to_string_lossy()]);
        let mut command = proc::command("lsof");
        command.args(&args);
        match super::git_graph::run_command_timeout(&mut command, "", &args, 4096, None, None, 2) {
            Ok(_) => true,
            Err(error) => {
                !(error.params.get("exitCode").is_some_and(|code| code == "1")
                    && error.params.get("message").is_some_and(String::is_empty))
            }
        }
    }
}
fn inspect(path: &Path) -> AppResult<Option<GitLock>> {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return Ok(None);
    };
    if !meta.file_type().is_file() {
        return Ok(None);
    }
    let modified = meta
        .modified()?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let age_seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        .saturating_sub(modified.as_secs());
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(64 * 1024)
        .read_to_end(&mut bytes)?;
    let fingerprint = format!(
        "{:x}",
        Sha256::digest(
            format!(
                "{}:{}:{}:{:x}",
                path.display(),
                modified.as_nanos(),
                meta.len(),
                Sha256::digest(&bytes)
            )
            .as_bytes()
        )
    );
    Ok(Some(GitLock {
        path: path.to_string_lossy().into_owned(),
        fingerprint,
        age_seconds,
        eligible: age_seconds >= 300 && !active(path),
    }))
}
fn scan(root: &str) -> AppResult<Vec<GitLock>> {
    let (ok, directory) = git::run_text_with_timeout(root, &["rev-parse", "--absolute-git-dir"])?;
    if !ok {
        return Err(AppError::c("git.notRepo"));
    }
    let directory = PathBuf::from(directory.trim());
    let (_, common) = git::run_text_with_timeout(root, &["rev-parse", "--git-common-dir"])?;
    let common = PathBuf::from(common.trim());
    let common = if common.is_absolute() {
        common
    } else {
        Path::new(root).join(common)
    };
    let mut paths = Vec::new();
    for directory in [&directory, &common] {
        for name in [
            "index.lock",
            "HEAD.lock",
            "config.lock",
            "config.worktree.lock",
            "packed-refs.lock",
            "shallow.lock",
        ] {
            paths.push(directory.join(name));
        }
    }
    let global = git_config::global_path()?;
    let mut global_lock = global.as_os_str().to_owned();
    global_lock.push(".lock");
    paths.push(PathBuf::from(global_lock));
    let mut pending = vec![common.join("refs")];
    let mut visited = 0;
    while let Some(directory) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&directory) else {
            continue;
        };
        for entry in entries.flatten() {
            visited += 1;
            if visited > 5000 {
                break;
            }
            let meta = entry.file_type()?;
            if meta.is_dir() && !meta.is_symlink() {
                pending.push(entry.path());
            } else if meta.is_file() && entry.file_name().to_string_lossy().ends_with(".lock") {
                paths.push(entry.path());
            }
        }
        if visited > 5000 {
            break;
        }
    }
    paths.sort();
    paths.dedup();
    let mut locks = Vec::new();
    for path in paths.into_iter().take(256) {
        if let Some(lock) = inspect(&path)? {
            locks.push(lock);
        }
    }
    Ok(locks)
}
#[tauri::command(async)]
pub fn git_diagnose(state: State<'_, AppState>, root: String) -> AppResult<Vec<GitLock>> {
    let root = state.authorize(&root)?;
    scan(&root.to_string_lossy())
}
#[tauri::command(async)]
pub fn git_remove_stale_locks(
    state: State<'_, AppState>,
    root: String,
    selected: Vec<GitLock>,
    confirmed: bool,
) -> AppResult<Vec<String>> {
    let root = state.authorize(&root)?;
    if !confirmed || selected.is_empty() || selected.len() > 256 {
        return Err(AppError::c("git.invalidQuery"));
    }
    let current = scan(&root.to_string_lossy())?;
    let mut targets = Vec::new();
    for selected in selected {
        let lock = current
            .iter()
            .find(|lock| {
                lock.path == selected.path
                    && lock.fingerprint == selected.fingerprint
                    && lock.eligible
            })
            .ok_or_else(|| AppError::c("git.lockChanged"))?;
        targets.push(lock.clone());
    }
    let mut removed = Vec::new();
    for lock in targets {
        let path = Path::new(&lock.path);
        let latest = inspect(path)?
            .filter(|latest| latest.eligible && latest.fingerprint == lock.fingerprint)
            .ok_or_else(|| AppError::c("git.lockChanged"))?;
        std::fs::remove_file(&latest.path)?;
        removed.push(latest.path);
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recent_locks_are_never_eligible_and_content_changes_invalidate_fingerprint() {
        let path = std::env::temp_dir().join(format!(
            "tide-lock-{}-{:?}.lock",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::write(&path, "first").unwrap();
        let before = inspect(&path).unwrap().unwrap();
        assert!(!before.eligible);
        std::fs::write(&path, "second").unwrap();
        let after = inspect(&path).unwrap().unwrap();
        assert_ne!(before.fingerprint, after.fingerprint);
        std::fs::remove_file(path).unwrap();
    }
}
