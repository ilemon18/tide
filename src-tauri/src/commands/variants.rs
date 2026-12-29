use super::git::{ensure_no_operation, run_text_limited, run_with_timeout_and_hooks_disabled};
use crate::{
    error::{AppError, AppResult},
    paths,
    state::AppState,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Instant;
use tauri::{Manager, State};

#[derive(Serialize, Deserialize)]
pub struct Saved {
    id: String,
    base: String,
    target: String,
}

fn registry(app: &tauri::AppHandle, root: &Path) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| invalid())?
        .join("worktrees");
    let file = dir.join(format!(
        "{:x}.json",
        Sha256::digest(root.to_str().ok_or_else(invalid)?.as_bytes())
    ));
    if dir.is_symlink() || file.is_symlink() || paths::is_inside(root, &file) {
        return Err(invalid());
    }
    std::fs::create_dir_all(&dir).map_err(|e| AppError::io(&dir, e))?;
    Ok(file)
}
fn load(file: &Path) -> AppResult<Vec<Saved>> {
    if !file.exists() {
        return Ok(vec![]);
    }
    if file.metadata().map_or(true, |m| m.len() > 4 * 1024 * 1024) {
        return Err(invalid());
    }
    let bytes = std::fs::read(file).map_err(|e| AppError::io(file, e))?;
    serde_json::from_slice(&bytes).map_err(|_| invalid())
}
fn save(file: &Path, items: &[Saved]) -> AppResult<()> {
    paths::write_atomic(file, &serde_json::to_vec(items).map_err(|_| invalid())?)
        .map_err(|e| AppError::io(file, e))
}
#[tauri::command(async)]
pub fn variant_list(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
) -> AppResult<Vec<Saved>> {
    let root = state.authorize_window(window.label(), &root)?;
    load(&registry(&app, &root)?)
}

type Drafts = HashMap<PathBuf, (Instant, String)>;
static DRAFTS: std::sync::LazyLock<parking_lot::Mutex<Drafts>> =
    std::sync::LazyLock::new(Default::default);

#[tauri::command(async)]
pub fn variant_draft(
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
) -> AppResult<Option<String>> {
    let root = state.authorize_window(window.label(), &root)?;
    Ok(DRAFTS
        .lock()
        .remove(&root)
        .filter(|(time, _)| time.elapsed().as_secs() < 120)
        .map(|(_, text)| text))
}

static MUTATION: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn git(root: &str, args: &[&str]) -> AppResult<String> {
    let (ok, text) = run_text_limited(root, args, 128 * 1024)?;
    if ok {
        Ok(text.trim_end_matches(['\n', '\r']).to_owned())
    } else {
        Err(AppError::new(text))
    }
}
fn invalid() -> AppError {
    AppError::c("path.invalidEmpty")
}
fn branch(root: &str) -> AppResult<String> {
    git(root, &["symbolic-ref", "--short", "HEAD"])
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Report {
    provider: String,
    model: String,
    dirty: bool,
    running: bool,
    pending: usize,
    checks: Vec<[String; 2]>,
}
type Reports = HashMap<PathBuf, (String, Report)>;
static REPORTS: std::sync::LazyLock<parking_lot::Mutex<Reports>> =
    std::sync::LazyLock::new(Default::default);

#[tauri::command(async)]
pub fn variant_report(
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    report: Report,
) -> AppResult<()> {
    let root = state.authorize_window(window.label(), &root)?;
    if report.model.len() > 1024
        || report.provider.len() > 1024
        || report.checks.len() > 32
        || report.checks.iter().flatten().any(|s| s.len() > 4096)
    {
        return Err(invalid());
    }
    let mut reports = REPORTS.lock();
    reports.retain(|path, (owner, _)| {
        state
            .authorize_window(owner, &path.to_string_lossy())
            .is_ok()
    });
    reports.insert(root, (window.label().into(), report));
    Ok(())
}

#[derive(Serialize)]
pub struct Variant {
    report: Option<Report>,
    id: String,
    path: String,
    base: String,
    head: String,
    branch: String,
    changes: String,
    status: String,
}

#[tauri::command(async)]
pub fn variant(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    action: String,
    id: String,
    base: String,
    prompt: Option<String>,
    expected: Option<[String; 2]>,
) -> AppResult<Variant> {
    let root_path = state.authorize_window(window.label(), &root)?;
    let root = root_path.to_str().ok_or_else(invalid)?;
    let _guard = MUTATION.lock();
    if !git(root, &["rev-parse", "--show-prefix"])?.is_empty() {
        return Err(invalid());
    }
    let head = git(root, &["rev-parse", "--verify", "HEAD"])?;
    let target = branch(root)?;
    if action == "base" {
        return Ok(Variant {
            report: None,
            id,
            path: root.into(),
            base: head.clone(),
            head,
            branch: target,
            changes: String::new(),
            status: git(root, &["status", "--porcelain"])?,
        });
    }
    if !matches!(base.len(), 40 | 64) || !base.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid());
    }
    let id = if action == "create" {
        uuid::Uuid::new_v4().simple().to_string()
    } else {
        id
    };
    if id.len() != 32 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid());
    }
    let file = registry(&app, &root_path)?;
    let mut items = load(&file)?;
    let saved = items.iter().find(|item| item.id == id && item.base == base);
    if action != "create" && saved.is_none() {
        return Err(invalid());
    }
    let original = saved.map(|s| s.target.clone());
    let name = format!("tide/{id}");
    let folder = root_path
        .parent()
        .ok_or_else(invalid)?
        .join(format!("tide-{id}"));
    let path = folder.to_str().ok_or_else(invalid)?;
    if action == "create" {
        ensure_no_operation(root)?;
        if head != base || folder.try_exists().unwrap_or(true) || folder.is_symlink() {
            return Err(AppError::c("git.stagedChanged"));
        }
        items.push(Saved {
            id: id.clone(),
            base: base.clone(),
            target: target.clone(),
        });
        save(&file, &items)?;
        let (ok, out) = run_with_timeout_and_hooks_disabled(
            root,
            &["worktree", "add", "-b", &name, path, &base],
            std::time::Duration::from_secs(60),
        )?;
        if !ok {
            if !folder.exists() {
                items.pop();
                save(&file, &items)?;
            }
            return Err(AppError::new(out));
        }
    }
    if folder.is_symlink()
        || paths::canon(&folder).ok().as_deref() != Some(folder.as_path())
        || branch(path)? != name
    {
        return Err(invalid());
    }
    let common = |cwd: &str| -> AppResult<_> {
        let value = git(
            cwd,
            &["rev-parse", "--path-format=absolute", "--git-common-dir"],
        )?;
        paths::canon(Path::new(&value)).map_err(|_| invalid())
    };
    if common(root)? != common(path)? {
        return Err(invalid());
    }
    git(path, &["merge-base", "--is-ancestor", &base, "HEAD"])?;
    let report = REPORTS
        .lock()
        .get(&folder)
        .filter(|(owner, _)| state.authorize_window(owner, path).is_ok())
        .map(|(_, r)| r.clone());
    let result = Variant {
        report,
        id,
        path: path.into(),
        base: base.clone(),
        branch: name,
        head: git(path, &["rev-parse", "HEAD"])?,
        changes: if action == "patch" {
            git(
                path,
                &[
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    &base,
                    "--",
                ],
            )?
        } else {
            git(
                path,
                &[
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--stat",
                    &base,
                    "--",
                ],
            )?
        },
        status: git(path, &["status", "--porcelain", "--untracked-files=all"])?,
    };
    if action == "open" {
        let _open = state.begin_open();
        if let Some(prompt) = prompt.filter(|p| !p.trim().is_empty() && p.len() <= 32768) {
            if state.owner_window_of(&folder).is_none() {
                let mut drafts = DRAFTS.lock();
                drafts.retain(|_, (t, _)| t.elapsed().as_secs() < 120);
                if drafts.len() < 16 {
                    drafts.insert(folder.clone(), (Instant::now(), prompt));
                }
            }
        }
    }
    if action == "merge" {
        let expected = expected.as_ref().ok_or_else(invalid)?;
        if expected[0] != head || expected[1] != result.head || original.as_ref() != Some(&target) {
            return Err(AppError::c("git.stagedChanged"));
        }
        ensure_no_operation(path)?;
        let owner = state.owner_window_of(&folder);
        if state
            .agent_turns
            .lock()
            .values()
            .any(|turn| Some(&turn.owner) == owner.as_ref() || turn.owner == window.label())
            || (owner.is_some() && result.report.is_none())
            || result.report.as_ref().is_some_and(|r| r.running || r.dirty)
            || !result.status.is_empty()
        {
            return Err(AppError::c("git.branchDirty"));
        }
        super::git_ui::integrate_branch(
            &root_path,
            &super::git_ui::BranchTarget {
                name: result.branch.clone(),
                kind: "local".into(),
            },
            false,
            None,
        )?;
    }
    if action == "remove" {
        if expected.as_ref().map(|pair| &pair[1]) != Some(&result.head) {
            return Err(AppError::c("git.stagedChanged"));
        }
        let _open = state.begin_open();
        ensure_no_operation(path)?;
        if state.owner_window_of(&folder).is_some()
            || state
                .open_roots()
                .iter()
                .any(|p| paths::is_inside(&folder, p))
            || !git(
                path,
                &[
                    "status",
                    "--porcelain",
                    "--ignored",
                    "--untracked-files=all",
                ],
            )?
            .is_empty()
        {
            return Err(AppError::c("git.branchDirty"));
        }
        let (ok, out) = run_with_timeout_and_hooks_disabled(
            root,
            &["worktree", "remove", "--", path],
            std::time::Duration::from_secs(60),
        )?;
        if !ok {
            return Err(AppError::new(out));
        }
        items.retain(|i| i.id != result.id);
        save(&file, &items)?;
        DRAFTS.lock().remove(&folder);
        REPORTS.lock().remove(&folder);
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_repo::TestRepo;

    #[test]
    fn worktree_changes_stay_out_of_the_base_and_removal_preserves_the_branch() {
        let repo = TestRepo::new();
        repo.write("base", "original");
        let base = repo.commit("start");
        let folder = repo.root.join("work");
        let path = folder.to_str().unwrap();
        repo.git(&["worktree", "add", "-b", "tide/test", path, &base]);
        assert_eq!(branch(path).unwrap(), "tide/test");
        std::fs::write(folder.join("base"), "changed").unwrap();
        assert!(git(path, &["diff", "--stat", &base])
            .unwrap()
            .contains("base"));
        assert_eq!(
            std::fs::read_to_string(repo.root.join("base")).unwrap(),
            "original"
        );
        assert!(git(repo.path(), &["worktree", "remove", path]).is_err());
        std::fs::write(folder.join("base"), "original").unwrap();
        repo.git(&["worktree", "remove", path]);
        assert_eq!(git(repo.path(), &["rev-parse", "tide/test"]).unwrap(), base);
    }
}
