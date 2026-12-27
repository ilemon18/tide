use super::git::{read_status, run_text_with_timeout, run_with_timeout, NET_TIMEOUT};
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::State;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryRef {
    name: String,
    kind: String,
    sha: String,
    upstream: String,
    ahead: u32,
    behind: u32,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryRefs {
    head: String,
    current: String,
    refs: Vec<RepositoryRef>,
    remotes: Vec<super::git_config::GitRemote>,
    tag_snapshot: String,
}
fn repository_refs(
    root: &str,
    cancel: Option<&std::sync::atomic::AtomicBool>,
) -> AppResult<RepositoryRefs> {
    use super::git_graph::{bounded, limits, strings};
    use sha2::{Digest, Sha256};
    let bytes = bounded(
        root,
        &strings(&[
            "for-each-ref",
            "--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(symref)%00%(upstream:track)",
            "refs/heads/",
            "refs/remotes/",
            "refs/tags/",
        ]),
        limits().normal.output_bytes,
        cancel,
    )?;
    let mut refs = Vec::new();
    let mut tags = Sha256::new();
    for line in String::from_utf8_lossy(&bytes).lines() {
        let fields: Vec<_> = line.split('\0').collect();
        if fields.len() != 5 || !fields[3].is_empty() {
            continue;
        }
        if fields[0].starts_with("refs/tags/") {
            tags.update(line.as_bytes());
            tags.update([0]);
            continue;
        }
        let (name, kind) = if let Some(name) = fields[0].strip_prefix("refs/heads/") {
            (name, "local")
        } else if let Some(name) = fields[0].strip_prefix("refs/remotes/") {
            (name, "remote")
        } else {
            continue;
        };
        let (ahead, behind) = super::git_graph::tracking_counts(fields[4]);
        refs.push(RepositoryRef {
            name: name.into(),
            kind: kind.into(),
            sha: fields[1].into(),
            upstream: fields[2].into(),
            ahead,
            behind,
        });
        if refs.len() > limits().normal.refs {
            return Err(AppError::c("git.outputLimit"));
        }
    }
    let (ok, head) = run_text_with_timeout(root, &["rev-parse", "--verify", "HEAD"])?;
    Ok(RepositoryRefs {
        head: if ok {
            head.trim().into()
        } else {
            String::new()
        },
        current: current(root).unwrap_or_default(),
        refs,
        remotes: super::git_config::remotes(root)?,
        tag_snapshot: format!("{:x}", tags.finalize()),
    })
}
#[tauri::command(async)]
pub fn git_repository_refs(
    state: State<'_, AppState>,
    window: tauri::Window,
    root: String,
    request_id: String,
) -> AppResult<RepositoryRefs> {
    let root = state.authorize(&root)?.to_string_lossy().into_owned();
    let guard = super::git_graph::read_job(&state, &window, &root, &request_id)?;
    repository_refs(&root, Some(&guard.job.cancel))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushBranch {
    local: String,
    remote: String,
    sha: String,
    remote_sha: Option<String>,
    track: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushSelection {
    remote: String,
    expected_url: String,
    branches: Vec<PushBranch>,
    tags: bool,
    tag_snapshot: String,
    force: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushSelectionResult {
    output: String,
    tracking_error: Option<AppError>,
}
fn push_selection(root: &str, request: &PushSelection) -> AppResult<PushSelectionResult> {
    use super::git_graph::{bounded, strings, valid_sha};
    let snapshot = repository_refs(root, None)?;
    if !snapshot
        .remotes
        .iter()
        .any(|remote| remote.name == request.remote && remote.url == request.expected_url)
    {
        return Err(AppError::c("git.graphChanged"));
    }
    if request.branches.is_empty() && !request.tags
        || request.branches.len() > super::git_graph::limits().normal.refs
    {
        return Err(AppError::c("git.invalidQuery"));
    }
    if request.tags && snapshot.tag_snapshot != request.tag_snapshot {
        return Err(AppError::c("git.graphChanged"));
    }
    let mut args = super::git::submodule_push_prefix(root)?;
    args.extend(strings(&[
        "-c",
        "push.followTags=false",
        "push",
        "--atomic",
        "--porcelain",
    ]));
    let mut destinations = std::collections::HashSet::new();
    for item in &request.branches {
        validate_name(root, &item.local)?;
        validate_name(root, &item.remote)?;
        valid_sha(&item.sha)?;
        if !snapshot.refs.iter().any(|reference| {
            reference.kind == "local" && reference.name == item.local && reference.sha == item.sha
        }) || !destinations.insert(item.remote.clone())
        {
            return Err(AppError::c("git.graphChanged"));
        }
        if request.force {
            let reference = format!("{}/{}", request.remote, item.remote);
            let expected = snapshot
                .refs
                .iter()
                .find(|reference_item| {
                    reference_item.kind == "remote" && reference_item.name == reference
                })
                .map(|reference| reference.sha.as_str());
            if expected != item.remote_sha.as_deref() {
                return Err(AppError::c("git.graphChanged"));
            }
            if let Some(sha) = expected {
                valid_sha(sha)?;
            }
            args.push(format!(
                "--force-with-lease=refs/heads/{}:{}",
                item.remote,
                expected.unwrap_or("")
            ));
        }
    }
    args.extend(["--".into(), request.remote.clone()]);
    args.extend(
        request
            .branches
            .iter()
            .map(|item| format!("{}:refs/heads/{}", item.sha, item.remote)),
    );
    let mut tag_count = 0;
    if request.tags {
        let bytes = bounded(
            root,
            &strings(&[
                "for-each-ref",
                "--format=%(objectname):%(refname)",
                "refs/tags/",
            ]),
            super::git_graph::limits().normal.output_bytes,
            None,
        )?;
        let tags: Vec<_> = String::from_utf8_lossy(&bytes)
            .lines()
            .map(String::from)
            .collect();
        tag_count = tags.len();
        args.extend(tags);
    }
    if request.branches.is_empty() && tag_count == 0 {
        return Err(AppError::c("git.invalidQuery"));
    }
    let output = run(root, args)?;
    let mut tracking_error = None;
    for item in request.branches.iter().filter(|item| item.track) {
        let tracked = (|| -> AppResult<()> {
            if oid(root, &format!("refs/heads/{}", item.local))? != item.sha {
                return Err(AppError::c("git.graphChanged"));
            }
            run(
                root,
                strings(&[
                    "config",
                    "--local",
                    &format!("branch.{}.remote", item.local),
                    &request.remote,
                ]),
            )?;
            run(
                root,
                strings(&[
                    "config",
                    "--local",
                    &format!("branch.{}.merge", item.local),
                    &format!("refs/heads/{}", item.remote),
                ]),
            )?;
            Ok(())
        })();
        if let Err(error) = tracked {
            tracking_error = Some(error);
            break;
        }
    }
    Ok(PushSelectionResult {
        output,
        tracking_error,
    })
}
#[tauri::command(async)]
pub fn git_push_selection(
    state: State<'_, AppState>,
    root: String,
    request: PushSelection,
) -> AppResult<PushSelectionResult> {
    push_selection(&state.authorize(&root)?.to_string_lossy(), &request)
}

#[derive(Deserialize)]
pub struct DeleteRef {
    name: String,
    kind: String,
    sha: String,
}
#[derive(Serialize)]
pub struct DeleteSelectionResult {
    completed: Vec<String>,
    error: Option<AppError>,
}
fn delete_selection(
    root: &str,
    targets: &[DeleteRef],
    force: bool,
) -> AppResult<DeleteSelectionResult> {
    if let Some(operation) = read_status(Path::new(root))?.operation {
        return Err(AppError::p(
            "git.operationInProgress",
            [("operation", operation.kind)],
        ));
    }
    if targets.is_empty() || targets.len() > super::git_graph::limits().normal.refs {
        return Err(AppError::c("git.invalidQuery"));
    }
    let mut seen = std::collections::HashSet::new();
    for target in targets {
        let full = full_ref(
            root,
            &BranchTarget {
                name: target.name.clone(),
                kind: target.kind.clone(),
            },
        )?;
        if !seen.insert(full.clone()) || oid(root, &full)? != target.sha {
            return Err(AppError::c("git.graphChanged"));
        }
        if target.kind == "local" && current(root).ok().as_deref() == Some(&target.name) {
            return Err(AppError::c("git.currentBranchCannotDelete"));
        }
        if run_text_with_timeout(root, &["symbolic-ref", "--quiet", &full])?.0 {
            return Err(AppError::c("git.invalidBranch"));
        }
    }
    let mut result = DeleteSelectionResult {
        completed: vec![],
        error: None,
    };
    for target in targets {
        match delete_branch(
            root,
            &BranchTarget {
                name: target.name.clone(),
                kind: target.kind.clone(),
            },
            false,
            force,
        ) {
            Ok(deleted) if deleted.error.is_none() => result
                .completed
                .push(format!("{}:{}", target.kind, target.name)),
            Ok(deleted) => {
                result.error = deleted.error;
                break;
            }
            Err(error) => {
                result.error = Some(error);
                break;
            }
        }
    }
    Ok(result)
}
#[tauri::command(async)]
pub fn git_delete_selection(
    state: State<'_, AppState>,
    root: String,
    targets: Vec<DeleteRef>,
    force: bool,
) -> AppResult<DeleteSelectionResult> {
    delete_selection(&state.authorize(&root)?.to_string_lossy(), &targets, force)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GitIdentity {
    pub name: String,
    pub email: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitIdentityInfo {
    pub global: GitIdentity,
    pub effective: GitIdentity,
    pub use_global: bool,
}
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GitCommitOptions {
    pub amend: bool,
    pub expected_staged: Option<String>,
    pub skip_hooks: bool,
    pub identity: Option<GitIdentity>,
    pub reset_author: bool,
}
#[derive(Clone, Deserialize)]
pub struct BranchTarget {
    pub name: String,
    pub kind: String,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BranchDeleteResult {
    pub local_deleted: bool,
    pub remote_deleted: bool,
    pub error: Option<AppError>,
}
#[derive(Serialize)]
pub struct StashEntry {
    pub selector: String,
    pub sha: String,
    pub time: i64,
    pub message: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StashPage {
    pub entries: Vec<StashEntry>,
    pub has_more: bool,
}

pub(super) fn validate_identity(identity: &GitIdentity) -> AppResult<()> {
    if identity.name.trim().is_empty()
        || identity.name.chars().count() > 200
        || identity.name.contains(['\0', '\n', '\r', '<', '>'])
        || identity.email.len() > 320
        || !identity.email.contains('@')
        || identity.email.starts_with('@')
        || identity.email.ends_with('@')
        || identity
            .email
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '\0' | '<' | '>'))
    {
        return Err(AppError::c("git.invalidIdentity"));
    }
    Ok(())
}

fn config(root: &str, key: &str, global: bool) -> AppResult<String> {
    let args = if global {
        vec!["config", "--global", "--includes", "--get", key]
    } else {
        vec!["config", "--get", key]
    };
    let (ok, value) = run_text_with_timeout(root, &args)?;
    Ok(if ok {
        value.trim().to_owned()
    } else {
        String::new()
    })
}
fn run(root: &str, args: Vec<String>) -> AppResult<String> {
    let refs: Vec<_> = args.iter().map(String::as_str).collect();
    let (ok, text) = run_with_timeout(root, &refs, NET_TIMEOUT)?;
    if !ok {
        return Err(AppError::new(text.trim().to_owned()));
    }
    Ok(text.trim().to_owned())
}
fn run_without_hooks(root: &str, args: Vec<String>) -> AppResult<String> {
    let refs: Vec<_> = args.iter().map(String::as_str).collect();
    let (ok, text) = super::git::run_with_timeout_and_hooks_disabled(root, &refs, NET_TIMEOUT)?;
    if !ok {
        return Err(AppError::new(text.trim().to_owned()));
    }
    Ok(text.trim().to_owned())
}

#[tauri::command(async)]
pub fn git_stash_list(
    state: State<'_, AppState>,
    root: String,
    offset: usize,
) -> AppResult<StashPage> {
    let _guard = super::git::STASH_LOCK.lock();
    let root = state.authorize(&root)?;
    let text = run(
        &root.to_string_lossy(),
        vec![
            "stash".into(),
            "list".into(),
            format!("--skip={offset}"),
            "--max-count=101".into(),
            "--format=%gd%x00%H%x00%ct%x00%gs".into(),
        ],
    )?;
    let mut entries: Vec<_> = text
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(4, '\0');
            Some(StashEntry {
                selector: parts.next()?.to_owned(),
                sha: parts.next()?.to_owned(),
                time: parts.next()?.parse().unwrap_or(0),
                message: parts.next()?.to_owned(),
            })
        })
        .collect();
    let has_more = entries.len() > 100;
    entries.truncate(100);
    Ok(StashPage { entries, has_more })
}
#[tauri::command(async)]
pub fn git_stash_clear(state: State<'_, AppState>, root: String) -> AppResult<()> {
    let _guard = super::git::STASH_LOCK.lock();
    let root = state.authorize(&root)?;
    run(
        &root.to_string_lossy(),
        vec!["stash".into(), "clear".into()],
    )?;
    Ok(())
}
pub(super) fn current(root: &str) -> AppResult<String> {
    let (ok, name) = run_text_with_timeout(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    if !ok {
        return Err(AppError::c("git.noCurrentBranch"));
    }
    Ok(name.trim().to_owned())
}
fn validate_name(root: &str, name: &str) -> AppResult<()> {
    if name.is_empty() || name.starts_with('-') {
        return Err(AppError::c("git.invalidBranch"));
    }
    let (ok, _) =
        run_text_with_timeout(root, &["check-ref-format", &format!("refs/heads/{name}")])?;
    if !ok {
        return Err(AppError::c("git.invalidBranch"));
    }
    Ok(())
}
pub(super) fn full_ref(root: &str, target: &BranchTarget) -> AppResult<String> {
    validate_name(root, &target.name)?;
    let prefix = match target.kind.as_str() {
        "local" => "refs/heads",
        "remote" => "refs/remotes",
        _ => return Err(AppError::c("git.invalidBranch")),
    };
    let full = format!("{prefix}/{}", target.name);
    let (ok, _) = run_text_with_timeout(root, &["show-ref", "--verify", "--quiet", &full])?;
    if !ok {
        return Err(AppError::c("git.invalidBranch"));
    }
    Ok(full)
}
fn oid(root: &str, full: &str) -> AppResult<String> {
    let (ok, value) = run_text_with_timeout(root, &["rev-parse", "--verify", full])?;
    if !ok {
        return Err(AppError::c("git.invalidBranch"));
    }
    Ok(value.trim().to_owned())
}
fn remote_ref(root: &str, full: &str) -> AppResult<(String, String, String)> {
    let name = full
        .strip_prefix("refs/remotes/")
        .ok_or_else(|| AppError::c("git.noUpstream"))?;
    let (ok, remotes) = run_text_with_timeout(root, &["remote"])?;
    if !ok {
        return Err(AppError::c("git.unknownRemote"));
    }
    let mut remotes: Vec<_> = remotes
        .lines()
        .filter(|r| !r.is_empty() && !r.starts_with('-'))
        .collect();
    remotes.sort_by_key(|r| std::cmp::Reverse(r.len()));
    for remote in remotes {
        if let Some(branch) = name.strip_prefix(&format!("{remote}/")) {
            validate_name(root, branch)?;
            return Ok((
                remote.to_owned(),
                format!("refs/heads/{branch}"),
                oid(root, full)?,
            ));
        }
    }
    Err(AppError::c("git.unknownRemote"))
}
fn upstream(root: &str, name: &str) -> AppResult<String> {
    let (ok, text) = run_text_with_timeout(
        root,
        &[
            "for-each-ref",
            "--format=%(upstream)",
            &format!("refs/heads/{name}"),
        ],
    )?;
    if !ok || text.trim().is_empty() {
        return Err(AppError::c("git.noUpstream"));
    }
    Ok(text.trim().to_owned())
}

fn identity_scope(root: &str, scope: Option<&str>) -> AppResult<(GitIdentity, bool)> {
    let mut args = vec!["config"];
    if let Some(scope) = scope {
        args.push(scope);
    }
    args.extend(["--includes", "--null", "--get-regexp", r"^user\.(name|email)$"]);
    let (ok, output) = run_text_with_timeout(root, &args)?;
    let mut identity = GitIdentity { name: String::new(), email: String::new() };
    // Includes may repeat keys. Match --get by keeping the last value, including explicit blanks.
    if ok {
        for record in output.split_terminator('\0') {
            let (key, value) = record.split_once('\n').unwrap_or((record, ""));
            match key {
                "user.name" => identity.name = value.trim().to_owned(),
                "user.email" => identity.email = value.trim().to_owned(),
                _ => {}
            }
        }
    }
    Ok((identity, ok))
}

pub(super) fn read_identity(root: &str) -> AppResult<GitIdentityInfo> {
    let (_, has_local) = identity_scope(root, Some("--local"))?;
    Ok(GitIdentityInfo {
        global: identity_scope(root, Some("--global"))?.0,
        effective: identity_scope(root, None)?.0,
        use_global: !has_local,
    })
}
#[tauri::command(async)]
pub fn git_identity(state: State<'_, AppState>, root: String) -> AppResult<GitIdentityInfo> {
    let root = state.authorize(&root)?;
    read_identity(&root.to_string_lossy())
}
#[tauri::command(async)]
pub fn git_last_message(state: State<'_, AppState>, root: String) -> AppResult<String> {
    let root = state.authorize(&root)?;
    run(
        &root.to_string_lossy(),
        vec!["log".into(), "-1".into(), "--format=%B".into()],
    )
}
pub(super) fn force_push(root: &str) -> AppResult<String> {
    let name = current(root)?;
    let (remote, dest, expected) = remote_ref(root, &upstream(root, &name)?)?;
    let source = oid(root, "HEAD")?;
    let mut args = super::git::submodule_push_prefix(root)?;
    args.extend(vec![
        "push".into(),
        format!("--force-with-lease={dest}:{expected}"),
        remote,
        format!("{source}:{dest}"),
    ]);
    run(root, args)
}
#[tauri::command(async)]
pub fn git_force_push(state: State<'_, AppState>, root: String) -> AppResult<String> {
    let root = state.authorize(&root)?;
    force_push(&root.to_string_lossy())
}
pub(super) fn fetch_branch(root: &str, target: &BranchTarget) -> AppResult<String> {
    super::git_config::load_project(root)?;
    let full = full_ref(root, target)?;
    let remote_full = if target.kind == "local" {
        match upstream(root, &target.name) {
            Ok(value) => value,
            Err(error) if error.code == "git.noUpstream" => {
                return run(root, vec!["fetch".into(), "--all".into(), "--prune".into()])
            }
            Err(error) => return Err(error),
        }
    } else {
        full
    };
    let (remote, dest, _) = remote_ref(root, &remote_full)?;
    run(
        root,
        vec![
            "fetch".into(),
            "--prune".into(),
            remote,
            format!("+{dest}:{remote_full}"),
        ],
    )
}
#[tauri::command(async)]
pub fn git_fetch_branch(
    state: State<'_, AppState>,
    root: String,
    target: BranchTarget,
) -> AppResult<String> {
    let root = state.authorize(&root)?;
    fetch_branch(&root.to_string_lossy(), &target)
}
fn current_branch_if_attached(root: &str) -> AppResult<Option<String>> {
    match current(root) {
        Ok(branch) => Ok(Some(branch)),
        Err(error) if error.code == "git.noCurrentBranch" => Ok(None),
        Err(error) => Err(error),
    }
}
fn branch_is_checked_out(root: &str, name: &str) -> AppResult<bool> {
    let (ok, worktrees) = run_text_with_timeout(root, &["worktree", "list", "--porcelain", "-z"])?;
    if !ok {
        return Err(AppError::new(worktrees.trim().to_owned()));
    }
    let target = format!("branch refs/heads/{name}");
    Ok(worktrees.split('\0').any(|field| field == target))
}
fn pull_selected_local_branch(root: &str, target: &BranchTarget) -> AppResult<String> {
    if target.kind != "local" {
        return Err(AppError::c("git.invalidBranch"));
    }
    super::git_config::load_project(root)?;
    let local_ref = full_ref(root, target)?;
    let remote_tracking_ref = upstream(root, &target.name)?;
    let _ = remote_ref(root, &remote_tracking_ref)?;
    let current_before = current_branch_if_attached(root)?;
    let head_before = oid(root, "HEAD")?;
    let local_before = oid(root, &local_ref)?;
    let is_current = current_before.as_deref() == Some(target.name.as_str());

    if !is_current && branch_is_checked_out(root, &target.name)? {
        return Err(AppError::c("git.branchInUse"));
    }
    if read_status(Path::new(root))?.operation.is_some() {
        return Err(AppError::c("git.operationInProgress"));
    }

    fetch_branch(root, target)?;
    if current_branch_if_attached(root)? != current_before
        || oid(root, "HEAD")? != head_before
        || oid(root, &local_ref)? != local_before
    {
        return Err(AppError::c("git.graphChanged"));
    }
    let remote_tip = oid(root, &remote_tracking_ref)?;
    if local_before == remote_tip {
        return Ok("Already up to date.".into());
    }

    let (local_is_ancestor, _) = run_text_with_timeout(
        root,
        &["merge-base", "--is-ancestor", &local_before, &remote_tip],
    )?;
    if !local_is_ancestor {
        let (remote_is_ancestor, _) = run_text_with_timeout(
            root,
            &["merge-base", "--is-ancestor", &remote_tip, &local_before],
        )?;
        return if remote_is_ancestor {
            Ok("Already up to date.".into())
        } else {
            Err(AppError::c("git.pullNotFastForward"))
        };
    }

    if is_current {
        let status = read_status(Path::new(root))?;
        if status.operation.is_some() {
            return Err(AppError::c("git.operationInProgress"));
        }
        if !status.staged.is_empty()
            || !status.changes.is_empty()
            || !status.untracked.is_empty()
            || !status.conflicts.is_empty()
        {
            return Err(AppError::c("git.pullDirty"));
        }
        if current_branch_if_attached(root)?.as_deref() != Some(target.name.as_str())
            || oid(root, "HEAD")? != head_before
            || oid(root, &local_ref)? != local_before
        {
            return Err(AppError::c("git.graphChanged"));
        }
        return run_without_hooks(
            root,
            vec![
                "merge".into(),
                "--ff-only".into(),
                "--no-edit".into(),
                remote_tracking_ref,
            ],
        );
    }

    if branch_is_checked_out(root, &target.name)? || oid(root, &local_ref)? != local_before {
        return Err(AppError::c("git.graphChanged"));
    }
    run(
        root,
        vec!["update-ref".into(), local_ref, remote_tip, local_before],
    )
}
#[tauri::command(async)]
pub fn git_pull_branch(
    state: State<'_, AppState>,
    root: String,
    target: BranchTarget,
) -> AppResult<super::git_assist::PullOutcome> {
    let root = state.authorize(&root)?;
    let cwd = root.to_string_lossy();
    let reference = full_ref(&cwd, &target)?;
    super::git_assist::pull(&cwd, &target.name, &reference, None, || {
        pull_selected_local_branch(&cwd, &target)
    })
}
pub(super) fn rename_branch(root: &str, target: &BranchTarget, name: &str) -> AppResult<String> {
    let full = full_ref(root, target)?;
    validate_name(root, name)?;
    if target.kind == "local" {
        return run(
            root,
            vec![
                "branch".into(),
                "-m".into(),
                target.name.clone(),
                name.to_owned(),
            ],
        );
    }
    let (remote, old, expected) = remote_ref(root, &full)?;
    let new = format!("refs/heads/{name}");
    let new_tracking = format!("refs/remotes/{remote}/{name}");
    if run_text_with_timeout(root, &["show-ref", "--verify", "--quiet", &new_tracking])?.0 {
        return Err(AppError::c("git.branchExists"));
    }
    let text = run(
        root,
        vec![
            "push".into(),
            "--atomic".into(),
            format!("--force-with-lease={old}:{expected}"),
            format!("--force-with-lease={new}:"),
            remote.clone(),
            format!("{expected}:{new}"),
            format!(":{old}"),
        ],
    )?;
    // Successful push may already update/delete the local tracking refs. Respect that and leases.
    if !run_text_with_timeout(root, &["show-ref", "--verify", "--quiet", &new_tracking])?.0 {
        run(
            root,
            vec![
                "update-ref".into(),
                new_tracking.clone(),
                expected.clone(),
                String::new(),
            ],
        )?;
    }
    if run_text_with_timeout(root, &["show-ref", "--verify", "--quiet", &full])?.0 {
        run(
            root,
            vec!["update-ref".into(), "-d".into(), full.clone(), expected],
        )?;
    }
    let (_, locals) = run_text_with_timeout(
        root,
        &[
            "for-each-ref",
            "--format=%(refname:strip=2)%00%(upstream)",
            "refs/heads",
        ],
    )?;
    for line in locals.lines() {
        if let Some((local, parent)) = line.split_once('\0') {
            if parent == full {
                run(
                    root,
                    vec![
                        "branch".into(),
                        format!("--set-upstream-to={remote}/{name}"),
                        local.to_owned(),
                    ],
                )?;
            }
        }
    }
    Ok(text)
}
#[tauri::command(async)]
pub fn git_rename_branch(
    state: State<'_, AppState>,
    root: String,
    target: BranchTarget,
    name: String,
) -> AppResult<String> {
    let root = state.authorize(&root)?;
    rename_branch(&root.to_string_lossy(), &target, name.trim())
}
pub(super) fn delete_branch(
    root: &str,
    target: &BranchTarget,
    delete_remote: bool,
    force: bool,
) -> AppResult<BranchDeleteResult> {
    let full = full_ref(root, target)?;
    if target.kind == "local" && current(root).ok().as_deref() == Some(target.name.as_str()) {
        return Err(AppError::c("git.currentBranchCannotDelete"));
    }
    let remote = if target.kind == "remote" {
        Some(remote_ref(root, &full)?)
    } else if delete_remote {
        Some(remote_ref(root, &upstream(root, &target.name)?)?)
    } else {
        None
    };
    let mut result = BranchDeleteResult {
        local_deleted: false,
        remote_deleted: false,
        error: None,
    };
    if target.kind == "local" {
        run(
            root,
            vec![
                "branch".into(),
                if force { "-D".into() } else { "-d".into() },
                target.name.clone(),
            ],
        )?;
        result.local_deleted = true;
    }
    if let Some((remote, dest, expected)) = remote {
        if let Err(error) = run(
            root,
            vec![
                "push".into(),
                format!("--force-with-lease={dest}:{expected}"),
                remote.clone(),
                format!(":{dest}"),
            ],
        ) {
            result.error = Some(error);
            return Ok(result);
        }
        result.remote_deleted = true;
        let tracking = format!(
            "refs/remotes/{remote}/{}",
            dest.trim_start_matches("refs/heads/")
        );
        if run_text_with_timeout(root, &["show-ref", "--verify", "--quiet", &tracking])?.0 {
            if let Err(error) = run(
                root,
                vec!["update-ref".into(), "-d".into(), tracking, expected],
            ) {
                result.error = Some(error);
            }
        }
    }
    Ok(result)
}
#[tauri::command(async)]
pub fn git_delete_branch(
    state: State<'_, AppState>,
    root: String,
    target: BranchTarget,
    delete_remote: bool,
    force: bool,
) -> AppResult<BranchDeleteResult> {
    let root = state.authorize(&root)?;
    delete_branch(&root.to_string_lossy(), &target, delete_remote, force)
}
pub(super) fn integrate_branch(
    root: &Path,
    target: &BranchTarget,
    rebase: bool,
    identity: Option<&GitIdentity>,
) -> AppResult<String> {
    let root_str = root.to_string_lossy();
    let preferences = super::git_config::load_project(&root_str)?;
    current(&root_str)?;
    let target = full_ref(&root_str, target)?;
    let status = read_status(root)?;
    if status.operation.is_some() {
        return Err(AppError::c("git.operationInProgress"));
    }
    if !status.staged.is_empty() || !status.changes.is_empty() || !status.conflicts.is_empty() {
        return Err(AppError::c("git.branchDirty"));
    }
    let mut args = Vec::new();
    if let Some(identity) = identity {
        validate_identity(identity)?;
        args.extend([
            "-c".into(),
            format!("user.name={}", identity.name),
            "-c".into(),
            format!("user.email={}", identity.email),
        ]);
    }
    args.push(if rebase {
        "rebase".into()
    } else {
        "merge".into()
    });
    if rebase && config(&root_str, "pull.rebase", false)? == "merges" {
        args.push("--rebase-merges".into());
    }
    if !rebase {
        args.push("--no-edit".into());
        if config(&root_str, "merge.log", false)?.is_empty() && preferences.merge_log {
            args.push("--log".into());
        }
        if !preferences.merge_auto_commit {
            args.push("--no-commit".into());
        }
    }
    args.extend(["--".into(), target]);
    run_without_hooks(&root_str, args)
}
#[tauri::command(async)]
pub fn git_integrate_branch(
    state: State<'_, AppState>,
    root: String,
    target: BranchTarget,
    rebase: bool,
    identity: Option<GitIdentity>,
) -> AppResult<String> {
    let root = state.authorize(&root)?;
    integrate_branch(&root, &target, rebase, identity.as_ref())
}

#[cfg(test)]
mod selection_tests {
    use super::super::git_test_repo::TestRepo;
    use super::*;

    #[cfg(unix)]
    #[test]
    fn branch_integration_skips_hooks_for_rebase_and_merge() {
        use std::os::unix::fs::PermissionsExt;

        let repo = TestRepo::new();
        repo.write("base", "base");
        repo.commit("base");
        repo.git(&["switch", "-c", "topic"]);
        repo.write("topic", "topic");
        repo.commit("topic");
        repo.git(&["switch", "main"]);
        repo.write("local", "local");
        repo.commit("local");
        let hooks = repo.root.join(".git/no-hooks");
        std::fs::create_dir_all(&hooks).unwrap();
        for (name, script) in [
            ("post-merge", "#!/bin/sh\ntouch .git/merge-observed\n"),
            ("prepare-commit-msg", "#!/bin/sh\nexit 1\n"),
        ] {
            let path = hooks.join(name);
            std::fs::write(&path, script).unwrap();
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let target = BranchTarget { name: "topic".into(), kind: "local".into() };
        integrate_branch(&repo.root, &target, true, None).unwrap();
        assert_eq!(repo.git(&["log", "-1", "--format=%s"]).trim(), "local");
        assert!(read_status(&repo.root).unwrap().operation.is_none());

        repo.git(&["reset", "--hard", "topic^"]);
        integrate_branch(&repo.root, &target, false, None).unwrap();
        assert!(!repo.root.join(".git/merge-observed").exists());
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), repo.git(&["rev-parse", "topic"]));
    }

    fn tracked_repo() -> (TestRepo, TestRepo) {
        let remote = TestRepo::new();
        remote.git(&["config", "core.bare", "true"]);
        let local = TestRepo::new();
        local.write("base", "base");
        local.commit("base");
        local.git(&["remote", "add", "origin", remote.root.join(".git").to_str().unwrap()]);
        local.git(&["push", "-u", "origin", "main"]);
        (local, remote)
    }

    fn peer_at_branch(remote: &TestRepo, branch: &str) -> TestRepo {
        let peer = TestRepo::new();
        peer.git(&["remote", "add", "origin", remote.root.join(".git").to_str().unwrap()]);
        peer.git(&["fetch", "origin"]);
        let remote_branch = format!("origin/{branch}");
        if branch == "main" {
            peer.git(&["reset", "--hard", &remote_branch]);
        } else {
            peer.git(&["switch", "--track", "-c", branch, &remote_branch]);
        }
        peer
    }

    fn publish_remote_commit(remote: &TestRepo, branch: &str, file: &str) -> (TestRepo, String) {
        let peer = peer_at_branch(remote, branch);
        peer.write(file, "remote update");
        let sha = peer.commit("remote update");
        peer.git(&["push", "origin", branch]);
        (peer, sha)
    }

    fn local_target(name: &str) -> BranchTarget {
        BranchTarget { name: name.into(), kind: "local".into() }
    }

    #[test]
    fn push_pins_refs_sets_tracking_and_protects_remote_updates() {
        let local = TestRepo::new();
        let remote = TestRepo::new();
        remote.git(&["config", "core.bare", "true"]);
        local.git(&[
            "remote",
            "add",
            "origin",
            remote.root.join(".git").to_str().unwrap(),
        ]);
        local.write("a", "base");
        let base = local.commit("base");
        local.git(&["tag", "v1"]);
        local.git(&["switch", "-c", "feature"]);
        local.write("feature", "new");
        let feature = local.commit("feature");
        let snapshot = repository_refs(local.path(), None).unwrap();
        let request = PushSelection {
            remote: "origin".into(),
            expected_url: snapshot.remotes[0].url.clone(),
            branches: vec![
                PushBranch {
                    local: "main".into(),
                    remote: "main".into(),
                    sha: base.clone(),
                    remote_sha: None,
                    track: true,
                },
                PushBranch {
                    local: "feature".into(),
                    remote: "review".into(),
                    sha: feature.clone(),
                    remote_sha: None,
                    track: false,
                },
            ],
            tags: true,
            tag_snapshot: snapshot.tag_snapshot,
            force: false,
        };
        assert!(push_selection(local.path(), &request)
            .unwrap()
            .tracking_error
            .is_none());
        assert_eq!(
            remote.git(&["rev-parse", "refs/heads/review"]).trim(),
            feature
        );
        assert_eq!(remote.git(&["rev-parse", "refs/tags/v1"]).trim(), base);
        assert_eq!(
            local.git(&["config", "--get", "branch.main.merge"]).trim(),
            "refs/heads/main"
        );
        assert!(
            !run_text_with_timeout(local.path(), &["config", "--get", "branch.feature.remote"])
                .unwrap()
                .0
        );
        local.write("feature", "later");
        let later = local.commit("later");
        let force = PushSelection {
            branches: vec![PushBranch {
                local: "feature".into(),
                remote: "review".into(),
                sha: later,
                remote_sha: Some(feature),
                track: false,
            }],
            force: true,
            tags: false,
            ..request
        };
        remote.git(&["update-ref", "refs/heads/review", &base]);
        assert!(push_selection(local.path(), &force).is_err());
        assert_eq!(remote.git(&["rev-parse", "refs/heads/review"]).trim(), base);
        assert!(push_selection(
            local.path(),
            &PushSelection {
                branches: vec![],
                tags: false,
                ..force
            }
        )
        .is_err());
    }
    #[test]
    fn batch_delete_preflights_current_refs_and_reports_partial_completion() {
        let repo = TestRepo::new();
        repo.write("a", "base");
        let base = repo.commit("base");
        repo.git(&["branch", "merged"]);
        repo.git(&["switch", "-c", "unmerged"]);
        repo.write("feature", "new");
        let feature = repo.commit("feature");
        repo.git(&["switch", "main"]);
        let targets = [
            DeleteRef {
                name: "merged".into(),
                kind: "local".into(),
                sha: base.clone(),
            },
            DeleteRef {
                name: "main".into(),
                kind: "local".into(),
                sha: base.clone(),
            },
        ];
        assert!(delete_selection(repo.path(), &targets, true).is_err());
        assert!(
            run_text_with_timeout(repo.path(), &["show-ref", "--verify", "refs/heads/merged"])
                .unwrap()
                .0
        );
        let targets = [
            DeleteRef {
                name: "merged".into(),
                kind: "local".into(),
                sha: base,
            },
            DeleteRef {
                name: "unmerged".into(),
                kind: "local".into(),
                sha: feature,
            },
        ];
        let result = delete_selection(repo.path(), &targets, false).unwrap();
        assert_eq!(result.completed, ["local:merged"]);
        assert!(result.error.is_some());
        assert_eq!(
            delete_selection(repo.path(), &targets[1..], true)
                .unwrap()
                .completed,
            ["local:unmerged"]
        );
    }

    #[test]
    fn branch_pull_fast_forwards_the_checked_out_branch() {
        let (local, remote) = tracked_repo();
        let (_peer, remote_tip) = publish_remote_commit(&remote, "main", "remote-only");

        pull_selected_local_branch(local.path(), &local_target("main")).unwrap();

        assert_eq!(oid(local.path(), "HEAD").unwrap(), remote_tip);
        assert_eq!(local.git(&["show", "HEAD:remote-only"]).trim(), "remote update");
    }

    #[test]
    fn branch_pull_updates_an_unchecked_out_branch_without_moving_head() {
        let (local, remote) = tracked_repo();
        local.git(&["switch", "-c", "feature"]);
        local.write("feature", "local feature");
        local.commit("feature base");
        local.git(&["push", "-u", "origin", "feature"]);
        local.git(&["switch", "main"]);
        let head_before = oid(local.path(), "HEAD").unwrap();
        let (_peer, remote_tip) = publish_remote_commit(&remote, "feature", "feature-remote");

        pull_selected_local_branch(local.path(), &local_target("feature")).unwrap();

        assert_eq!(current(local.path()).unwrap(), "main");
        assert_eq!(oid(local.path(), "HEAD").unwrap(), head_before);
        assert_eq!(oid(local.path(), "refs/heads/feature").unwrap(), remote_tip);
    }

    #[test]
    fn branch_pull_fetches_but_refuses_dirty_current_worktree() {
        let (local, remote) = tracked_repo();
        let local_tip = oid(local.path(), "HEAD").unwrap();
        let (_peer, remote_tip) = publish_remote_commit(&remote, "main", "remote-only");
        local.write("base", "dirty");

        let error = pull_selected_local_branch(local.path(), &local_target("main")).unwrap_err();

        assert_eq!(error.code, "git.pullDirty");
        assert_eq!(oid(local.path(), "refs/heads/main").unwrap(), local_tip);
        assert_eq!(oid(local.path(), "refs/remotes/origin/main").unwrap(), remote_tip);
    }

    #[test]
    fn branch_pull_refuses_divergence_without_moving_local_ref() {
        let (local, remote) = tracked_repo();
        local.write("local-only", "local update");
        let local_tip = local.commit("local update");
        let (_peer, remote_tip) = publish_remote_commit(&remote, "main", "remote-only");

        let error = pull_selected_local_branch(local.path(), &local_target("main")).unwrap_err();

        assert_eq!(error.code, "git.pullNotFastForward");
        assert_eq!(oid(local.path(), "refs/heads/main").unwrap(), local_tip);
        assert_eq!(oid(local.path(), "refs/remotes/origin/main").unwrap(), remote_tip);
    }

    #[test]
    fn branch_pull_refuses_a_branch_checked_out_in_another_worktree() {
        let (local, _remote) = tracked_repo();
        local.git(&["switch", "-c", "feature"]);
        local.write("feature", "feature");
        local.commit("feature");
        local.git(&["push", "-u", "origin", "feature"]);
        local.git(&["switch", "main"]);
        let worktree = local.root.with_file_name(format!(
            "{}-other-worktree",
            local.root.file_name().unwrap().to_string_lossy()
        ));
        local.git(&["worktree", "add", worktree.to_str().unwrap(), "feature"]);

        let error = pull_selected_local_branch(local.path(), &local_target("feature")).unwrap_err();
        local.git(&["worktree", "remove", "--force", worktree.to_str().unwrap()]);

        assert_eq!(error.code, "git.branchInUse");
    }

    #[test]
    fn repository_branch_rows_expose_upstream_ahead_and_behind_counts() {
        let (local, remote) = tracked_repo();
        local.write("local-only", "local update");
        local.commit("local update");
        let (_peer, _remote_tip) = publish_remote_commit(&remote, "main", "remote-only");
        local.git(&["fetch", "origin"]);

        let refs = repository_refs(local.path(), None).unwrap();
        let main = refs.refs.iter().find(|reference| reference.kind == "local" && reference.name == "main").unwrap();

        assert_eq!((main.ahead, main.behind), (1, 1));
    }
}
