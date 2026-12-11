use super::{
    git,
    git_graph::{
        bounded, limits, profile, read_job, record, run_command_timeout, stream, strings, valid_sha,
    },
};
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use sha2::{Digest, Sha256};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::BufReader,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tauri::{State, Window};

#[derive(Clone, Serialize, Deserialize)]
pub struct GitTag {
    pub name: String,
    pub sha: String,
    pub commit: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagSyncChange {
    pub name: String,
    pub action: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagSyncPreview {
    pub remote: String,
    pub fingerprint: String,
    pub local_count: usize,
    pub remote_count: usize,
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
    pub cache_changed: bool,
    pub changes: Vec<TagSyncChange>,
    pub omitted: Vec<TagSyncChange>,
    pub omitted_count: usize,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagPage {
    tags: Vec<GitTag>,
    has_more: bool,
}
fn page(
    root: &str,
    offset: usize,
    limit: usize,
    search: String,
    light: bool,
    cancel: Option<&AtomicBool>,
) -> AppResult<TagPage> {
    let limit = limit.clamp(1, profile(light).page);
    let args = strings(&["for-each-ref", "--sort=refname", "--format=%(refname:strip=2)%00%(objectname)%00%(*objectname)%00%(objecttype)%00%(*objecttype)", "refs/tags/"]);
    let mut command = git::git_cmd(root);
    command.args(&args);
    let enough = Arc::new(AtomicBool::new(false));
    let done = enough.clone();
    let tags = stream(
        &mut command,
        root,
        &args,
        cancel,
        None,
        limits().read_timeout_seconds,
        enough,
        move |stdout| {
            let mut reader = BufReader::new(stdout);
            let mut tags = Vec::new();
            let mut seen = 0;
            while let Some(line) = record(&mut reader, b'\n', 32 * 1024)? {
                let text = String::from_utf8_lossy(&line);
                let fields: Vec<_> = text.split('\0').collect();
                if fields.len() != 5 || !fields[0].to_lowercase().contains(&search.to_lowercase()) {
                    continue;
                }
                if seen >= offset {
                    tags.push(GitTag {
                        name: fields[0].into(),
                        sha: fields[1].into(),
                        commit: if fields[3] == "commit" {
                            fields[1]
                        } else if fields[4] == "commit" {
                            fields[2]
                        } else {
                            ""
                        }
                        .into(),
                    });
                }
                seen += 1;
                if tags.len() > limit {
                    done.store(true, Ordering::Relaxed);
                    break;
                }
            }
            Ok(tags)
        },
    )?;
    Ok(TagPage {
        has_more: tags.len() > limit,
        tags: tags.into_iter().take(limit).collect(),
    })
}
#[tauri::command(async)]
pub fn git_tag_page(
    state: State<'_, AppState>,
    window: Window,
    root: String,
    request_id: String,
    offset: usize,
    limit: usize,
    search: String,
    light: bool,
) -> AppResult<TagPage> {
    let root = state.authorize(&root)?.to_string_lossy().into_owned();
    let guard = read_job(&state, &window, &root, &request_id)?;
    page(&root, offset, limit, search, light, Some(&guard.job.cancel))
}

fn tag_sync_remote_url(root: &str, remote: &str, expected_url: &str) -> AppResult<()> {
    if remote.is_empty() || remote.len() > 256 || expected_url.len() > 4096 {
        return Err(AppError::c("git.invalidQuery"));
    }
    bounded(
        root,
        &strings(&["check-ref-format", &format!("refs/remotes/{remote}/probe")]),
        1024,
        None,
    )?;
    let remotes = super::git_config::remotes(root)?;
    let selected = remotes
        .iter()
        .find(|item| item.name == remote)
        .ok_or_else(|| AppError::c("git.unknownRemote"))?;
    if selected.url != expected_url {
        return Err(AppError::c("git.tagSyncRemoteChanged"));
    }
    Ok(())
}

fn read_tag_map(
    root: &str,
    remote: Option<&str>,
    cancel: Option<&AtomicBool>,
) -> AppResult<BTreeMap<String, String>> {
    let args = match remote {
        Some(remote) => strings(&["ls-remote", "--tags", "--refs", "--", remote]),
        None => strings(&[
            "for-each-ref",
            "--sort=refname",
            "--format=%(refname:strip=2)%00%(objectname)",
            "refs/tags/",
        ]),
    };
    let bytes = bounded(root, &args, limits().normal.output_bytes, cancel)?;
    let mut tags = BTreeMap::new();
    for line in bytes.split(|byte| *byte == b'\n').filter(|line| !line.is_empty()) {
        let text = String::from_utf8_lossy(line);
        let (name, sha) = if remote.is_some() {
            let Some((sha, reference)) = text.trim_end().split_once('\t') else {
                continue;
            };
            let Some(name) = reference.strip_prefix("refs/tags/") else {
                continue;
            };
            (name, sha)
        } else {
            let Some((name, sha)) = text.trim_end().split_once('\0') else {
                continue;
            };
            (name, sha)
        };
        if name.is_empty() || name.len() > 1024 || name.chars().any(char::is_control) {
            return Err(AppError::c("git.invalidQuery"));
        }
        valid_sha(sha)?;
        bounded(
            root,
            &strings(&["check-ref-format", &format!("refs/tags/{name}")]),
            1024,
            cancel,
        )?;
        if tags.insert(name.to_owned(), sha.to_owned()).is_some() {
            return Err(AppError::c("git.invalidQuery"));
        }
        if tags.len() > limits().normal.refs {
            return Err(AppError::c("git.outputLimit"));
        }
    }
    Ok(tags)
}

fn read_remote_tag_cache(root: &str, remote: &str, cancel: Option<&AtomicBool>) -> AppResult<BTreeMap<String, String>> {
    let prefix = format!("refs/tide/remote-tags/{remote}/");
    let args = strings(&[
        "for-each-ref",
        "--sort=refname",
        "--format=%(refname)%00%(objectname)",
        &prefix,
    ]);
    let bytes = bounded(root, &args, limits().normal.output_bytes, cancel)?;
    let mut tags = BTreeMap::new();
    for line in bytes.split(|byte| *byte == b'\n').filter(|line| !line.is_empty()) {
        let text = String::from_utf8_lossy(line);
        let Some((reference, sha)) = text.trim_end().split_once('\0') else { continue };
        let Some(name) = reference.strip_prefix(&prefix) else { continue };
        if name.is_empty() || name.len() > 1024 || name.chars().any(char::is_control) {
            return Err(AppError::c("git.invalidQuery"));
        }
        valid_sha(sha)?;
        bounded(root, &strings(&["check-ref-format", &format!("refs/tags/{name}")]), 1024, cancel)?;
        if tags.insert(name.to_owned(), sha.to_owned()).is_some() {
            return Err(AppError::c("git.invalidQuery"));
        }
        if tags.len() > limits().normal.refs {
            return Err(AppError::c("git.outputLimit"));
        }
    }
    Ok(tags)
}

fn tag_sync_snapshot(
    root: &str,
    remote: &str,
    expected_url: &str,
    cancel: Option<&AtomicBool>,
) -> AppResult<(BTreeMap<String, String>, BTreeMap<String, String>, bool, String)> {
    git::require_work_repo(root)?;
    tag_sync_remote_url(root, remote, expected_url)?;
    let local = read_tag_map(root, None, cancel)?;
    let remote_tags = read_tag_map(root, Some(remote), cancel)?;
    let cache = read_remote_tag_cache(root, remote, cancel)?;
    let mut hash = Sha256::new();
    hash.update(b"tide-tag-sync-v1\0");
    for (kind, tags) in [
        (b"local".as_slice(), &local),
        (b"remote".as_slice(), &remote_tags),
        (b"cache".as_slice(), &cache),
    ] {
        hash.update(kind);
        hash.update([0]);
        for (name, sha) in tags {
            hash.update((name.len() as u64).to_be_bytes());
            hash.update(name.as_bytes());
            hash.update(sha.as_bytes());
        }
    }
    let cache_changed = cache != remote_tags;
    Ok((local, remote_tags, cache_changed, format!("{:x}", hash.finalize())))
}

fn tag_sync_preview(
    root: &str,
    remote: &str,
    expected_url: &str,
    cancel: Option<&AtomicBool>,
) -> AppResult<TagSyncPreview> {
    let (local, remote_tags, cache_changed, fingerprint) = tag_sync_snapshot(root, remote, expected_url, cancel)?;
    let names = local.keys().chain(remote_tags.keys()).cloned().collect::<BTreeSet<_>>();
    let mut preview = TagSyncPreview {
        remote: remote.into(),
        fingerprint,
        local_count: local.len(),
        remote_count: remote_tags.len(),
        added: 0,
        updated: 0,
        removed: 0,
        cache_changed,
        changes: Vec::new(),
        omitted: Vec::new(),
        omitted_count: 0,
    };
    for name in names {
        let action = match (local.get(&name), remote_tags.get(&name)) {
            (None, Some(_)) => { preview.added += 1; "added" }
            (Some(old), Some(new)) if old != new => { preview.updated += 1; "updated" }
            (Some(_), None) => { preview.removed += 1; "removed" }
            _ => continue,
        };
        let change = TagSyncChange { name, action: action.into() };
        if preview.changes.len() < 100 {
            preview.changes.push(change);
        } else {
            preview.omitted_count += 1;
            if preview.omitted.len() < 100 { preview.omitted.push(change); }
        }
    }
    Ok(preview)
}

#[tauri::command(async)]
pub fn git_tag_sync_preview(
    state: State<'_, AppState>,
    window: Window,
    root: String,
    remote: String,
    expected_url: String,
    request_id: String,
) -> AppResult<TagSyncPreview> {
    let root = state.authorize(&root)?.to_string_lossy().into_owned();
    let guard = read_job(&state, &window, &root, &request_id)?;
    tag_sync_preview(&root, &remote, &expected_url, Some(&guard.job.cancel))
}

fn sync_tags(root: &str, remote: &str, expected_url: &str, expected_fingerprint: &str) -> AppResult<String> {
    if expected_fingerprint.len() != 64 || !expected_fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::c("git.invalidQuery"));
    }
    let (_, _, _, fingerprint) = tag_sync_snapshot(root, remote, expected_url, None)?;
    if fingerprint != expected_fingerprint { return Err(AppError::c("git.tagSyncChanged")); }
    let local_refspec = "+refs/tags/*:refs/tags/*";
    let cache_refspec = format!("+refs/tags/*:refs/tide/remote-tags/{remote}/*");
    let args = strings(&["fetch", "--atomic", "--no-tags", "--prune", "--force", "--", remote, local_refspec, &cache_refspec]);
    let mut command = git::git_cmd(root);
    command.args(&args);
    let output = run_command_timeout(
        &mut command,
        root,
        &args,
        64 * 1024,
        None,
        None,
        limits().operation_timeout_seconds,
    )?;
    Ok(String::from_utf8_lossy(&output).into_owned())
}

#[tauri::command(async)]
pub fn git_tag_sync_execute(
    state: State<'_, AppState>,
    root: String,
    remote: String,
    expected_url: String,
    expected_fingerprint: String,
) -> AppResult<String> {
    let root = state.authorize(&root)?.to_string_lossy().into_owned();
    sync_tags(&root, &remote, &expected_url, &expected_fingerprint)
}

fn tag_ref(root: &str, tag: &GitTag) -> AppResult<String> {
    git::require_work_repo(root)?;
    if tag.name.len() > 1024 {
        return Err(AppError::c("git.invalidQuery"));
    }
    valid_sha(&tag.sha)?;
    let full = format!("refs/tags/{}", tag.name);
    bounded(root, &strings(&["check-ref-format", &full]), 1024, None)?;
    let value = bounded(
        root,
        &strings(&["rev-parse", "--verify", &full]),
        1024,
        None,
    )?;
    if String::from_utf8_lossy(&value).trim() != tag.sha {
        return Err(AppError::c("git.graphChanged"));
    }
    Ok(full)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCreated {
    pub tag: GitTag,
    pub push_error: Option<AppError>,
}
fn create_tag(
    root: &str,
    name: &str,
    target: &str,
    remote: Option<&str>,
    expected_head: &str,
) -> AppResult<TagCreated> {
    git::require_work_repo(root)?;
    if name.len() > 1024
        || target.len() < 7
        || target.len() > 64
        || !target.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(AppError::c("git.invalidQuery"));
    }
    valid_sha(expected_head)?;
    if git::read_status(std::path::Path::new(root))?.head != expected_head {
        return Err(AppError::c("git.graphChanged"));
    }
    bounded(
        root,
        &strings(&["check-ref-format", &format!("refs/tags/{name}")]),
        1024,
        None,
    )?;
    if let Some(remote) = remote {
        if !super::git_config::remotes(root)?
            .iter()
            .any(|item| item.name == remote)
        {
            return Err(AppError::c("git.unknownRemote"));
        }
    }
    let commit = bounded(
        root,
        &strings(&["rev-parse", "--verify", &format!("{target}^{{commit}}")]),
        1024,
        None,
    )?;
    let sha = String::from_utf8_lossy(&commit).trim().to_owned();
    valid_sha(&sha)?;
    bounded(root, &strings(&["tag", "--", name, &sha]), 64 * 1024, None)?;
    let full = format!("refs/tags/{name}");
    let push_error = remote.and_then(|remote| {
        let args = strings(&[
            "-c",
            "push.followTags=false",
            "push",
            "--",
            remote,
            &format!("{sha}:{full}"),
        ]);
        let mut command = git::git_cmd(root);
        command.args(&args);
        run_command_timeout(
            &mut command,
            root,
            &args,
            64 * 1024,
            None,
            None,
            limits().operation_timeout_seconds,
        )
        .err()
    });
    Ok(TagCreated {
        tag: GitTag {
            name: name.into(),
            sha: sha.clone(),
            commit: sha,
        },
        push_error,
    })
}
#[tauri::command(async)]
pub fn git_create_tag(
    state: State<'_, AppState>,
    root: String,
    name: String,
    target: String,
    remote: Option<String>,
    expected_head: String,
) -> AppResult<TagCreated> {
    create_tag(
        &state.authorize(&root)?.to_string_lossy(),
        &name,
        &target,
        remote.as_deref(),
        &expected_head,
    )
}
fn delete_tags(root: &str, tags: &[GitTag]) -> AppResult<()> {
    if tags.is_empty() || tags.len() > limits().normal.refs {
        return Err(AppError::c("git.invalidQuery"));
    }
    let mut input = "start\n".to_owned();
    let mut seen = std::collections::HashSet::new();
    for tag in tags {
        let full = tag_ref(root, tag)?;
        if !seen.insert(full.clone()) {
            return Err(AppError::c("git.invalidQuery"));
        }
        input.push_str(&format!("delete {full} {}\n", tag.sha));
    }
    input.push_str("prepare\ncommit\n");
    let args = strings(&["update-ref", "--stdin"]);
    let mut command = git::git_cmd(root);
    command.args(&args);
    run_command_timeout(
        &mut command,
        root,
        &args,
        64 * 1024,
        None,
        Some(input.as_bytes()),
        limits().operation_timeout_seconds,
    )?;
    Ok(())
}
#[tauri::command(async)]
pub fn git_delete_tags(
    state: State<'_, AppState>,
    root: String,
    tags: Vec<GitTag>,
) -> AppResult<()> {
    delete_tags(&state.authorize(&root)?.to_string_lossy(), &tags)
}
#[tauri::command(async)]
pub fn git_tag_action(
    state: State<'_, AppState>,
    root: String,
    tag: GitTag,
    action: String,
    remote: Option<String>,
    expected_head: String,
) -> AppResult<String> {
    let root = state.authorize(&root)?.to_string_lossy().into_owned();
    let full = tag_ref(&root, &tag)?;
    let args = if action == "checkout" {
        valid_sha(&expected_head)?;
        let head = bounded(&root, &strings(&["rev-parse", "HEAD"]), 1024, None)?;
        if String::from_utf8_lossy(&head).trim() != expected_head {
            return Err(AppError::c("git.graphChanged"));
        }
        if git::read_status(std::path::Path::new(&root))?
            .operation
            .is_some()
        {
            return Err(AppError::c("git.branchDirty"));
        }
        let commit = bounded(
            &root,
            &strings(&["rev-parse", "--verify", &format!("{full}^{{commit}}")]),
            1024,
            None,
        )?;
        strings(&[
            "switch",
            "--detach",
            String::from_utf8_lossy(&commit).trim(),
        ])
    } else if action == "push" {
        let remote = remote.ok_or_else(|| AppError::c("git.unknownRemote"))?;
        if !super::git_config::remotes(&root)?
            .iter()
            .any(|item| item.name == remote)
        {
            return Err(AppError::c("git.unknownRemote"));
        }
        strings(&[
            "-c",
            "push.followTags=false",
            "push",
            "--",
            &remote,
            &format!("{}:{full}", tag.sha),
        ])
    } else {
        return Err(AppError::c("git.invalidQuery"));
    };
    let mut command = git::git_cmd(&root);
    command.args(&args);
    Ok(String::from_utf8_lossy(&run_command_timeout(
        &mut command,
        &root,
        &args,
        64 * 1024,
        None,
        None,
        limits().operation_timeout_seconds,
    )?)
    .into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tags_page_annotated_targets_and_guard_atomic_deletion() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        let sha = repo.commit("base");
        for name in ["a", "b", "c"] {
            repo.git(&["tag", name]);
        }
        repo.git(&["tag", "-a", "annotated", "-m", "note"]);
        let first = page(repo.path(), 0, 2, "".into(), false, None).unwrap();
        assert!(first.has_more);
        assert_eq!(first.tags[1].commit, sha);
        assert_eq!(
            page(repo.path(), 2, 2, "".into(), false, None)
                .unwrap()
                .tags
                .len(),
            2
        );
        let tags = page(repo.path(), 0, 200, "".into(), false, None)
            .unwrap()
            .tags;
        let mut stale = tags.clone();
        stale[1].sha = "f".repeat(40);
        assert!(delete_tags(repo.path(), &stale).is_err());
        assert_eq!(repo.git(&["tag", "-l"]).lines().count(), 4);
        delete_tags(repo.path(), &tags).unwrap();
        assert!(repo.git(&["tag", "-l"]).trim().is_empty());
    }
    #[test]
    fn tag_creation_pins_commit_and_reports_push_failure_separately() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "base");
        let base = repo.commit("base");
        let remote = super::super::git_test_repo::TestRepo::new();
        repo.git(&["remote", "add", "origin", remote.path()]);
        let created = create_tag(repo.path(), "release", &base[..8], None, &base).unwrap();
        assert_eq!(created.tag.sha, base);
        assert!(created.push_error.is_none());
        let pushed =
            create_tag(repo.path(), "remote-release", &base, Some("origin"), &base).unwrap();
        assert!(pushed.push_error.is_none());
        assert_eq!(
            remote
                .git(&["rev-parse", "refs/tags/remote-release"])
                .trim(),
            base
        );
        repo.git(&[
            "remote",
            "set-url",
            "origin",
            repo.root.join("missing").to_str().unwrap(),
        ]);
        let partial =
            create_tag(repo.path(), "local-retained", &base, Some("origin"), &base).unwrap();
        assert!(partial.push_error.is_some());
        assert_eq!(
            repo.git(&["rev-parse", "refs/tags/local-retained"]).trim(),
            base
        );
        assert!(create_tag(repo.path(), "invalid tag", &base, None, &base).is_err());
    }
}
