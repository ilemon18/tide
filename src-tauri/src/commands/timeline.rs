use crate::{
    error::{AppError, AppResult},
    paths,
    state::AppState,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State};

const FILE: u64 = 1024 * 1024;
const LIMIT: u64 = 100 * FILE;
const AGE: u64 = 14 * 86400 * 1000;
static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Serialize, Deserialize)]
struct Entry {
    #[serde(default)]
    agent: bool,
    #[serde(default)]
    auto: bool,
    rel: String,
    time: u64,
    hash: String,
    size: u64,
}
#[derive(Default, Serialize, Deserialize)]
pub struct Timeline {
    enabled: bool,
    #[serde(default)]
    excluded: Vec<String>,
    items: Vec<Entry>,
    #[serde(skip_deserializing)]
    text: Option<String>,
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn directory(app: &AppHandle, root: &Path) -> Option<PathBuf> {
    let base = app.path().app_local_data_dir().ok()?.join("timeline");
    let dir = base.join(digest(root.to_str()?.as_bytes()));
    if base.is_symlink() || dir.is_symlink() || paths::is_inside(root, &dir) {
        return None;
    }
    Some(dir)
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn eligible(rel: &str) -> bool {
    let name = rel.to_ascii_lowercase();
    !name.is_empty()
        && !name.split(['/', '\\']).any(|p| {
            p.starts_with('.')
                || matches!(p, "node_modules" | "target" | "id_rsa" | "id_ed25519")
                || [
                    "secret",
                    "credential",
                    "password",
                    ".pem",
                    ".key",
                    ".p12",
                    ".pfx",
                ]
                .iter()
                .any(|s| p.contains(s))
        })
}
fn load(dir: &Path) -> AppResult<Timeline> {
    let file = dir.join("index.json");
    if !file.exists() {
        return Ok(Timeline::default());
    }
    if file.is_symlink() || file.metadata().map_or(true, |m| m.len() > 8 * FILE) {
        return Err(AppError::c("path.invalidEmpty"));
    }
    let data = fs::read(&file).map_err(|e| AppError::io(&file, e))?;
    let mut index: Timeline =
        serde_json::from_slice(&data).map_err(|_| AppError::c("path.invalidEmpty"))?;
    index.items.retain(|i| {
        i.hash.len() == 64 && i.hash.bytes().all(|b| b.is_ascii_hexdigit()) && i.size <= FILE
    });
    Ok(index)
}
fn persist(dir: &Path, index: &mut Timeline, clear: bool) -> AppResult<()> {
    let mut bytes = 0;
    let mut removed = Vec::new();
    let cutoff = now().saturating_sub(AGE);
    let mut count = 0;
    index.items.retain(|i| {
        bytes += i.size;
        count += 1;
        let keep = !clear && i.time >= cutoff && bytes <= LIMIT && count <= 1500;
        if !keep {
            removed.push(i.hash.clone())
        }
        keep
    });
    let file = dir.join("index.json");
    let data = serde_json::to_vec(index).map_err(|_| AppError::c("path.invalidEmpty"))?;
    paths::write_atomic(&file, &data).map_err(|e| AppError::io(&file, e))?;
    for hash in removed {
        if !index.items.iter().any(|i| i.hash == hash) {
            let _ = fs::remove_file(dir.join(hash));
        }
    }
    Ok(())
}

fn allowed(root: &Path, rel: &str) -> bool {
    if !eligible(rel) || rel.len() > 1024 {
        return false;
    }
    if !super::fs::looks_like_repo(root) {
        return true;
    }
    let Ok(status) = crate::proc::command("git")
        .arg("-C")
        .arg(root)
        .args(["check-ignore", "--quiet", "--no-index", "--", rel])
        .output()
    else {
        return false;
    };
    status.status.code() == Some(1)
}

fn store(dir: &Path, rel: &str, versions: &[&str], agent: bool, auto: bool) {
    let _guard = LOCK.lock();
    let Ok(mut index) = load(dir) else { return };
    if !index.enabled
        || index
            .excluded
            .iter()
            .any(|v| rel == v || rel.starts_with(&format!("{v}/")))
    {
        return;
    }
    let mut changed = false;
    let mut replaced = None;
    for (position, text) in versions.iter().enumerate() {
        if text.len() > FILE as usize || text.contains('\0') {
            continue;
        }
        let hash = digest(text.as_bytes());
        if index
            .items
            .iter()
            .find(|i| i.rel == rel)
            .is_some_and(|i| i.hash == hash)
        {
            continue;
        }
        if paths::write_atomic(&dir.join(&hash), text.as_bytes()).is_err() {
            continue;
        }
        let time = now();
        let auto = auto && position + 1 == versions.len();
        if auto {
            if let Some(pos) = index.items.iter().position(|i| i.rel == rel) {
                let prev = &index.items[pos];
                if prev.auto && prev.time / 60000 == time / 60000 {
                    replaced = Some(index.items.remove(pos).hash);
                }
            }
        }
        index.items.insert(
            0,
            Entry {
                agent,
                auto,
                rel: rel.into(),
                time,
                hash,
                size: text.len() as u64,
            },
        );
        changed = true;
    }
    if changed && persist(dir, &mut index, false).is_ok() {
        if let Some(hash) = replaced {
            if !index.items.iter().any(|i| i.hash == hash) {
                let _ = fs::remove_file(dir.join(hash));
            }
        }
    }
}

pub(super) fn before(
    app: &AppHandle,
    root: &Path,
    rel: &str,
    path: &Path,
) -> Option<(PathBuf, Option<String>)> {
    let dir = directory(app, root)?;
    if rel.is_empty()
        || !dir.join("index.json").is_file()
        || !load(&dir).ok()?.enabled
        || !allowed(root, rel)
        || path.is_symlink()
    {
        return None;
    }
    let old = path
        .symlink_metadata()
        .ok()
        .filter(|m| m.is_file() && m.len() <= FILE)
        .and_then(|_| fs::read_to_string(path).ok());
    Some((dir, old))
}

pub(super) fn record(
    before: Option<(PathBuf, Option<String>)>,
    rel: &str,
    after: Option<&str>,
    auto: bool,
) {
    if let Some((dir, old)) = before {
        let texts: Vec<_> = old.as_deref().into_iter().chain(after).collect();
        store(&dir, rel, &texts, false, auto);
    }
}

fn blob(root: &str, tree: &str, rel: &str) -> Option<String> {
    let spec = format!("{tree}:./{rel}");
    let (ok, size) = super::git::run_text_limited(root, &["cat-file", "-s", &spec], 32).ok()?;
    if !ok || size.trim().parse::<u64>().ok()? > FILE {
        return None;
    }
    let (ok, text) =
        super::git::run_text_limited(root, &["cat-file", "blob", &spec], FILE as usize).ok()?;
    (ok && !text.contains(['\0', '\u{fffd}'])).then_some(text)
}

pub(super) fn agent_versions(app: &AppHandle, root: &Path, changes: &super::git::TurnChanges) {
    let Some(dir) = directory(app, root) else {
        return;
    };
    if changes.truncated || !load(&dir).is_ok_and(|i| i.enabled) {
        return;
    }
    let Some(after) = changes.snapshot.after_worktree.as_ref() else {
        return;
    };
    let Some(cwd) = root.to_str() else { return };
    for file in changes.files.iter().filter(|f| !f.binary).take(32) {
        if !load(&dir).is_ok_and(|i| i.enabled) {
            break;
        }
        let old = file.old_path.as_ref().unwrap_or(&file.path);
        if !allowed(root, &file.path) || (old != &file.path && !allowed(root, old)) {
            continue;
        }
        let versions = [
            blob(cwd, &changes.snapshot.worktree, old),
            blob(cwd, after, &file.path),
        ];
        let texts: Vec<_> = versions.iter().filter_map(|v| v.as_deref()).collect();
        store(&dir, &file.path, &texts, true, false)
    }
}

#[tauri::command(async)]
pub fn timeline_commits(
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    rel: String,
    sha: Option<String>,
) -> AppResult<String> {
    let root = state.authorize_window(window.label(), &root)?;
    let path = crate::state::resolve_in_root(&root, &rel)?;
    crate::state::assert_inside(&root, &path)?;
    let cwd = root
        .to_str()
        .ok_or_else(|| AppError::c("path.invalidEmpty"))?;
    let (ok, log) = super::git::run_text_limited(
        cwd,
        &[
            "--literal-pathspecs",
            "log",
            "-30",
            "--format=%H %cs %s",
            "--",
            &rel,
        ],
        32768,
    )?;
    if !ok {
        return Err(AppError::new(log));
    }
    let Some(sha) = sha else { return Ok(log) };
    if !matches!(sha.len(), 40 | 64)
        || !sha.bytes().all(|b| b.is_ascii_hexdigit())
        || !log.lines().any(|l| l.starts_with(&format!("{sha} ")))
    {
        return Err(AppError::c("git.stagedChanged"));
    }
    blob(cwd, &sha, &rel).ok_or_else(|| AppError::c("git.readFailed"))
}

#[tauri::command(async)]
pub fn timeline(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    action: String,
    hash: Option<String>,
) -> AppResult<Timeline> {
    let root = state.authorize_window(window.label(), &root)?;
    let dir = directory(&app, &root)
        .filter(|_| root.is_dir())
        .ok_or_else(|| AppError::c("path.invalidEmpty"))?;
    let _guard = LOCK.lock();
    let mut index = load(&dir)?;
    if action == "enable" {
        fs::create_dir_all(&dir).map_err(|e| AppError::io(&dir, e))?;
        index.enabled = true;
    }
    if action == "disable" {
        index.enabled = false
    }
    if action == "exclude" {
        let value = hash.as_deref().unwrap_or_default();
        if value.len() > 4096 {
            return Err(AppError::c("path.invalidEmpty"));
        }
        index.excluded = value
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .collect();
    }
    if dir.exists()
        && (!matches!(action.as_str(), "read" | "list")
            || index
                .items
                .iter()
                .any(|v| v.time < now().saturating_sub(AGE)))
    {
        persist(&dir, &mut index, action == "clear")?
    }
    if let Some(hash) = hash.filter(|_| action == "read") {
        let path = dir.join(&hash);
        if !index.items.iter().any(|i| i.hash == hash)
            || path.is_symlink()
            || path.metadata().map_or(true, |m| m.len() > FILE)
        {
            return Err(AppError::c("path.invalidEmpty"));
        }
        let text = fs::read_to_string(&path).map_err(|e| AppError::io(&path, e))?;
        if digest(text.as_bytes()) != hash {
            return Err(AppError::c("path.invalidEmpty"));
        }
        index.text = Some(text);
    }
    Ok(index)
}

pub(super) fn renamed(app: &AppHandle, root: &Path, from: &str, to: &str) {
    let Some(dir) = directory(app, root) else {
        return;
    };
    if !dir.join("index.json").is_file() || !eligible(to) {
        return;
    }
    let _guard = LOCK.lock();
    let Ok(mut index) = load(&dir) else { return };
    if !index.enabled {
        return;
    }
    let prefix = format!("{from}/");
    for item in &mut index.items {
        if item.rel == from {
            item.rel = to.to_string()
        } else if let Some(suffix) = item.rel.strip_prefix(&prefix) {
            item.rel = format!("{to}/{suffix}")
        }
    }
    let _ = persist(&dir, &mut index, false);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_repo::TestRepo;

    #[test]
    fn deduplicates_adjacent_versions_and_clears_shared_content() {
        let repo = TestRepo::new();
        let dir = repo.root.join("history");
        fs::create_dir(&dir).unwrap();
        let mut index = Timeline {
            enabled: true,
            ..Default::default()
        };
        persist(&dir, &mut index, false).unwrap();
        store(&dir, "a", &["a", "b", "b"], false, false);
        store(&dir, "b", &["b"], true, false);
        let mut index = load(&dir).unwrap();
        assert_eq!(index.items.len(), 3);
        index.items[1].time = 0;
        persist(&dir, &mut index, false).unwrap();
        let path = dir.join(digest(b"b"));
        assert!(path.exists());
        persist(&dir, &mut index, true).unwrap();
        assert!(!path.exists());
        assert!(load(&dir).unwrap().items.is_empty());
    }

    #[test]
    fn excludes_private_and_generated_paths() {
        for path in [
            ".env.local",
            "cert.KEY",
            "a/.git/config",
            "node_modules/a",
            "x/credentials.json",
        ] {
            assert!(!super::eligible(path));
        }
        assert!(super::eligible("src/editor.ts"));
    }
}
