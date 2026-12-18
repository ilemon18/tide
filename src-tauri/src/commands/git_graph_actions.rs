//! History mutations use full commit IDs, a fresh HEAD guard and a small recovery reference.
use super::{
    git,
    git_graph::{
        bounded, bounded_without_hooks, limits, read_job, run_command_timeout, strings, valid_sha,
    },
};
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::Write,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{State, Window};

fn head(root: &str) -> AppResult<String> {
    let (ok, value) = git::run_text_with_timeout(root, &["rev-parse", "--verify", "HEAD"])?;
    if !ok {
        return Err(AppError::c("git.noCommitToReset"));
    }
    Ok(value.trim().into())
}
fn branch(root: &str) -> AppResult<String> {
    let (ok, value) =
        git::run_text_with_timeout(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    if !ok {
        return Err(AppError::c("git.detachedHead"));
    }
    Ok(value.trim().into())
}
fn recent_local_branch(root: &str) -> Option<String> {
    let (ok, value) = git::run_text_with_timeout(
        root,
        &["rev-parse", "--symbolic-full-name", "--verify", "@{-1}"],
    )
    .ok()?;
    if !ok {
        return None;
    }
    let name = value.trim().strip_prefix("refs/heads/")?;
    if name.is_empty()
        || bounded(
            root,
            &strings(&["check-ref-format", "--branch", name]),
            1024,
            None,
        )
        .is_err()
    {
        return None;
    }
    Some(name.to_owned())
}
fn local_branch_target(root: &str, name: &str) -> Option<String> {
    bounded(
        root,
        &strings(&["check-ref-format", "--branch", name]),
        1024,
        None,
    )
    .ok()?;
    let (ok, target) = git::run_text_with_timeout(
        root,
        &["rev-parse", "--verify", &format!("refs/heads/{name}")],
    )
    .ok()?;
    let target = target.trim();
    (ok && valid_sha(target).is_ok()).then(|| target.to_owned())
}
fn guard(root: &Path, expected_head: &str, require_clean: bool) -> AppResult<()> {
    git::require_work_repo(&root.to_string_lossy())?;
    if head(&root.to_string_lossy())? != expected_head {
        return Err(AppError::c("git.graphChanged"));
    }
    let status = git::read_status(root)?;
    if status.operation.is_some() {
        return Err(AppError::c("git.operationInProgress"));
    }
    if require_clean
        && (!status.changes.is_empty() || !status.staged.is_empty() || !status.conflicts.is_empty())
    {
        return Err(AppError::c("git.branchDirty"));
    }
    Ok(())
}
fn clean(root: &Path, expected_head: &str) -> AppResult<()> {
    guard(root, expected_head, true)
}
fn recovery_ref(root: &str) -> AppResult<String> {
    Ok(format!(
        "refs/tide/recovery/{:x}",
        Sha256::digest(branch(root)?.as_bytes())
    ))
}
fn backup(root: &str, sha: &str) -> AppResult<()> {
    bounded(
        root,
        &strings(&["update-ref", &recovery_ref(root)?, sha]),
        64 * 1024,
        None,
    )?;
    Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAction {
    pub action: String,
    pub sha: String,
    pub expected_head: String,
    pub name: Option<String>,
    pub mode: Option<String>,
    pub mainline: Option<u32>,
    pub identity: Option<super::git_ui::GitIdentity>,
    pub checkout: Option<bool>,
    pub source: Option<super::git_ui::BranchTarget>,
    pub no_commit: Option<bool>,
    pub include_source: Option<bool>,
}
fn history_branch_args(
    root: &str,
    sha: &str,
    name: &str,
    checkout: bool,
) -> AppResult<Vec<String>> {
    valid_sha(sha)?;
    bounded(
        root,
        &strings(&["check-ref-format", "--branch", name]),
        1024,
        None,
    )?;
    Ok(if checkout {
        strings(&["switch", "-c", name, sha])
    } else {
        strings(&["branch", "--", name, sha])
    })
}
fn history_merge_args(root: &str, sha: &str) -> AppResult<Vec<String>> {
    valid_sha(sha)?;
    branch(root)?;
    let preferences = super::git_config::load_project(root)?;
    let mut args = strings(&["merge", "--no-edit"]);
    if !git::run_text_with_timeout(root, &["config", "--get", "merge.log"])?.0
        && preferences.merge_log
    {
        args.push("--log".into());
    }
    if !preferences.merge_auto_commit {
        args.push("--no-commit".into());
    }
    args.extend(["--".into(), sha.into()]);
    Ok(args)
}
fn cherry_pick_options(no_commit: bool, include_source: bool) -> AppResult<Vec<String>> {
    if no_commit && include_source {
        return Err(AppError::c("git.invalidQuery"));
    }
    Ok(if no_commit {
        strings(&["--no-commit"])
    } else if include_source {
        strings(&["-x"])
    } else {
        vec![]
    })
}
fn checkout_branches(root: &str, sha: &str) -> AppResult<Vec<String>> {
    valid_sha(sha)?;
    let bytes = bounded(
        root,
        &strings(&[
            "for-each-ref",
            "--format=%(refname:strip=2)",
            "--points-at",
            sha,
            "refs/heads/",
        ]),
        16 * 1024,
        None,
    )?;
    Ok(String::from_utf8_lossy(&bytes)
        .lines()
        .map(String::from)
        .collect())
}
#[tauri::command(async)]
pub fn git_checkout_branches(
    state: State<'_, AppState>,
    root: String,
    sha: String,
) -> AppResult<Vec<String>> {
    checkout_branches(&state.authorize(&root)?.to_string_lossy(), &sha)
}
fn checkout_args(root: &str, sha: &str, name: Option<&str>) -> AppResult<Vec<String>> {
    valid_sha(sha)?;
    if let Some(name) = name.filter(|name| !name.is_empty()) {
        if !checkout_branches(root, sha)?
            .iter()
            .any(|branch| branch == name)
        {
            return Err(AppError::c("git.graphChanged"));
        }
        Ok(strings(&["switch", "--", name]))
    } else {
        Ok(strings(&["switch", "--detach", sha]))
    }
}

#[derive(Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ResetReturnPreview {
    branch: String,
    head: String,
    target: String,
    fingerprint: String,
}
fn return_preview(root: &str, preferred: Option<&str>) -> AppResult<ResetReturnPreview> {
    let current = head(root)?;
    let gitdir = bounded(
        root,
        &strings(&["rev-parse", "--absolute-git-dir"]),
        16 * 1024,
        None,
    )?;
    let gitdir = std::path::PathBuf::from(String::from_utf8_lossy(&gitdir).trim());
    let mut operation_branch = None;
    for rel in ["rebase-merge/head-name", "rebase-apply/head-name"] {
        if let Ok(file) = std::fs::File::open(gitdir.join(rel)) {
            use std::io::Read;
            let mut text = String::new();
            file.take(16 * 1024).read_to_string(&mut text)?;
            if let Some(name) = text.trim().strip_prefix("refs/heads/") {
                operation_branch = Some(name.to_owned());
                break;
            }
        }
    }
    let candidates = operation_branch
        .into_iter()
        .chain(preferred.filter(|name| !name.is_empty()).map(String::from))
        .chain(branch(root).ok())
        .chain(recent_local_branch(root));
    let (branch, target) = candidates
        .filter_map(|name| local_branch_target(root, &name).map(|target| (name, target)))
        .next()
        .ok_or_else(|| AppError::c("git.noReturnBranch"))?;
    let mut hash = Sha256::new();
    for args in [
        strings(&["status", "--porcelain=v2", "-z", "--untracked-files=all"]),
        strings(&["diff", "--binary", "HEAD", "--"]),
    ] {
        hash.update(bounded(root, &args, limits().normal.output_bytes, None)?);
    }
    let status = git::read_status(Path::new(root))?;
    hash.update(status.branch.as_bytes());
    if let Some(operation) = status.operation {
        hash.update(operation.kind.as_bytes());
    }
    Ok(ResetReturnPreview {
        branch,
        head: current,
        target,
        fingerprint: format!("{:x}", hash.finalize()),
    })
}
#[tauri::command(async)]
pub fn git_return_preview(
    state: State<'_, AppState>,
    root: String,
    return_branch: Option<String>,
) -> AppResult<ResetReturnPreview> {
    return_preview(
        &state.authorize(&root)?.to_string_lossy(),
        return_branch.as_deref(),
    )
}
fn execute_return_reset(root: &str, preview: &ResetReturnPreview) -> AppResult<String> {
    if return_preview(root, Some(&preview.branch))? != *preview {
        return Err(AppError::c("git.graphChanged"));
    }
    // Preflight untracked collisions before abort/reset; normal switch also protects newly appearing files.
    let untracked = bounded(
        root,
        &strings(&["ls-files", "--others", "--exclude-standard", "-z"]),
        limits().normal.output_bytes,
        None,
    )?;
    let target_files = bounded(
        root,
        &strings(&["ls-tree", "-r", "--name-only", "-z", &preview.target]),
        limits().normal.output_bytes,
        None,
    )?;
    let tracked: std::collections::HashSet<&[u8]> = target_files
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
        .collect();
    for path in untracked
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
    {
        if tracked.contains(path)
            || tracked.iter().any(|file| {
                file.starts_with(path) && file.get(path.len()) == Some(&b'/')
                    || path.starts_with(file) && path.get(file.len()) == Some(&b'/')
            })
        {
            return Err(AppError::c("git.branchDirty"));
        }
    }
    if branch(root).is_ok() {
        backup(root, &preview.head)?;
    }
    let execute = |args: Vec<String>, suppress_hooks: bool| -> AppResult<String> {
        let hooks = if suppress_hooks {
            Some(git::GitHooksDisabled::new()?)
        } else {
            None
        };
        let mut command = git::git_cmd(root);
        if let Some(hooks) = &hooks {
            hooks.configure(&mut command);
        }
        command.args(&args);
        Ok(String::from_utf8_lossy(&run_command_timeout(
            &mut command,
            root,
            &args,
            64 * 1024,
            None,
            None,
            120,
        )?)
        .into_owned())
    };
    if let Some(operation) = git::read_status(Path::new(root))?.operation {
        execute(
            strings(&[&operation.kind, "--abort"]),
            git::suppress_history_hooks(&operation.kind),
        )?;
    }
    let gitdir = bounded(
        root,
        &strings(&["rev-parse", "--absolute-git-dir"]),
        16 * 1024,
        None,
    )?;
    let gitdir = std::path::PathBuf::from(String::from_utf8_lossy(&gitdir).trim());
    if gitdir.join("sequencer").is_dir() {
        execute(strings(&["cherry-pick", "--quit"]), false)?;
    }
    cleanup_rebase_plan(&gitdir);
    let (ok, current_target) = git::run_text_with_timeout(
        root,
        &[
            "rev-parse",
            "--verify",
            &format!("refs/heads/{}", preview.branch),
        ],
    )?;
    if !ok || current_target.trim() != preview.target {
        return Err(AppError::c("git.graphChanged"));
    }
    execute(strings(&["reset", "--hard", "HEAD", "--"]), false)?;
    execute(strings(&["switch", "--", &preview.branch]), false)
}
#[tauri::command(async)]
pub fn git_reset_return(
    state: State<'_, AppState>,
    root: String,
    preview: ResetReturnPreview,
) -> AppResult<String> {
    execute_return_reset(&state.authorize(&root)?.to_string_lossy(), &preview)
}
#[tauri::command(async)]
pub fn git_history_action(
    state: State<'_, AppState>,
    root: String,
    request: HistoryAction,
) -> AppResult<String> {
    let path = state.authorize(&root)?;
    let root = path.to_string_lossy();
    valid_sha(&request.sha)?;
    valid_sha(&request.expected_head)?;
    let require_clean = !matches!(request.action.as_str(), "tag" | "reset")
        && !(request.action == "branch" && !request.checkout.unwrap_or(false));
    guard(&path, &request.expected_head, require_clean)?;
    let parents = bounded(
        &root,
        &strings(&["show", "-s", "--format=%P", &request.sha, "--"]),
        16 * 1024,
        None,
    )?;
    let parent_count = String::from_utf8_lossy(&parents).split_whitespace().count();
    let mut args = Vec::new();
    if let Some(identity) = request.identity {
        super::git_ui::validate_identity(&identity)?;
        args.extend([
            "-c".into(),
            format!("user.name={}", identity.name),
            "-c".into(),
            format!("user.email={}", identity.email),
        ]);
    }
    match request.action.as_str() {
        "branch" | "checkout-as" => {
            if let Some(source) = &request.source {
                let full = super::git_ui::full_ref(&root, source)?;
                let sha = bounded(
                    &root,
                    &strings(&["rev-parse", "--verify", &full]),
                    1024,
                    None,
                )?;
                if String::from_utf8_lossy(&sha).trim() != request.sha {
                    return Err(AppError::c("git.graphChanged"));
                }
            }
            args.extend(history_branch_args(
                &root,
                &request.sha,
                &request
                    .name
                    .ok_or_else(|| AppError::c("git.invalidBranch"))?,
                request.action == "checkout-as" || request.checkout.unwrap_or(false),
            )?);
        }
        "merge" => args.extend(history_merge_args(&root, &request.sha)?),
        "checkout" => args.extend(checkout_args(&root, &request.sha, request.name.as_deref())?),
        "return" => {
            let name = request
                .name
                .ok_or_else(|| AppError::c("git.invalidBranch"))?;
            bounded(
                &root,
                &strings(&["check-ref-format", "--branch", &name]),
                64 * 1024,
                None,
            )?;
            args.extend(["switch".into(), "--".into(), name]);
        }
        "tag" => {
            let name = request
                .name
                .ok_or_else(|| AppError::c("git.invalidBranch"))?;
            bounded(
                &root,
                &strings(&["check-ref-format", &format!("refs/tags/{name}")]),
                64 * 1024,
                None,
            )?;
            args.extend(["tag".into(), "--".into(), name, request.sha]);
        }
        "reset" => {
            let mode = request.mode.unwrap_or_else(|| "mixed".into());
            if !["soft", "mixed", "hard"].contains(&mode.as_str()) {
                return Err(AppError::c("git.invalidQuery"));
            }
            backup(&root, &request.expected_head)?;
            args.extend([
                "reset".into(),
                format!("--{mode}"),
                request.sha,
                "--".into(),
            ]);
        }
        "recover" => {
            let reference = recovery_ref(&root)?;
            let saved = bounded(
                &root,
                &strings(&["rev-parse", "--verify", &reference]),
                1024,
                None,
            )?;
            let saved = String::from_utf8_lossy(&saved).trim().to_owned();
            valid_sha(&saved)?;
            args.extend(["reset".into(), "--hard".into(), saved, "--".into()]);
        }
        "rebase" => {
            backup(&root, &request.expected_head)?;
            args.extend(["rebase".into(), "--rebase-merges".into(), request.sha]);
        }
        "revert" | "cherry-pick" => {
            args.push(request.action.clone());
            if request.action == "revert" {
                args.push("--no-edit".into());
            } else {
                args.extend(cherry_pick_options(
                    request.no_commit.unwrap_or(false),
                    request.include_source.unwrap_or(false),
                )?);
            }
            if parent_count > 1 {
                let mainline = request
                    .mainline
                    .filter(|parent| *parent > 0 && (*parent as usize) <= parent_count)
                    .ok_or_else(|| AppError::c("git.invalidQuery"))?;
                args.extend(["-m".into(), mainline.to_string()]);
            }
            args.extend(["--".into(), request.sha]);
        }
        _ => return Err(AppError::c("git.invalidQuery")),
    }
    let output = if git::suppress_history_hooks(&request.action) {
        bounded_without_hooks(&root, &args, 64 * 1024, None)?
    } else {
        bounded(&root, &args, 64 * 1024, None)?
    };
    Ok(String::from_utf8_lossy(&output).into_owned())
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseEntry {
    pub sha: String,
    pub subject: String,
    pub parents: Vec<String>,
    pub time: i64,
    pub action: String,
    pub message: Option<String>,
    pub segment: usize,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebasePlan {
    pub root: String,
    pub gitdir: String,
    pub head: String,
    pub branch: String,
    pub base: String,
    pub entries: Vec<RebaseEntry>,
    pub order: Vec<String>,
}
#[tauri::command(async)]
pub fn git_rebase_plan(
    state: State<'_, AppState>,
    root: String,
    sha: String,
    limit: usize,
) -> AppResult<RebasePlan> {
    let path = state.authorize(&root)?;
    let root = path.to_string_lossy().into_owned();
    valid_sha(&sha)?;
    if limit == 0 || limit > limits().normal.rebase_commits {
        return Err(AppError::c("git.invalidQuery"));
    }
    let current = head(&root)?;
    guard(&path, &current, false)?;
    if !git::run_text_with_timeout(&root, &["merge-base", "--is-ancestor", &sha, "HEAD"])?.0 {
        return Err(AppError::c("git.rebasePlanChanged"));
    }
    let parents = bounded(
        &root,
        &strings(&["show", "-s", "--format=%P", &sha, "--"]),
        16 * 1024,
        None,
    )?;
    let base = String::from_utf8_lossy(&parents)
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_owned();
    let mut args = strings(&[
        "log",
        "--reverse",
        "--topo-order",
        "--no-show-signature",
        "--format=%H%x00%P%x00%ct%x00%s%x00",
    ]);
    args.push(format!("--max-count={}", limit + 1));
    args.push(if base.is_empty() {
        "HEAD".into()
    } else {
        format!("{base}..HEAD")
    });
    args.push("--".into());
    let output = bounded(&root, &args, 512 * 1024, None)?;
    let text = String::from_utf8_lossy(&output);
    let mut entries = Vec::new();
    for parts in text.split('\0').collect::<Vec<_>>().chunks(4) {
        if parts.len() != 4 {
            continue;
        }
        entries.push(RebaseEntry {
            sha: parts[0].trim_start_matches('\n').into(),
            parents: parts[1].split_whitespace().map(String::from).collect(),
            time: parts[2].parse().unwrap_or(0),
            subject: parts[3].into(),
            action: "pick".into(),
            message: None,
            segment: 0,
        });
        if entries.len() > limit {
            return Err(AppError::c("git.rebaseRangeLimit"));
        }
    }
    let mut children = HashMap::<String, usize>::new();
    for entry in &entries {
        for parent in &entry.parents {
            *children.entry(parent.clone()).or_default() += 1;
        }
    }
    let mut segment = 0;
    for index in 0..entries.len() {
        let boundary = entries[index].parents.len() > 1
            || children.get(&entries[index].sha).copied().unwrap_or(0) > 1;
        if boundary
            || (index > 0 && entries[index].parents.first() != Some(&entries[index - 1].sha))
        {
            segment += 1;
        }
        entries[index].segment = segment;
        if boundary {
            segment += 1;
        }
    }
    let gitdir = git::run_text_with_timeout(&root, &["rev-parse", "--absolute-git-dir"])?
        .1
        .trim()
        .to_owned();
    let order = entries.iter().map(|entry| entry.sha.clone()).collect();
    Ok(RebasePlan {
        root,
        gitdir,
        head: current,
        branch: branch(&path.to_string_lossy())?,
        base,
        entries,
        order,
    })
}

#[tauri::command(async)]
pub fn git_rebase_message(
    state: State<'_, AppState>,
    window: Window,
    root: String,
    request_id: String,
    sha: String,
) -> AppResult<String> {
    let root = state
        .authorize_window(window.label(), &root)?
        .to_string_lossy()
        .into_owned();
    valid_sha(&sha)?;
    let guard = read_job(&state, &window, &root, &request_id)?;
    let data = bounded(
        &root,
        &strings(&[
            "show",
            "--no-show-signature",
            "-s",
            "--format=%B",
            &sha,
            "--",
        ]),
        limits().rebase_message_bytes,
        Some(&guard.job.cancel),
    )?;
    Ok(String::from_utf8_lossy(&data).trim_end().to_owned())
}

fn command_quote(path: &Path) -> String {
    // Git executes editor commands through its POSIX shell on Windows as well.
    format!("'{}'", path.to_string_lossy().replace('\'', "'\\''"))
}
#[tauri::command(async)]
pub fn git_execute_rebase(
    state: State<'_, AppState>,
    root: String,
    mut plan: RebasePlan,
) -> AppResult<String> {
    let path = state.authorize(&root)?;
    let root = path.to_string_lossy().into_owned();
    clean(&path, &plan.head)?;
    if branch(&root)? != plan.branch
        || plan.entries.is_empty()
        || plan.entries.len() > limits().normal.rebase_commits
    {
        return Err(AppError::c("git.rebasePlanChanged"));
    }
    if !plan.base.is_empty() {
        valid_sha(&plan.base)?;
    }
    let range = if plan.base.is_empty() {
        "HEAD".into()
    } else {
        format!("{}..HEAD", plan.base)
    };
    let data = bounded(
        &root,
        &strings(&["rev-list", "--reverse", "--topo-order", &range, "--"]),
        32 * 1024,
        None,
    )?;
    let order: Vec<_> = String::from_utf8_lossy(&data)
        .split_whitespace()
        .map(String::from)
        .collect();
    if order != plan.order {
        return Err(AppError::c("git.rebasePlanChanged"));
    }
    let expected: std::collections::HashSet<_> = String::from_utf8_lossy(&data)
        .split_whitespace()
        .map(String::from)
        .collect();
    let mut supplied = std::collections::HashSet::new();
    for entry in &mut plan.entries {
        valid_sha(&entry.sha)?;
        if !supplied.insert(entry.sha.clone())
            || !expected.contains(&entry.sha)
            || !["pick", "edit", "reword", "squash", "drop"].contains(&entry.action.as_str())
            || entry.message.as_ref().is_some_and(|message| {
                message.is_empty() || message.len() > limits().rebase_message_bytes
            })
        {
            return Err(AppError::c("git.rebasePlanChanged"));
        }
        let canonical = bounded(
            &root,
            &strings(&["show", "-s", "--format=%P%x00%s", &entry.sha, "--"]),
            64 * 1024,
            None,
        )?;
        let canonical = String::from_utf8_lossy(&canonical);
        let (parents, subject) = canonical
            .split_once('\0')
            .ok_or_else(|| AppError::c("git.rebasePlanChanged"))?;
        if entry.parents
            != parents
                .split_whitespace()
                .map(String::from)
                .collect::<Vec<_>>()
        {
            return Err(AppError::c("git.rebasePlanChanged"));
        }
        entry.subject = subject.trim_end().into();
        if entry.action == "reword" && entry.message.is_none() {
            return Err(AppError::c("git.rebasePlanChanged"));
        }
        if entry.parents.len() > 1 && !["pick", "edit", "reword"].contains(&entry.action.as_str()) {
            return Err(AppError::c("git.rebasePlanChanged"));
        }
    }
    if supplied != expected {
        return Err(AppError::c("git.rebasePlanChanged"));
    }
    backup(&root, &plan.head)?;
    let hooks = git::GitHooksDisabled::new()?;
    plan.root = root.clone();
    plan.gitdir = git::run_text_with_timeout(&root, &["rev-parse", "--absolute-git-dir"])?
        .1
        .trim()
        .into();
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let file =
        Path::new(&plan.gitdir).join(format!("tide-rebase-{}-{stamp}.json", std::process::id()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let data = serde_json::to_vec(&plan).map_err(|_| AppError::c("git.rebasePlanChanged"))?;
    if data.len() > limits().rebase_plan_bytes {
        return Err(AppError::c("git.outputLimit"));
    }
    let mut output = options.open(&file)?;
    output.write_all(&data)?;
    output.flush()?;
    drop(output);
    let executable = command_quote(&std::env::current_exe()?);
    let mut command = git::git_cmd(&root);
    hooks.configure(&mut command);
    command
        .env("TIDE_GIT_PLAN", &file)
        .env(
            "GIT_SEQUENCE_EDITOR",
            format!("{executable} --tide-git-sequence-editor"),
        )
        .env(
            "GIT_EDITOR",
            format!("{executable} --tide-git-message-editor"),
        );
    command.args([
        "-c",
        "rebase.abbreviateCommands=false",
        "-c",
        &format!("core.abbrev={}", plan.head.len()),
        "rebase",
        "-i",
        "--rebase-merges",
    ]);
    if plan.base.is_empty() {
        command.arg("--root");
    } else {
        command.arg(&plan.base);
    }
    std::fs::write(
        Path::new(&plan.gitdir).join("tide-rebase-plan"),
        file.file_name()
            .ok_or_else(|| AppError::c("git.rebasePlanChanged"))?
            .to_string_lossy()
            .as_bytes(),
    )?;
    let mut args = strings(&["rebase", "-i", "--rebase-merges"]);
    if plan.base.is_empty() {
        args.push("--root".into());
    } else {
        args.push(plan.base.clone());
    }
    // The command already has its arguments; the runner owns output, timeout and helper cleanup.
    let result = run_command_timeout(
        &mut command,
        &root,
        &args,
        limits().stderr_bytes,
        None,
        None,
        limits().operation_timeout_seconds,
    );
    if result.is_err()
        && Path::new(&plan.gitdir).join("rebase-merge").exists()
        && std::fs::read_to_string(Path::new(&plan.gitdir).join("rebase-merge/done"))
            .unwrap_or_default()
            .trim()
            .is_empty()
    {
        let abort_args = strings(&["rebase", "--abort"]);
        let mut abort_command = git::git_cmd(&root);
        hooks.configure(&mut abort_command);
        abort_command.args(&abort_args);
        let _ = run_command_timeout(
            &mut abort_command,
            &root,
            &abort_args,
            64 * 1024,
            None,
            None,
            120,
        );
    }
    cleanup_rebase_plan(Path::new(&plan.gitdir));
    result.map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

fn plan_file(gitdir: &Path) -> AppResult<Option<std::path::PathBuf>> {
    let marker = gitdir.join("tide-rebase-plan");
    if !marker.exists() {
        return Ok(None);
    }
    if std::fs::metadata(&marker)?.len() > 256 {
        return Err(AppError::c("git.rebasePlanChanged"));
    }
    let name = std::fs::read_to_string(marker)?;
    if !name.starts_with("tide-rebase-") || !name.ends_with(".json") || name.contains(['/', '\\']) {
        return Err(AppError::c("git.rebasePlanChanged"));
    }
    let file = gitdir.join(name);
    if std::fs::metadata(&file)?.len() > 2 * 1024 * 1024 {
        return Err(AppError::c("git.rebasePlanChanged"));
    }
    Ok(Some(file))
}
pub(super) fn configure_rebase_editor(
    command: &mut std::process::Command,
    gitdir: &Path,
) -> AppResult<()> {
    if let Some(file) = plan_file(gitdir)? {
        command
            .args(["-c", "rebase.abbreviateCommands=false"])
            .env("TIDE_GIT_PLAN", file)
            .env(
                "GIT_EDITOR",
                format!(
                    "{} --tide-git-message-editor",
                    command_quote(&std::env::current_exe()?)
                ),
            );
    }
    Ok(())
}
pub(super) fn cleanup_rebase_plan(gitdir: &Path) {
    if gitdir.join("rebase-merge").exists() || gitdir.join("rebase-apply").exists() {
        return;
    }
    if let Ok(Some(file)) = plan_file(gitdir) {
        let _ = std::fs::remove_file(file);
    }
    let _ = std::fs::remove_file(gitdir.join("tide-rebase-plan"));
}
/// Validate against Git's actual merge-control segments before applying any commit.
fn transform_todo(original: &str, plan: &RebasePlan) -> AppResult<String> {
    let entries: HashMap<_, _> = plan
        .entries
        .iter()
        .enumerate()
        .map(|(rank, entry)| (entry.sha.clone(), (rank, entry)))
        .collect();
    let mut membership = HashMap::<String, usize>::new();
    let mut group = 0;
    for line in original.lines() {
        let fields: Vec<_> = line.split_whitespace().collect();
        let sha = if fields.first() == Some(&"pick") {
            fields.get(1)
        } else if fields.first() == Some(&"merge") {
            fields.get(2)
        } else {
            None
        };
        if let Some(sha) = sha {
            if let Some((_, entry)) = entries
                .values()
                .find(|(_, entry)| entry.sha.starts_with(*sha))
            {
                membership.insert(entry.sha.clone(), group);
            }
        }
        if fields.first() != Some(&"pick") {
            group += 1;
        }
    }
    for (before, after) in plan.order.iter().zip(&plan.entries) {
        if membership.get(before) != membership.get(&after.sha) {
            return Err(AppError::c("git.rebasePlanChanged"));
        }
    }
    let mut transformed = Vec::new();
    let mut picks: Vec<(usize, String)> = Vec::new();
    let flush = |picks: &mut Vec<(usize, String)>, output: &mut Vec<String>| -> AppResult<()> {
        picks.sort_by_key(|(rank, _)| *rank);
        output.extend(picks.drain(..).map(|(_, line)| line));
        Ok(())
    };
    for line in original.lines() {
        let fields: Vec<_> = line.split_whitespace().collect();
        if fields.first() == Some(&"pick") && fields.len() >= 2 {
            let (rank, entry) = entries
                .values()
                .find(|(_, entry)| entry.sha.starts_with(fields[1]))
                .ok_or_else(|| AppError::c("git.rebasePlanChanged"))?;
            // Only the action changes. The subject stays Git-generated, so client text cannot inject commands.
            picks.push((*rank, line.replacen("pick", &entry.action, 1)));
            continue;
        }
        flush(&mut picks, &mut transformed)?;
        if fields.first() == Some(&"merge") {
            let entry = fields
                .get(2)
                .and_then(|sha| {
                    entries
                        .values()
                        .find(|(_, entry)| entry.sha.starts_with(*sha))
                })
                .map(|(_, entry)| *entry);
            if let Some(entry) = entry {
                if entry.action == "reword" {
                    transformed.push(line.replacen("-C", "-c", 1));
                    continue;
                }
                transformed.push(line.into());
                if entry.action == "edit" {
                    transformed.push("break".into());
                }
                continue;
            }
        }
        transformed.push(line.into());
    }
    flush(&mut picks, &mut transformed)?;
    for (index, line) in transformed.iter().enumerate() {
        if line.starts_with("squash ")
            && (index == 0
                || !["pick ", "reword ", "edit ", "squash "]
                    .iter()
                    .any(|prefix| transformed[index - 1].starts_with(prefix)))
        {
            return Err(AppError::c("git.rebasePlanChanged"));
        }
    }
    Ok(transformed.join("\n") + "\n")
}

/// Small CLI helper used only by Git; handled before Tauri initializes a window.
pub fn editor_helper() -> Option<i32> {
    let args: Vec<_> = std::env::args_os().collect();
    let mode = args.get(1)?.to_string_lossy();
    if !["--tide-git-sequence-editor", "--tide-git-message-editor"].contains(&mode.as_ref()) {
        return None;
    }
    let result = (|| -> AppResult<()> {
        let file = std::env::var_os("TIDE_GIT_PLAN")
            .ok_or_else(|| AppError::c("git.rebasePlanChanged"))?;
        let target = Path::new(
            args.get(2)
                .ok_or_else(|| AppError::c("git.rebasePlanChanged"))?,
        );
        apply_editor(Path::new(&file), target, &mode)
    })();
    if let Err(error) = result {
        eprintln!("{error}");
        Some(1)
    } else {
        Some(0)
    }
}

fn apply_editor(file: &Path, target: &Path, mode: &str) -> AppResult<()> {
    if std::fs::metadata(file)?.len() > limits().rebase_plan_bytes as u64 {
        return Err(AppError::c("git.outputLimit"));
    }
    let plan: RebasePlan = serde_json::from_slice(&std::fs::read(file)?)
        .map_err(|_| AppError::c("git.rebasePlanChanged"))?;

    let canonical = crate::paths::canon(target)?;
    let gitdir = crate::paths::canon(Path::new(&plan.gitdir))?;
    if !crate::paths::is_inside(&gitdir, &canonical) {
        return Err(AppError::c("git.rebasePlanChanged"));
    }
    if mode == "--tide-git-message-editor" {
        let done = std::fs::read_to_string(gitdir.join("rebase-merge/done"))?;
        let command = done
            .lines()
            .rev()
            .find(|line| !line.starts_with('#') && !line.trim().is_empty())
            .unwrap_or("");
        let fields: Vec<_> = command.split_whitespace().collect();
        let token = if fields.first() == Some(&"merge") {
            fields.get(2)
        } else {
            fields.get(1)
        };
        if let Some(token) = token
            .filter(|token| token.len() >= 4 && token.bytes().all(|byte| byte.is_ascii_hexdigit()))
        {
            let matches: Vec<_> = plan
                .entries
                .iter()
                .filter(|entry| entry.sha.starts_with(*token))
                .collect();
            if matches.len() != 1 {
                return Err(AppError::c("git.rebasePlanChanged"));
            }
            if matches[0].action == "reword" || matches[0].action == "squash" {
                if let Some(message) = &matches[0].message {
                    std::fs::write(target, message)?;
                }
            }
        }
        return Ok(());
    }
    let original = std::fs::read_to_string(target)?;
    std::fs::write(target, transform_todo(&original, &plan)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn cherry_pick_source_footer_and_no_commit_follow_git_semantics() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        let base = repo.commit("base");
        repo.git(&["switch", "-c", "feature"]);
        repo.write("b", "feature");
        let source = repo.commit("feature");
        repo.git(&["switch", "main"]);
        let mut args = vec!["cherry-pick".to_owned()];
        args.extend(super::cherry_pick_options(false, true).unwrap());
        args.push(source.clone());
        repo.git(&args.iter().map(String::as_str).collect::<Vec<_>>());
        assert!(repo.git(&["log", "-1", "--format=%B"]).contains(&source));
        repo.git(&["reset", "--hard", &base]);
        let mut args = vec!["cherry-pick".to_owned()];
        args.extend(super::cherry_pick_options(true, false).unwrap());
        args.push(source);
        repo.git(&args.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(repo.git(&["rev-parse", "HEAD"]).trim(), base);
        assert!(!repo.git(&["diff", "--cached", "--name-only"]).is_empty());
        assert!(super::cherry_pick_options(true, true).is_err());
    }
    use super::*;
    #[test]
    fn checkout_prefers_the_confirmed_local_branch_and_rejects_moved_refs() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        let base = repo.commit("base");
        let args = history_branch_args(repo.path(), &base, "review", false).unwrap();
        repo.git(&args.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(branch(repo.path()).unwrap(), "main");
        let args = checkout_args(repo.path(), &base, Some("review")).unwrap();
        repo.git(&args.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(branch(repo.path()).unwrap(), "review");
        repo.write("a", "later");
        repo.commit("later");
        assert!(checkout_args(repo.path(), &base, Some("review")).is_err());
        let args = checkout_args(repo.path(), &base, None).unwrap();
        repo.git(&args.iter().map(String::as_str).collect::<Vec<_>>());
        assert!(branch(repo.path()).is_err());
        assert!(history_branch_args(repo.path(), &base, "--bad", true).is_err());
    }
    #[test]
    fn reset_primary_aborts_conflicts_discards_tracked_changes_and_keeps_untracked() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        repo.commit("base");
        repo.git(&["switch", "-c", "feature"]);
        repo.write("a", "feature");
        repo.commit("feature");
        repo.git(&["switch", "main"]);
        repo.write("a", "main");
        repo.commit("main");
        repo.git(&["switch", "feature"]);
        assert!(!git::run_text(repo.path(), &["merge", "main"]).unwrap().0);
        repo.write("keep.txt", "untracked");
        let preview = return_preview(repo.path(), Some("main")).unwrap();
        execute_return_reset(repo.path(), &preview).unwrap();
        assert_eq!(branch(repo.path()).unwrap(), "main");
        assert_eq!(
            std::fs::read_to_string(repo.root.join("a")).unwrap(),
            "main"
        );
        assert!(repo.root.join("keep.txt").is_file());
        assert!(git::read_status(&repo.root).unwrap().operation.is_none());
        repo.write("a", "staged");
        repo.git(&["add", "a"]);
        repo.write("a", "unstaged");
        let preview = return_preview(repo.path(), Some("main")).unwrap();
        repo.write("a", "changed after confirmation");
        assert!(execute_return_reset(repo.path(), &preview).is_err());
        execute_return_reset(
            repo.path(),
            &return_preview(repo.path(), Some("main")).unwrap(),
        )
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(repo.root.join("a")).unwrap(),
            "main"
        );
        assert!(repo.root.join("keep.txt").is_file());
    }
    #[test]
    fn reset_return_uses_confirmed_branch_and_protects_untracked_collisions() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        repo.commit("base");
        repo.git(&["branch", "-m", "master"]);
        assert_eq!(
            return_preview(repo.path(), Some("master")).unwrap().branch,
            "master"
        );
        repo.git(&["switch", "-c", "other"]);
        let other = head(repo.path()).unwrap();
        repo.git(&["switch", "master"]);
        repo.write("collision", "tracked");
        repo.commit("target");
        repo.git(&["switch", "other"]);
        repo.write("collision", "keep");
        repo.write("a", "dirty");
        assert!(execute_return_reset(
            repo.path(),
            &return_preview(repo.path(), Some("master")).unwrap()
        )
        .is_err());
        assert_eq!(head(repo.path()).unwrap(), other);
        assert_eq!(
            std::fs::read_to_string(repo.root.join("a")).unwrap(),
            "dirty"
        );
        repo.git(&["branch", "-D", "master"]);
        assert_eq!(
            return_preview(repo.path(), Some("master")).unwrap().branch,
            "other"
        );
    }
    #[test]
    fn reset_return_finds_the_recent_local_branch_from_detached_head() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        let base = repo.commit("base");
        repo.git(&["switch", "--detach", &base]);
        assert_eq!(
            return_preview(repo.path(), None).unwrap().branch,
            "main"
        );
    }
    #[test]
    fn reset_return_skips_a_stale_saved_branch_and_uses_the_current_branch() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        repo.commit("base");
        let preview = return_preview(repo.path(), Some("deleted-branch")).unwrap();
        assert_eq!(preview.branch, "main");
    }
    #[test]
    fn history_merge_retains_git_merge_options() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        repo.commit("base");
        repo.git(&["switch", "-c", "feature"]);
        repo.write("feature", "new");
        let target = repo.commit("feature");
        repo.git(&["switch", "main"]);
        repo.git(&["config", "merge.ff", "false"]);
        repo.git(&["config", "merge.log", "false"]);
        let args = history_merge_args(repo.path(), &target).unwrap();
        assert!(!args.iter().any(|arg| arg == "--log"));
        repo.git(&args.iter().map(String::as_str).collect::<Vec<_>>());
        assert!(
            repo.git(&["show", "-s", "--format=%P", "HEAD"])
                .split_whitespace()
                .count()
                == 2
        );
    }
    #[test]
    fn todo_subjects_cannot_inject_commands_or_ignore_cross_segment_moves() {
        let entries = (1..=3)
            .map(|i| RebaseEntry {
                sha: format!("{i:x}").repeat(40),
                subject: "unsafe\nexec touch injected".into(),
                parents: vec![],
                time: 0,
                action: "pick".into(),
                message: None,
                segment: 0,
            })
            .collect::<Vec<_>>();
        let mut plan = RebasePlan {
            root: String::new(),
            gitdir: String::new(),
            head: String::new(),
            branch: String::new(),
            base: String::new(),
            order: entries.iter().map(|entry| entry.sha.clone()).collect(),
            entries,
        };
        let original = "pick 1111111 first\npick 2222222 second\nlabel boundary\nreset boundary\npick 3333333 third\n";
        let safe = transform_todo(original, &plan).unwrap();
        assert!(!safe.contains("exec"));
        plan.entries.swap(0, 1);
        let reordered = transform_todo(original, &plan).unwrap();
        assert!(reordered.starts_with("pick 2222222 second\npick 1111111 first"));
        plan.entries.swap(0, 2);
        assert!(transform_todo(original, &plan).is_err());
    }
    #[test]
    fn squash_message_editor_preserves_the_portable_user_edit() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let gitdir = repo.root.join(".git");
        let sha = "a".repeat(40);
        let message = "Release (+1 squashed commits)\n\nSquashed commits:\n[bbbbbbbbbb] Fix history order";
        let plan = RebasePlan {
            root: repo.path().into(),
            gitdir: gitdir.to_string_lossy().into_owned(),
            head: sha.clone(),
            branch: "main".into(),
            base: String::new(),
            order: vec![sha.clone()],
            entries: vec![RebaseEntry {
                sha: sha.clone(),
                subject: "Release".into(),
                parents: vec![],
                time: 0,
                action: "squash".into(),
                message: Some(message.into()),
                segment: 0,
            }],
        };
        let plan_file = gitdir.join("tide-rebase-test.json");
        std::fs::write(&plan_file, serde_json::to_vec(&plan).unwrap()).unwrap();
        std::fs::create_dir_all(gitdir.join("rebase-merge")).unwrap();
        std::fs::write(
            gitdir.join("rebase-merge/done"),
            format!("pick {} base\nsquash {} combined\n", &sha[..8], &sha[..8]),
        )
        .unwrap();
        let target = gitdir.join("SQUASH_MSG");
        std::fs::write(&target, "Git-generated default").unwrap();

        apply_editor(&plan_file, &target, "--tide-git-message-editor").unwrap();

        assert_eq!(std::fs::read_to_string(target).unwrap(), message);
    }
    #[test]
    fn subprocess_editor() {
        // Invoked in a separate test process by Git; no process-wide environment mutation.
        let Some(mode) = std::env::var_os("TIDE_GIT_TEST_EDITOR") else {
            return;
        };
        apply_editor(
            Path::new(&std::env::var_os("TIDE_GIT_PLAN").unwrap()),
            Path::new(&std::env::var_os("TIDE_GIT_TEST_TARGET").unwrap()),
            &mode.to_string_lossy(),
        )
        .unwrap();
    }
    #[test]
    fn real_interactive_rebase_rewords_and_preserves_merge_structure() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        let base = repo.commit("base");
        repo.git(&["checkout", "-qb", "feature"]);
        repo.write("feature", "feature");
        let feature = repo.commit("feature");
        repo.git(&["checkout", "-q", "main"]);
        repo.write("main", "main");
        let main = repo.commit("main");
        repo.git(&["merge", "--no-ff", "--no-edit", "feature"]);
        let merge = head(repo.path()).unwrap();
        let gitdir = repo.root.join(".git");
        let entries = vec![
            RebaseEntry {
                sha: main,
                subject: "main".into(),
                parents: vec![base.clone()],
                time: 0,
                action: "pick".into(),
                message: None,
                segment: 0,
            },
            RebaseEntry {
                sha: feature,
                subject: "feature".into(),
                parents: vec![base.clone()],
                time: 0,
                action: "reword".into(),
                message: Some("feature renamed\n\nFull body preserved.\n\nSigned-off-by: Test User <test@example.invalid>".into()),
                segment: 1,
            },
            RebaseEntry {
                sha: merge.clone(),
                subject: "merge".into(),
                parents: vec![],
                time: 0,
                action: "pick".into(),
                message: None,
                segment: 2,
            },
        ];
        let plan = RebasePlan {
            root: repo.path().into(),
            gitdir: gitdir.to_string_lossy().into_owned(),
            head: merge,
            branch: "main".into(),
            base: base.clone(),
            order: entries.iter().map(|entry| entry.sha.clone()).collect(),
            entries,
        };
        let file = gitdir.join("plan.json");
        std::fs::write(&file, serde_json::to_vec(&plan).unwrap()).unwrap();
        let executable = command_quote(&std::env::current_exe().unwrap());
        for (name, mode) in [
            ("sequence.sh", "--tide-git-sequence-editor"),
            ("message.sh", "--tide-git-message-editor"),
        ] {
            let script = gitdir.join(name);
            std::fs::write(&script, format!("#!/bin/sh\nTIDE_GIT_TEST_TARGET=\"$1\" TIDE_GIT_TEST_EDITOR='{mode}' {executable} --exact commands::git_graph_actions::tests::subprocess_editor --nocapture\n")).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700)).unwrap();
            }
        }
        let args = strings(&["rebase", "-i", "--rebase-merges", &base]);
        let mut command = git::git_cmd(repo.path());
        command
            .args(&args)
            .env("TIDE_GIT_PLAN", file)
            .env(
                "GIT_SEQUENCE_EDITOR",
                command_quote(&gitdir.join("sequence.sh")),
            )
            .env("GIT_EDITOR", command_quote(&gitdir.join("message.sh")));
        run_command_timeout(&mut command, repo.path(), &args, 64 * 1024, None, None, 30).unwrap();
        assert_eq!(
            repo.git(&["show", "-s", "--format=%P", "HEAD"])
                .split_whitespace()
                .count(),
            2
        );
        assert!(repo
            .git(&["log", "--format=%B"])
            .contains("feature renamed\n\nFull body preserved.\n\nSigned-off-by: Test User <test@example.invalid>"));
        assert!(repo.root.join("feature").exists());
        assert!(repo.root.join("main").exists());
    }
}
