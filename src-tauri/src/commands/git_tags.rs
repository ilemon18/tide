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
use serde::{Deserialize, Serialize};
use std::{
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
