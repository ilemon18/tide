use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use parking_lot::Mutex;

use crate::commands::agent::{kill_turns, AgentTurn};
use crate::commands::terminal::PtySession;
use crate::error::{AppError, AppResult};
use crate::paths;
use crate::watcher::WatchHandle;

const PENDING_FILE_OPEN_LIMIT: usize = 32;
const PENDING_WORKSPACE_OPEN_LIMIT: usize = 32;

/// Workspace grant table: refcounts plus which directories each window holds. Two windows can
/// hold the same directory, so one closing must not revoke the other; on close or crash the
/// backend releases everything per owner, without a matching close_folder from the frontend.
#[derive(Default)]
struct RootGrants {
    counts: HashMap<PathBuf, usize>,
    owners: HashMap<String, HashSet<PathBuf>>,
}

/// Result of close_folder.
#[derive(Debug, PartialEq, Eq)]
pub enum RootRelease {
    /// This window no longer holds it and no window does
    Last,
    /// This window no longer holds it, but other windows still do
    StillHeld,
    /// This window never held it (duplicate or stale close); nothing was done
    NotOwned,
}

/// Global state: `grants` is the workspace allow-list every file command must hit (the
/// permission boundary); `ptys` is the terminal session table (processes owned by the backend).
#[derive(Default)]
pub struct AppState {
    pub live: crate::live_preview::LiveRegistry,
    grants: Mutex<RootGrants>,
    /// Exact external-file grants, per window. A file opened outside every workspace gets its
    /// own entry instead of granting the whole parent directory; reads/writes must match exactly.
    file_grants: Mutex<HashMap<String, HashSet<PathBuf>>>,
    /// Projects whose window exists but the frontend has not called `open_folder` yet. A window
    /// takes a few hundred ms to load, and in that gap another window clicking the same project
    /// must still switch to this not-yet-registered window.
    pending: Mutex<HashMap<PathBuf, String>>,
    /// Exact file paths delivered by a second OS launch, retained until the target frontend drains
    /// them. This closes the race where Finder / Explorer launches a file before the event listener
    /// has mounted in the existing window.
    pending_file_opens: Mutex<HashMap<String, Vec<String>>>,
    /// Folder paths delivered by an OS open while nothing is open yet (macOS Dock drop / Open With at
    /// launch). The starting window prefers the first as its workspace, so a cold launch keeps one
    /// window instead of restoring the last project beside a second project window.
    pending_workspace_opens: Mutex<HashMap<String, Vec<String>>>,
    /// Lock for "open project" decisions: dedupe, reserve and window creation must be one step,
    /// otherwise two windows clicking the same project each decide nobody has it open and each
    /// opens one — a project should occupy exactly one window.
    opens: Mutex<()>,
    pub ptys: Mutex<HashMap<String, Arc<PtySession>>>,
    pub git_reads: Mutex<HashMap<String, Arc<crate::commands::git_graph::GitReadJob>>>,
    /// Running agent CLIs, keyed by chat id (one turn per chat)
    pub agent_turns: Mutex<HashMap<String, Arc<AgentTurn>>>,
    /// Menu-bar task batch shared by every window; the display layer only reads immutable snapshots.
    pub menu_bar: crate::menu_bar::SharedMenuBarModel,
    /// One platform clock thread services menu-bar settle/outcome deadlines when a batch needs it.
    pub menu_bar_clock: AtomicBool,
    /// Recently opened file tabs pushed by the frontend for the macOS menu-bar "Recent Files" section.
    pub menu_bar_recent_files: Mutex<Vec<crate::menu_bar::RecentFile>>,
    /// User-defined Git scripts are owned by their starting window and reaped on close.
    pub git_action_processes:
        Mutex<HashMap<String, Arc<crate::commands::git_actions::GitActionProcess>>>,
    /// The agent's browser window (one at a time); cleared when that window is destroyed.
    pub browser: crate::browser::BrowserRegistry,
    /// One file watcher per workspace root (removed when its refcount hits zero).
    pub watchers: Mutex<HashMap<PathBuf, WatchHandle>>,
}

impl AppState {
    pub fn queue_file_open(&self, owner: &str, path: String) {
        let mut pending = self.pending_file_opens.lock();
        let paths = pending.entry(owner.to_string()).or_default();
        if paths.iter().any(|queued| queued == &path) {
            return;
        }
        if paths.len() >= PENDING_FILE_OPEN_LIMIT {
            paths.remove(0);
        }
        paths.push(path);
    }

    pub fn take_file_opens(&self, owner: &str) -> Vec<String> {
        self.pending_file_opens
            .lock()
            .remove(owner)
            .unwrap_or_default()
    }

    #[allow(dead_code)] // macOS-only: Dock folder drops queue here, tests cover it on every host
    pub fn queue_workspace_open(&self, owner: &str, path: String) {
        let mut pending = self.pending_workspace_opens.lock();
        let paths = pending.entry(owner.to_string()).or_default();
        if paths.iter().any(|queued| queued == &path) {
            return;
        }
        if paths.len() >= PENDING_WORKSPACE_OPEN_LIMIT {
            paths.remove(0);
        }
        paths.push(path);
    }

    pub fn take_workspace_opens(&self, owner: &str) -> Vec<String> {
        self.pending_workspace_opens
            .lock()
            .remove(owner)
            .unwrap_or_default()
    }

    /// True while some window has reserved a project but not registered its grant yet. Callers use
    /// it to treat an OS open as a cold start: nothing is open or loading, so the event belongs to
    /// the window that is starting rather than a new project window.
    #[allow(dead_code)] // macOS-only: the folder-open handler reads it, tests cover it on every host
    pub fn has_pending_open(&self) -> bool {
        !self.pending.lock().is_empty()
    }

    /// Serializes the "open project" decision and window creation; dedupe + reserve are safe
    /// while it is held.
    pub fn begin_open(&self) -> parking_lot::MutexGuard<'_, ()> {
        self.opens.lock()
    }

    /// Reserve the project for the window about to be created. Returns the canonicalized path
    /// (no reservation if canonicalization fails).
    pub fn reserve_root(&self, owner: &str, path: &Path) -> Option<PathBuf> {
        let canon = paths::canon(path).ok()?;
        self.pending.lock().insert(canon.clone(), owner.to_string());
        Some(canon)
    }

    /// Drop a reservation (frontend cancel / open failure / window failure). Only our own, never
    /// someone else's.
    pub fn release_pending(&self, owner: &str, path: &Path) {
        let Ok(canon) = paths::canon(path) else {
            return;
        };
        let mut pending = self.pending.lock();
        if pending.get(&canon).map(String::as_str) == Some(owner) {
            pending.remove(&canon);
        }
    }

    /// Does this window hold a reservation with no registered workspace yet (counts when
    /// deciding "blank window")?
    pub fn window_has_pending(&self, owner: &str) -> bool {
        self.pending.lock().values().any(|value| value == owner)
    }

    /// Register a window's hold on a directory. Returns (canonical path, refcount, newly held).
    /// Reopening the same directory in the same window does not count twice.
    pub fn register_root(&self, owner: &str, path: &Path) -> AppResult<(PathBuf, usize, bool)> {
        let canon = paths::canon(path).map_err(|_| {
            AppError::p(
                "workspace.openFailed",
                [("path", path.display().to_string())],
            )
        })?;
        if !canon.is_dir() {
            return Err(AppError::c("fs.notAFolder"));
        }
        let mut grants = self.grants.lock();
        let newly = grants
            .owners
            .entry(owner.to_string())
            .or_default()
            .insert(canon.clone());
        let count = grants.counts.entry(canon.clone()).or_insert(0);
        if newly {
            *count += 1;
        }
        Ok((canon, *count, newly))
    }

    /// Grant one exact file for a window. The parent must exist; the file may be missing so
    /// "Save As" can name a new target. Returns the normalized absolute path.
    pub fn register_file(&self, owner: &str, path: &Path) -> AppResult<PathBuf> {
        let target = paths::normalize_file_target(path).map_err(|e| file_target_error(path, e))?;
        self.file_grants
            .lock()
            .entry(owner.to_string())
            .or_default()
            .insert(target.clone());
        Ok(target)
    }

    /// Release a window's hold on a directory.
    /// Only decrement when this window really held it, so a stale / duplicate close cannot drop
    /// another window's reference.
    pub fn unregister_root(&self, owner: &str, root: &str) -> RootRelease {
        // The frontend sends back the canonical string open_folder gave it, so match exactly.
        // No re-canonicalize: after a delete / rename it fails and the count never drops.
        let path = PathBuf::from(root);
        let mut grants = self.grants.lock();

        let owns = match grants.owners.get_mut(owner) {
            Some(paths) => paths.remove(&path),
            None => false,
        };
        if !owns {
            return RootRelease::NotOwned;
        }
        let owner_empty = grants
            .owners
            .get(owner)
            .map(|paths| paths.is_empty())
            .unwrap_or(false);
        if owner_empty {
            grants.owners.remove(owner);
        }

        let last = match grants.counts.get_mut(&path) {
            Some(count) => {
                *count = count.saturating_sub(1);
                *count == 0
            }
            // Count and ownership disagree: treat as unused so the caller also stops the watcher
            None => true,
        };
        let released = if last {
            grants.counts.remove(&path);
            RootRelease::Last
        } else {
            RootRelease::StillHeld
        };
        drop(grants);
        self.live.stop_matching(Some(owner), Some(&path));
        crate::commands::git_graph::cancel_matching(
            self,
            Some(owner),
            Some(&path.to_string_lossy()),
        );
        released
    }

    /// Project roots open in any window (deduped + sorted by path; sorting is only for stable
    /// output, the caller decides display order).
    pub fn open_roots(&self) -> Vec<PathBuf> {
        let grants = self.grants.lock();
        let mut roots: Vec<PathBuf> = grants.counts.keys().cloned().collect();
        roots.sort();
        roots
    }

    /// Project roots open in any window, paired with the window label holding each one (one row
    /// per root for the macOS menu-bar popup). Two windows sharing a root produce two rows.
    pub fn window_entries(&self) -> Vec<(String, PathBuf)> {
        let grants = self.grants.lock();
        let mut entries: Vec<(String, PathBuf)> = grants
            .owners
            .iter()
            .flat_map(|(owner, paths)| {
                let mut owned: Vec<PathBuf> = paths.iter().cloned().collect();
                owned.sort();
                owned.into_iter().map(move |path| (owner.clone(), path))
            })
            .collect();
        entries.sort_by(|a, b| a.1.cmp(&b.1).then(a.0.cmp(&b.0)));
        entries
    }

    /// Replace the frontend-owned recent-file list, deduplicating by (root, rel) in arrival order.
    pub fn set_menu_bar_recent_files(&self, files: Vec<crate::menu_bar::RecentFile>) {
        let mut seen: HashSet<(String, String)> = HashSet::new();
        let mut list: Vec<crate::menu_bar::RecentFile> = Vec::new();
        for file in files {
            let key = (file.root.clone(), file.rel.clone());
            if file.root.is_empty() || file.rel.is_empty() || !seen.insert(key) {
                continue;
            }
            list.push(file);
            if list.len() >= crate::menu_bar::MAX_RECENT_FILES {
                break;
            }
        }
        *self.menu_bar_recent_files.lock() = list;
    }

    /// Snapshot of the recent-file list, most recent first.
    pub fn menu_bar_recent_files(&self) -> Vec<crate::menu_bar::RecentFile> {
        self.menu_bar_recent_files.lock().clone()
    }

    /// Which window has this directory open: a new window opening an open project just focuses it.
    /// Exact root only — a subdirectory is another project; use split tabs to view one repo twice.
    pub fn owner_window_of(&self, path: &Path) -> Option<String> {
        let canon = paths::canon(path).ok()?;
        // A window still opening wins: no grant yet, but the project is already its own
        if let Some(owner) = self.pending.lock().get(&canon) {
            return Some(owner.clone());
        }
        let grants = self.grants.lock();
        grants
            .owners
            .iter()
            .find(|(_, paths)| paths.contains(&canon))
            .map(|(owner, _)| owner.clone())
    }

    /// Does this window still hold any directory (decides whether to reset the window title)?
    pub fn window_has_roots(&self, owner: &str) -> bool {
        self.grants
            .lock()
            .owners
            .get(owner)
            .map(|paths| !paths.is_empty())
            .unwrap_or(false)
    }

    /// Window destroyed: release every directory it held and stop the watchers nobody uses.
    pub fn release_window(&self, owner: &str) {
        self.kill_window_git_actions(owner);
        crate::commands::git_graph::cancel_matching(self, Some(owner), None);
        self.live.stop_matching(Some(owner), None);
        self.pending_file_opens.lock().remove(owner);
        self.pending_workspace_opens.lock().remove(owner);
        // Also clear reservations without a grant, or a dead window keeps holding projects
        self.pending.lock().retain(|_, value| value != owner);
        // External files have no watcher/refcount: the window owns them outright.
        self.file_grants.lock().remove(owner);
        let zero = {
            let mut grants = self.grants.lock();
            let Some(paths) = grants.owners.remove(owner) else {
                return;
            };
            let mut zero: Vec<PathBuf> = Vec::new();
            for path in paths {
                let last = match grants.counts.get_mut(&path) {
                    Some(count) => {
                        *count = count.saturating_sub(1);
                        *count == 0
                    }
                    None => true,
                };
                if last {
                    zero.push(path);
                }
            }
            for path in &zero {
                grants.counts.remove(path);
            }
            zero
        };
        if zero.is_empty() {
            return;
        }

        // grants is released before taking watchers, avoiding a lock-order issue with open_folder
        let mut watchers = self.watchers.lock();
        for path in zero {
            if let Some(handle) = watchers.remove(&path) {
                handle.stop();
            }
        }
    }

    /// Validate and return the canonicalized workspace root, or the exact path of a granted
    /// external file. Missing paths are only valid when they match a registered file grant (the
    /// "Save As" target that does not exist yet).
    pub fn authorize(&self, root: &str) -> AppResult<PathBuf> {
        if root.is_empty() {
            return Err(AppError::c("workspace.notOpen"));
        }
        let requested = Path::new(root);
        let canon = match paths::canon(requested) {
            Ok(path) => path,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let target = paths::normalize_file_target(requested)
                    .map_err(|e| file_target_error(requested, e))?;
                if self
                    .file_grants
                    .lock()
                    .values()
                    .any(|paths| paths.contains(&target))
                {
                    return Ok(target);
                }
                return Err(AppError::c("workspace.notAuthorized"));
            }
            Err(_) => return Err(AppError::c("workspace.inaccessible")),
        };
        if self.grants.lock().counts.contains_key(&canon)
            || self
                .file_grants
                .lock()
                .values()
                .any(|paths| paths.contains(&canon))
        {
            return Ok(canon);
        }
        Err(AppError::c("workspace.notAuthorized"))
    }

    pub fn authorize_window(&self, owner: &str, root: &str) -> AppResult<PathBuf> {
        let path = self.authorize(root)?;
        if self
            .grants
            .lock()
            .owners
            .get(owner)
            .is_some_and(|roots| roots.contains(&path))
            || self
                .file_grants
                .lock()
                .get(owner)
                .is_some_and(|files| files.contains(&path))
        {
            return Ok(path);
        }
        Err(AppError::c("workspace.notAuthorized"))
    }

    pub fn kill_all_watchers(&self) {
        let handles: Vec<WatchHandle> = self.watchers.lock().drain().map(|(_, h)| h).collect();
        for handle in handles {
            handle.stop();
        }
    }

    pub fn kill_all_ptys(&self) {
        let sessions: Vec<Arc<PtySession>> = self.ptys.lock().drain().map(|(_, v)| v).collect();
        for s in sessions {
            s.kill();
        }
    }

    /// Stop every agent CLI (app exit).
    pub fn kill_all_agent_turns(&self, app: &tauri::AppHandle) {
        let mut turns = self.agent_turns.lock();
        kill_turns(app, &mut turns, None);
    }

    /// Reap the agent turns a destroyed window started.
    pub fn kill_window_agent_turns(&self, app: &tauri::AppHandle, owner: &str) {
        let mut turns = self.agent_turns.lock();
        kill_turns(app, &mut turns, Some(owner));
    }

    /// Reap user-defined Git scripts a destroyed window started.
    pub fn kill_window_git_actions(&self, owner: &str) {
        let mut processes = self.git_action_processes.lock();
        crate::commands::git_actions::kill_processes(&mut processes, Some(owner));
    }

    /// Stop every Git action process before application shutdown.
    pub fn kill_all_git_actions(&self) {
        let mut processes = self.git_action_processes.lock();
        crate::commands::git_actions::kill_processes(&mut processes, None);
    }

    /// Reap the terminals a destroyed window opened.
    /// Otherwise the shell keeps running after the window closes and its reader keeps pushing data.
    pub fn kill_window_ptys(&self, owner: &str) {
        let mut ptys = self.ptys.lock();
        let ids: Vec<String> = ptys
            .iter()
            .filter(|(_, session)| session.owner == owner)
            .map(|(id, _)| id.clone())
            .collect();
        let sessions: Vec<Arc<PtySession>> = ids.iter().filter_map(|id| ptys.remove(id)).collect();
        drop(ptys);
        for s in sessions {
            s.kill();
        }
    }
}

fn file_target_error(path: &Path, error: paths::FileTargetError) -> AppError {
    match error {
        paths::FileTargetError::Relative | paths::FileTargetError::Invalid => {
            AppError::p("path.invalid", [("path", path.display().to_string())])
        }
        paths::FileTargetError::NotFile => {
            AppError::p("fs.notAFile", [("path", path.display().to_string())])
        }
        paths::FileTargetError::Symlink => AppError::c("fs.symlinkUnsupported"),
        paths::FileTargetError::Io(err) => AppError::io(path, err),
    }
}

/// Join a relative path onto root; reject absolute paths and `..` to block traversal.
pub fn resolve_in_root(root: &Path, rel: &str) -> AppResult<PathBuf> {
    let mut out = root.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(seg) => out.push(seg),
            Component::CurDir => {}
            _ => return Err(AppError::p("path.invalid", [("path", rel.to_string())])),
        }
    }
    Ok(out)
}

/// Keep symlinks inside the workspace from pointing outside it.
///
/// Look only at the nearest existing ancestor: the target may not exist yet, or may be mid-rename
/// by someone else. This **only checks containment**; existence is left to the real file operation
/// — with `exists()` + `canonicalize()` a rename in between reports a live file as missing.
pub fn assert_inside(root: &Path, path: &Path) -> AppResult<()> {
    // Canonicalize both sides so symlinks cannot escape the root. dunce keeps the Windows `\\?\`
    // prefix for long / non-Unicode paths; the shared comparison treats equivalent prefix forms as equal.
    let root = paths::canon(root)?;
    let mut probe = path;
    loop {
        match paths::canon(probe) {
            Ok(canon) => {
                return if paths::is_inside(&root, &canon) {
                    Ok(())
                } else {
                    Err(AppError::p(
                        "path.outsideWorkspace",
                        [("path", path.display().to_string())],
                    ))
                };
            }
            // This level (or an ancestor) does not exist: keep walking up to the nearest one
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        match probe.parent() {
            Some(p) => probe = p,
            None => return Err(AppError::c("path.invalidEmpty")),
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn queued_file_opens_are_isolated_by_window_and_drained_once() {
        let state = super::AppState::default();
        state.queue_file_open("main", "/tmp/first.txt".into());
        state.queue_file_open("main", "/tmp/first.txt".into());
        state.queue_file_open("main", "/tmp/second.md".into());
        state.queue_file_open("other", "/tmp/other.rs".into());

        assert_eq!(
            state.take_file_opens("main"),
            vec!["/tmp/first.txt", "/tmp/second.md"]
        );
        assert!(state.take_file_opens("main").is_empty());
        assert_eq!(state.take_file_opens("other"), vec!["/tmp/other.rs"]);
    }

    #[test]
    fn queued_workspace_opens_are_isolated_by_window_and_drained_once() {
        let state = super::AppState::default();
        state.queue_workspace_open("main", "/tmp/project-a".into());
        state.queue_workspace_open("main", "/tmp/project-a".into());
        state.queue_workspace_open("main", "/tmp/project-b".into());

        assert_eq!(
            state.take_workspace_opens("main"),
            vec!["/tmp/project-a", "/tmp/project-b"]
        );
        assert!(state.take_workspace_opens("main").is_empty());
    }

    #[test]
    fn pending_open_reports_a_reserved_but_unregistered_project() {
        let state = super::AppState::default();
        let root = std::env::temp_dir().join(format!("tide-pending-open-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();

        assert!(!state.has_pending_open());
        assert!(state.reserve_root("w1", &root).is_some());
        assert!(state.has_pending_open());
        state.release_window("w1");
        assert!(!state.has_pending_open());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn assert_inside_accepts_verbatim_root() {
        let root = std::fs::canonicalize(std::env::temp_dir()).unwrap();
        let path = root.join("tide-assert-inside-test");
        super::assert_inside(&root, &path).unwrap();
    }

    #[test]
    fn file_grants_authorize_exact_missing_targets() {
        let state = super::AppState::default();
        let root = std::env::temp_dir();
        let missing = root.join("tide-file-grant-test-not-created.txt");
        let _ = std::fs::remove_file(&missing);
        let granted = state.register_file("w1", &missing).unwrap();
        assert_eq!(
            state.authorize(granted.to_string_lossy().as_ref()).unwrap(),
            granted
        );
        let sibling = root.join("tide-file-grant-test-sibling.txt");
        assert!(state.authorize(sibling.to_string_lossy().as_ref()).is_err());
        state.release_window("w1");
        assert!(state.authorize(granted.to_string_lossy().as_ref()).is_err());
    }

    fn recent(root: &str, rel: &str, name: &str) -> crate::menu_bar::RecentFile {
        crate::menu_bar::RecentFile {
            root: root.into(),
            rel: rel.into(),
            name: name.into(),
        }
    }

    #[test]
    fn menu_bar_recent_files_dedupe_cap_and_drop_empty_entries() {
        let state = super::AppState::default();
        let mut files: Vec<crate::menu_bar::RecentFile> = (0..10)
            .map(|i| recent("/repo", &format!("src/file{i}.ts"), &format!("file{i}.ts")))
            .collect();
        files.insert(4, recent("/repo", "src/file2.ts", "file2.ts"));
        files.push(recent("/repo", "", "empty.ts"));
        files.push(recent("", "src/x.ts", "x.ts"));
        state.set_menu_bar_recent_files(files);

        let kept = state.menu_bar_recent_files();
        assert!(kept.len() <= super::super::menu_bar::MAX_RECENT_FILES);
        // Deduplicated: one entry per (root, rel)
        let mut seen = std::collections::HashSet::new();
        for file in &kept {
            assert!(!file.rel.is_empty() && !file.root.is_empty());
            assert!(seen.insert((file.root.clone(), file.rel.clone())));
        }
        // Cap applied to deduped length
        assert_eq!(kept.len(), super::super::menu_bar::MAX_RECENT_FILES);
    }

    #[test]
    fn window_entries_list_one_row_per_open_project_window() {
        let state = super::AppState::default();
        let root_a = std::env::temp_dir().join(format!("tide-windows-a-{}", std::process::id()));
        let root_b = std::env::temp_dir().join(format!("tide-windows-b-{}", std::process::id()));
        std::fs::create_dir_all(&root_a).unwrap();
        std::fs::create_dir_all(&root_b).unwrap();
        let root_a = std::fs::canonicalize(root_a).unwrap();
        let root_b = std::fs::canonicalize(root_b).unwrap();

        assert!(state.window_entries().is_empty());
        state.register_root("w1", &root_a).unwrap();
        state.register_root("w2", &root_b).unwrap();
        // Two windows sharing one root produce two rows
        state.register_root("w2", &root_a).unwrap();
        let entries = state.window_entries();
        assert_eq!(entries.len(), 3);
        assert!(entries.contains(&(format!("w2"), root_a.clone())));

        state.release_window("w2");
        assert_eq!(state.window_entries().len(), 1);

        let _ = std::fs::remove_dir_all(&root_a);
        let _ = std::fs::remove_dir_all(&root_b);
    }
}
