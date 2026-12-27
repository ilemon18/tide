use std::collections::HashSet;
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender};
use std::sync::Arc;
use std::time::{Duration, Instant};

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::paths;
use crate::proc;

/// Debounce window: one git checkout fires dozens of events in a row, fold them into one refresh
const DEBOUNCE: Duration = Duration::from_millis(300);
/// Max paths carried back to the frontend per event batch (the frontend only needs to know roughly which dirs changed)
const MAX_PATHS: usize = 32;

/// Ignore paths containing these directory names outright, so `pnpm install` / builds don't flood us
const SKIP_DIRS: [&str; 12] = [
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".venv",
    "venv",
    "__pycache__",
    ".turbo",
    ".cache",
    ".idea",
];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FsChanged {
    root: String,
    /// Hit .git (branch switch / staging / commit / fetch)
    git: bool,
    /// Worktree file changes
    worktree: bool,
    content_only: bool,
    /// Worktree-relative paths; the frontend refreshes incrementally by parent directory
    paths: Vec<String>,
    /// Paths were truncated/lost, or the backend requested a rescan.
    rescan: bool,
    /// Git exclude/config changes can alter ignored decorations without touching the worktree.
    ignore_changed: bool,
}

pub struct WatchHandle {
    /// Must be kept alive: dropping it stops watching
    _watcher: RecommendedWatcher,
    stop: Arc<AtomicBool>,
}

impl WatchHandle {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// High-churn noise directories inside `.git` (object store, reflog, submodules)
const GIT_NOISE: [&str; 3] = ["objects", "logs", "modules"];

fn rel_under(dir: &Path, path: &Path) -> Option<PathBuf> {
    if let Ok(rel) = path.strip_prefix(dir) {
        return Some(rel.to_path_buf());
    }
    paths::rel_in(dir, path).map(PathBuf::from)
}

fn first_normal_component(path: &Path) -> Option<&OsStr> {
    path.components().find_map(|part| match part {
        Component::Normal(name) => Some(name),
        _ => None,
    })
}

/// Whether the path lives inside `.git`.
/// Do not compare strings here: Windows uses `\` as separator, so `text.contains("/.git/")`
/// never matches, and big-repo checkouts then flood events and the Git panel stops refreshing.
fn is_git_path(path: &Path) -> bool {
    path.components()
        .any(|part| matches!(part, Component::Normal(name) if name == OsStr::new(".git")))
}

fn is_git_meta(path: &Path, git_dir: Option<&Path>, git_common_dir: Option<&Path>) -> bool {
    git_dir.is_some_and(|dir| paths::is_inside(dir, path))
        || git_common_dir.is_some_and(|dir| paths::is_inside(dir, path))
        || is_git_path(path)
}

/// Changes in internal dirs like `.git/objects`, `.git/logs`, `.git/modules` are meaningless
fn is_git_noise(path: &Path, git_dir: Option<&Path>, git_common_dir: Option<&Path>) -> bool {
    // Check git_dir before git_common_dir so submodules (`<super>/.git/modules/<sub>`) and linked
    // worktrees inspect components inside their own git dir rather than ancestor `.git/modules`.
    if let Some(rel) = git_dir
        .and_then(|dir| rel_under(dir, path))
        .or_else(|| git_common_dir.and_then(|dir| rel_under(dir, path)))
    {
        return first_normal_component(&rel)
            .is_some_and(|name| GIT_NOISE.iter().any(|skip| name == OsStr::new(skip)));
    }
    let mut in_git = false;
    for part in path.components() {
        let Component::Normal(name) = part else {
            continue;
        };
        if name == OsStr::new(".git") {
            in_git = true;
            continue;
        }
        if in_git {
            return GIT_NOISE
                .iter()
                .any(|skip| name == OsStr::new(skip));
        }
    }
    false
}

fn ignore_path(
    path: &Path,
    root: &Path,
    git_dir: Option<&Path>,
    git_common_dir: Option<&Path>,
) -> bool {
    if is_git_noise(path, git_dir, git_common_dir) {
        return true;
    }

    let in_git = is_git_meta(path, git_dir, git_common_dir);
    // Only check SKIP_DIRS relative to the workspace root so an ancestor folder named `build` or
    // `target` never drops every event in the workspace (and branches named `build` under `.git`
    // are not mistaken for build output).
    if !in_git {
        if let Some(rel) = rel_under(root, path) {
            for component in rel.components() {
                if let Component::Normal(name) = component {
                    if SKIP_DIRS.iter().any(|skip| name == OsStr::new(skip)) {
                        return true;
                    }
                }
            }
        }
    }

    let file = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    (in_git && file.ends_with(".lock"))
        || file.ends_with(".swp")
        || file.ends_with(".tmp")
        || file.starts_with(".goutputstream-")
        || file == ".DS_Store"
        // Windows Explorer / thumbnail caches; refreshing on their events is pointless
        || file == "Thumbs.db"
        || file == "desktop.ini"
}

fn git_rev_parse_path(root: &Path, flag: &str) -> Option<PathBuf> {
    let output = proc::command("git")
        .arg("-C")
        .arg(root)
        .args(["rev-parse", flag])
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        return None;
    }
    let raw = PathBuf::from(text);
    let resolved = if raw.is_absolute() { raw } else { root.join(raw) };
    Some(paths::canon(&resolved).unwrap_or(resolved))
}

/// Find the workspace's real .git directory (the workspace may be a subdirectory of the repo)
fn git_dir_of(root: &Path) -> Option<PathBuf> {
    git_rev_parse_path(root, "--absolute-git-dir")
}

/// Find the repository's shared common .git directory (differs from git_dir in linked worktrees)
fn git_common_dir_of(root: &Path) -> Option<PathBuf> {
    git_rev_parse_path(root, "--git-common-dir")
}

fn summarize(
    root: &Path,
    git_dir: Option<&Path>,
    git_common_dir: Option<&Path>,
    pending: &HashSet<PathBuf>,
    lost: bool,
) -> FsChanged {
    let mut batch = FsChanged {
        root: root.to_string_lossy().to_string(),
        git: lost,
        worktree: lost,
        content_only: false,
        paths: Vec::new(),
        rescan: lost,
        ignore_changed: false,
    };
    // Classify every path before capping the payload. HashSet iteration order is arbitrary.
    for path in pending {
        let git_rel = git_dir
            .and_then(|dir| rel_under(dir, path))
            .or_else(|| git_common_dir.and_then(|dir| rel_under(dir, path)));
        if is_git_path(path) || git_rel.is_some() {
            batch.git = true;
            batch.ignore_changed |= git_rel.as_deref().is_some_and(|rel| {
                rel == Path::new("info/exclude") || rel == Path::new("config")
            }) || path.ends_with(".git/info/exclude") || path.ends_with(".git/config");
            continue;
        }
        batch.worktree = true;
        match paths::rel_in(root, path) {
            Some(rel) if !rel.is_empty() => {
                if batch.paths.len() < MAX_PATHS {
                    batch.paths.push(rel);
                } else {
                    batch.rescan = true;
                }
            }
            _ => batch.rescan = true,
        }
    }
    batch.paths.sort();
    batch
}

type Change = (PathBuf, bool); // path, explicit data modification

fn enqueue(tx: &SyncSender<Change>, lost: &AtomicBool, path: PathBuf, data: bool) {
    if tx.try_send((path, data)).is_err() {
        lost.store(true, Ordering::Relaxed);
    }
}

fn enqueue_notification(
    tx: &SyncSender<Change>,
    lost: &AtomicBool,
    root: &Path,
    git_dir: Option<&Path>,
    git_common_dir: Option<&Path>,
    result: notify::Result<notify::Event>,
) {
    let event = match result {
        Ok(event) => event,
        Err(_) => {
            lost.store(true, Ordering::Relaxed);
            enqueue(tx, lost, root.to_path_buf(), false);
            return;
        }
    };
    if event.need_rescan() {
        lost.store(true, Ordering::Relaxed);
        enqueue(tx, lost, root.to_path_buf(), false);
    }
    if matches!(event.kind, notify::EventKind::Access(_)) {
        return;
    }
    let data = matches!(event.kind, notify::EventKind::Modify(notify::event::ModifyKind::Data(_)));
    for path in event.paths {
        if !ignore_path(&path, root, git_dir, git_common_dir) {
            enqueue(tx, lost, path, data);
        }
    }
}

fn flush_due(deadline: Option<Instant>, now: Instant) -> bool {
    deadline.is_some_and(|deadline| now >= deadline)
}

fn emit(app: &AppHandle, batch: FsChanged) {
    if batch.worktree || batch.rescan {
        if let Some(state) = app.try_state::<crate::state::AppState>() {
            state.dir_pages.lock().invalidate(std::path::Path::new(&batch.root));
            state.live.notify(&batch.root);
        }
    }
    if batch.git || batch.worktree || batch.rescan {
        let _ = app.emit("fs:changed", batch);
    }
}

/// Start watching for one workspace root. Returns None on failure (main flow keeps working, the frontend still polls as fallback).
pub fn start(app: AppHandle, root: PathBuf) -> Option<WatchHandle> {
    // Bounded queue: one checkout can fire tens of thousands of path events at once.
    // Overflow requests a full refresh instead of silently losing changes.
    let (tx, rx) = sync_channel::<Change>(1024);
    let lost = Arc::new(AtomicBool::new(false));
    let callback_lost = lost.clone();
    let callback_root = root.clone();
    let git_dir = git_dir_of(&root);
    let git_common_dir = git_common_dir_of(&root);
    let callback_git_dir = git_dir.clone();
    let callback_git_common_dir = git_common_dir.clone();

    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        enqueue_notification(
            &tx,
            &callback_lost,
            &callback_root,
            callback_git_dir.as_deref(),
            callback_git_common_dir.as_deref(),
            result,
        );
    })
    .ok()?;

    if watcher.watch(&root, RecursiveMode::Recursive).is_err() {
        eprintln!("[Tide] cannot watch workspace: {}", root.display());
        return None;
    }

    // Linked worktrees share refs/config/excludes in git_common_dir outside root and git_dir.
    let mut watched_common = false;
    if let Some(common_dir) = &git_common_dir {
        if !paths::is_inside(&root, common_dir) {
            watched_common = watcher.watch(common_dir, RecursiveMode::Recursive).is_ok();
        }
    }

    // The workspace may be a repo subdirectory or submodule with .git outside root, so watch that separately
    if let Some(git_dir) = &git_dir {
        let covered_by_common = watched_common
            && git_common_dir
                .as_ref()
                .is_some_and(|common| paths::is_inside(common, git_dir));
        if !paths::is_inside(&root, git_dir) && !covered_by_common {
            let _ = watcher.watch(git_dir, RecursiveMode::Recursive);
        }
    }

    let stop = Arc::new(AtomicBool::new(false));
    let stop_thread = stop.clone();
    let app_handle = app.clone();
    let root_thread = root.clone();

    std::thread::spawn(move || {
        let mut pending: HashSet<PathBuf> = HashSet::new();
        let mut data_only = true;
        let mut deadline: Option<Instant> = None;

        loop {
            if stop_thread.load(Ordering::Relaxed) {
                break;
            }
            // Check even while events keep arriving: a continuous stream must not starve the flush.
            if flush_due(deadline, Instant::now()) {
                let mut batch = summarize(
                    &root_thread,
                    git_dir.as_deref(),
                    git_common_dir.as_deref(),
                    &pending,
                    lost.swap(false, Ordering::Relaxed),
                );
                batch.content_only = data_only && batch.worktree && !batch.rescan && !batch.git;
                emit(&app_handle, batch);
                data_only = true;
                pending.clear();
                deadline = None;
            }
            let timeout = deadline
                .map(|d| d.saturating_duration_since(Instant::now()))
                .unwrap_or(Duration::from_millis(500));

            match rx.recv_timeout(timeout) {
                Ok((path, data)) => {
                    // Preserve structural events even when a later write repeats the same path.
                    data_only &= data;
                    // Upper bound: in extreme cases (full rebuild of a big repo) keep only the first few
                    if pending.len() < 2048 {
                        pending.insert(path);
                    } else {
                        lost.store(true, Ordering::Relaxed);
                    }
                    if deadline.is_none() {
                        deadline = Some(Instant::now() + DEBOUNCE);
                    }
                }
                Err(RecvTimeoutError::Timeout) => {
                    // Also deliver loss-only batches, even if no path could be queued.
                    if deadline.is_none() && lost.load(Ordering::Relaxed) {
                        deadline = Some(Instant::now());
                    }
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });

    Some(WatchHandle {
        _watcher: watcher,
        stop,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn truncation_still_classifies_git_and_ignore_changes() {
        let root = Path::new("/repo");
        let git_dir = root.join(".git");
        let mut paths: HashSet<PathBuf> = (0..80).map(|i| root.join(format!("src/f{i}"))).collect();
        paths.insert(root.join(".git/info/exclude"));
        let batch = summarize(root, Some(&git_dir), Some(&git_dir), &paths, false);
        assert_eq!(batch.paths.len(), MAX_PATHS);
        assert!(batch.rescan && batch.worktree && batch.git && batch.ignore_changed);
    }

    #[test]
    fn only_explicit_data_changes_can_skip_directory_reads() {
        use notify::event::{DataChange, ModifyKind};
        use notify::EventKind::Modify;
        let (tx, rx) = sync_channel(2);
        let lost = AtomicBool::new(false);
        for (kind, data) in [(ModifyKind::Data(DataChange::Content), true), (ModifyKind::Any, false)] {
            let event = notify::Event::new(Modify(kind)).add_path(PathBuf::from("/repo/file"));
            enqueue_notification(&tx, &lost, Path::new("/repo"), None, None, Ok(event));
            assert_eq!(rx.try_recv().ok(), Some((PathBuf::from("/repo/file"), data)));
        }
    }

    #[test]
    fn queue_overflow_and_watcher_errors_request_a_full_rescan() {
        let (tx, rx) = sync_channel(1);
        let lost = AtomicBool::new(false);
        enqueue(&tx, &lost, PathBuf::from("/repo/one"), false);
        enqueue(&tx, &lost, PathBuf::from("/repo/two"), false);
        assert!(lost.load(Ordering::Relaxed));
        let batch = summarize(Path::new("/repo"), None, None, &HashSet::new(), lost.swap(false, Ordering::Relaxed));
        assert!(batch.rescan && batch.git && batch.worktree);
        let _ = rx.try_recv();
        enqueue_notification(&tx, &lost, Path::new("/repo"), None, None, Err(notify::Error::generic("lost watcher")));
        assert!(lost.load(Ordering::Relaxed));
        assert_eq!(rx.try_recv().ok(), Some((PathBuf::from("/repo"), false)));
    }

    #[test]
    fn continuous_notifications_do_not_extend_the_flush_deadline() {
        let start = Instant::now();
        let deadline = Some(start + DEBOUNCE);
        assert!(!flush_due(deadline, start + Duration::from_millis(299)));
        // The receive loop checks this before receiving even when the queue never becomes empty.
        assert!(flush_due(deadline, start + DEBOUNCE));
        assert!(flush_due(deadline, start + Duration::from_secs(1)));
    }

    #[test]
    fn normal_worktree_lock_files_are_not_git_lock_noise() {
        let root = Path::new("/repo");
        let git_dir = Path::new("/repo/.git");
        assert!(!ignore_path(Path::new("/repo/pnpm-lock.yaml"), root, Some(git_dir), Some(git_dir)));
        assert!(!ignore_path(Path::new("/repo/Cargo.lock"), root, Some(git_dir), Some(git_dir)));
        assert!(!ignore_path(Path::new("/repo/data.lock"), root, Some(git_dir), Some(git_dir)));
        assert!(ignore_path(Path::new("/repo/.git/index.lock"), root, Some(git_dir), Some(git_dir)));
        assert!(ignore_path(Path::new("/repo/.git/objects/ab/cd"), root, Some(git_dir), Some(git_dir)));
    }

    #[test]
    fn explicit_rescan_and_external_git_excludes_are_not_lost() {
        let (tx, rx) = sync_channel(4);
        let lost = AtomicBool::new(false);
        let event = notify::Event::new(notify::EventKind::Other).set_flag(notify::event::Flag::Rescan);
        enqueue_notification(&tx, &lost, Path::new("/repo"), None, None, Ok(event));
        assert!(lost.load(Ordering::Relaxed));
        assert!(rx.try_recv().is_ok());
        let batch = summarize(
            Path::new("/repo"),
            Some(Path::new("/meta")),
            Some(Path::new("/meta")),
            &HashSet::from([PathBuf::from("/meta/info/exclude")]),
            false,
        );
        assert!(batch.git && batch.ignore_changed && !batch.worktree);
    }

    #[test]
    fn ancestor_skip_dir_does_not_drop_workspace_events() {
        let root = Path::new("/Users/dev/build/app");
        let git_dir = Path::new("/Users/dev/build/app/.git");
        assert!(!ignore_path(
            Path::new("/Users/dev/build/app/src/main.rs"),
            root,
            Some(git_dir),
            Some(git_dir),
        ));
        assert!(!ignore_path(
            Path::new("/Users/dev/build/app/.git/refs/heads/build"),
            root,
            Some(git_dir),
            Some(git_dir),
        ));
        assert!(ignore_path(
            Path::new("/Users/dev/build/app/build/output.js"),
            root,
            Some(git_dir),
            Some(git_dir),
        ));
    }

    #[test]
    fn submodule_git_dir_events_are_not_ignored_as_modules_noise() {
        let root = Path::new("/super/sub");
        let git_dir = Path::new("/super/.git/modules/sub");
        assert!(!ignore_path(
            Path::new("/super/.git/modules/sub/index"),
            root,
            Some(git_dir),
            Some(git_dir),
        ));
        assert!(!ignore_path(
            Path::new("/super/.git/modules/sub/HEAD"),
            root,
            Some(git_dir),
            Some(git_dir),
        ));
        assert!(ignore_path(
            Path::new("/super/.git/modules/sub/objects/ab/cd"),
            root,
            Some(git_dir),
            Some(git_dir),
        ));
        assert!(ignore_path(
            Path::new("/super/.git/modules/sub/index.lock"),
            root,
            Some(git_dir),
            Some(git_dir),
        ));
    }

    #[test]
    fn linked_worktree_git_common_dir_is_classified_as_git() {
        let root = Path::new("/worktrees/feat");
        let git_dir = Path::new("/main/.git/worktrees/feat");
        let common_dir = Path::new("/main/.git");
        assert!(!ignore_path(
            Path::new("/main/.git/refs/heads/feat"),
            root,
            Some(git_dir),
            Some(common_dir),
        ));
        assert!(ignore_path(
            Path::new("/main/.git/objects/12/34"),
            root,
            Some(git_dir),
            Some(common_dir),
        ));
        let batch = summarize(
            root,
            Some(git_dir),
            Some(common_dir),
            &HashSet::from([
                PathBuf::from("/main/.git/refs/heads/feat"),
                PathBuf::from("/main/.git/info/exclude"),
            ]),
            false,
        );
        assert!(batch.git && batch.ignore_changed && !batch.worktree);
    }
}
