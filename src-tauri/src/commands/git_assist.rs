//! Bounded, read-only Git inputs for Source Control. Only explicit Agent actions send any data.
use super::git::{
    preview_limits, preview_too_large, run_text_limited, run_text_with_timeout, GitDiffFull,
    PreviewValues,
};
use super::git_graph::valid_sha;
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use tauri::{AppHandle, State};

#[derive(Deserialize)]
struct MessageLimits {
    recent: usize,
}

fn limits() -> &'static MessageLimits {
    static LIMITS: std::sync::OnceLock<MessageLimits> = std::sync::OnceLock::new();
    LIMITS.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/lib/commitMessageLimits.json"))
            .expect("checked-in commit message limits")
    })
}

fn bounded(root: &str, args: &[&str], limit: usize) -> AppResult<String> {
    let (ok, out) = run_text_limited(root, args, limit)?;
    if !ok {
        return Err(AppError::new(out.trim().to_owned()));
    }
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedContext {
    patch: String,
    fingerprint: String,
    subjects: Vec<String>,
    truncated: bool,
}

fn staged_context(root: &str, preview: &PreviewValues, with_examples: bool) -> AppResult<StagedContext> {
    super::git::ensure_no_operation(root)?;
    if !bounded(root, &["ls-files", "--unmerged", "-z", "--", "."], 1)?.is_empty() {
        return Err(AppError::c("git.stagedChanged"));
    }
    let head = || run_text_with_timeout(root, &["rev-parse", "--verify", "--quiet", "HEAD"]);
    let (has_head, before) = head()?;
    // Hash the entire stream so changes beyond the preview invalidate a proposal too.
    let mut digest = Sha256::new();
    digest.update(before.as_bytes());
    let limit = preview.bytes + 1;
    let (patch, fingerprint) = super::git::read_git_output(root, &[
        "diff", "--cached", "--relative", "--full-index", "--no-color", "--no-ext-diff",
        "--no-textconv", "--ita-invisible-in-index", "-M", "--", ".",
    ], move |mut stdout| {
        let mut bytes = Vec::new();
        let mut buffer = [0; 16384];
        loop {
            let n = stdout.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            digest.update(&buffer[..n]);
            bytes.extend_from_slice(&buffer[..n.min(limit - bytes.len())]);
        }
        Ok((String::from_utf8_lossy(&bytes).into_owned(), format!("{:x}", digest.finalize())))
    })?;
    if patch.is_empty() {
        return Err(AppError::c("git.nothingStaged"));
    }
    let (ok, after) = head()?;
    if has_head != ok || before != after {
        return Err(AppError::c("git.stagedChanged"));
    }
    let truncated = preview_too_large(&patch, preview);
    let subjects = if with_examples && has_head {
        let recent = format!("-{}", limits().recent);
        bounded(root, &["log", "--no-show-signature", "--format=%s", &recent, "--", "."],
            preview.bytes.min(4096)).unwrap_or_default()
            .lines().map(str::to_owned).collect()
    } else {
        Vec::new()
    };
    Ok(StagedContext {
        patch: if truncated { String::new() } else { patch },
        fingerprint,
        subjects,
        truncated,
    })
}

#[tauri::command(async)]
pub fn git_staged_context(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    with_examples: bool,
) -> AppResult<StagedContext> {
    let root = state.authorize(&root)?;
    staged_context(&root.to_string_lossy(), &preview_limits(&app), with_examples)
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PullRange {
    pub branch: String,
    pub before: String,
    pub after: String,
    pub upstream: String,
}

#[derive(Serialize)]
pub struct PullOutcome {
    pub output: String,
    pub range: Option<PullRange>,
}

/// Count incoming commits against the fetched tip, excluding merge commits and replayed local
/// commits made by the integration itself. The file comparison uses actual local endpoints.
pub(super) fn pull(
    root: &str,
    branch: &str,
    reference: &str,
    upstream: Option<&str>,
    integrate: impl FnOnce() -> AppResult<String>,
) -> AppResult<PullOutcome> {
    let tip = |name: &str| {
        run_text_with_timeout(root, &["rev-parse", "--verify", name])
            .ok().filter(|(ok, _)| *ok).map(|(_, sha)| sha.trim().to_string())
    };
    let before = tip(reference);
    let incoming = upstream.and_then(tip);
    let output = integrate()?;
    // Missing metadata must never turn a successful pull into a reported failure.
    let range = before.zip(tip(reference)).and_then(|(before, after)| {
        if before == after {
            return None;
        }
        let upstream = if upstream.is_some() { incoming? } else { after.clone() };
        Some(PullRange { branch: branch.to_owned(), before, after, upstream })
    });
    Ok(PullOutcome { output, range })
}

#[derive(Serialize)]
struct IncomingCommit {
    sha: String,
    subject: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullSummary {
    range: PullRange,
    commit_count: usize,
    commits: Vec<IncomingCommit>,
    file_count: usize,
    files: Vec<String>,
}

fn pull_summary(root: &str, range: PullRange, preview: &PreviewValues) -> AppResult<PullSummary> {
    valid_sha(&range.before)?;
    valid_sha(&range.after)?;
    valid_sha(&range.upstream)?;
    let incoming = format!("{}..{}", range.before, range.upstream);
    let invalid = || AppError::c("git.invalidQuery");
    let commit_count = bounded(root, &["rev-list", "--count", &incoming, "--"], 64)?
        .trim().parse::<usize>().map_err(|_| invalid())?;
    let limit = format!("-{}", limits().recent);
    let history = bounded(root, &[
        "log", "--no-show-signature", "--format=%H%x00%s", &limit, &incoming, "--",
    ], preview.bytes.min(8192))?;
    let commits = history.lines().filter_map(|line| {
        let (sha, subject) = line.split_once('\0')?;
        valid_sha(sha).ok()?;
        Some(IncomingCommit { sha: sha.to_owned(), subject: subject.to_owned() })
    }).collect();
    let diff = |format: &str, cap| bounded(root, &[
        "diff", "--relative", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color",
        format, "-z", &range.before, &range.after, "--", ".",
    ], cap);
    // Avoid computing line statistics for every file. Only a clipped path list needs a second pass.
    let names = diff("--name-only", preview.bytes)?;
    let file_count = if names.len() < preview.bytes {
        names.matches('\0').count()
    } else {
        diff("--shortstat", 512)?
            .split_whitespace()
            .next()
            .and_then(|n| n.parse::<usize>().ok())
            .ok_or_else(invalid)?
    };
    let files = names.split_inclusive('\0')
        .filter_map(|item| item.strip_suffix('\0'))
        .take(super::git_graph::profile(true).page).map(str::to_owned).collect();
    Ok(PullSummary { range, commit_count, commits, file_count, files })
}

#[tauri::command(async)]
pub fn git_pull_summary(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    range: PullRange,
) -> AppResult<PullSummary> {
    let root = state.authorize(&root)?;
    pull_summary(&root.to_string_lossy(), range, &preview_limits(&app))
}

fn pull_patch(root: &str, range: &PullRange, rel: &str, preview: &PreviewValues) -> AppResult<GitDiffFull> {
    valid_sha(&range.before)?;
    valid_sha(&range.after)?;
    if rel.is_empty() || rel.contains('\0') {
        return Err(AppError::c("path.invalidEmpty"));
    }
    let patch = bounded(root, &[
        "--literal-pathspecs", "diff", "--relative", "--no-ext-diff", "--no-textconv",
        "--no-renames", "--no-color", &range.before, &range.after, "--", rel,
    ], preview.bytes + 1)?;
    let truncated = preview_too_large(&patch, preview);
    Ok(GitDiffFull {
        binary: patch.lines().any(|line| line.starts_with("Binary files ")),
        patch: if truncated { String::new() } else { patch },
        truncated,
    })
}

#[tauri::command(async)]
pub fn git_pull_patch(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    range: PullRange,
    rel: String,
    expanded: Option<bool>,
) -> AppResult<GitDiffFull> {
    let root = state.authorize(&root)?;
    crate::state::resolve_in_root(&root, &rel)?;
    pull_patch(&root.to_string_lossy(), &range, &rel, &super::git::diff_preview_limits(&app, expanded.unwrap_or(false)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::git_test_repo::TestRepo;

    fn preview() -> &'static PreviewValues {
        &super::super::git::preview_defaults().defaults
    }

    #[test]
    fn staged_input_excludes_later_worktree_edits_and_detects_restage() {
        let repo = TestRepo::new();
        repo.write("a.txt", "base\n");
        repo.commit("feat: start");
        repo.write("a.txt", "staged only\n");
        repo.git(&["add", "a.txt"]);
        repo.write("a.txt", "local only\n");
        repo.write("untouched.txt", "untracked\n");
        let draft = staged_context(repo.path(), preview(), true).unwrap();
        assert!(draft.patch.contains("+staged only"));
        assert!(!draft.patch.contains("local only"));
        assert!(!draft.patch.contains("untracked"));
        assert_eq!(draft.subjects, vec!["feat: start"]);
        let review = staged_context(repo.path(), preview(), false).unwrap();
        assert_eq!(review.fingerprint, draft.fingerprint);
        assert!(review.subjects.is_empty());
        repo.git(&["add", "a.txt"]);
        let new = staged_context(repo.path(), preview(), false).unwrap();
        assert_ne!(new.fingerprint, draft.fingerprint);
        assert_eq!(repo.git(&["show", ":a.txt"]), "local only\n");
    }

    #[test]
    fn initial_commit_and_preview_limits_work_without_head() {
        let repo = TestRepo::new();
        let empty = staged_context(repo.path(), preview(), false).err().unwrap();
        assert_eq!(empty.code, "git.nothingStaged");
        repo.write("first.txt", "first version\n");
        repo.git(&["add", "first.txt"]);
        let draft = staged_context(repo.path(), preview(), true).unwrap();
        assert!(draft.patch.contains("+first version"));
        assert!(draft.subjects.is_empty());
        let small = PreviewValues { bytes: 20, lines: 2 };
        let limited = staged_context(repo.path(), &small, true).unwrap();
        assert!(limited.truncated && limited.patch.is_empty());
        assert_eq!(limited.fingerprint, draft.fingerprint);
        repo.write("first.txt", "changed beyond the preview\n");
        repo.git(&["add", "first.txt"]);
        let changed = staged_context(repo.path(), &small, false).unwrap();
        assert_ne!(limited.fingerprint, changed.fingerprint);
    }

    #[test]
    fn staged_input_respects_the_open_workspace() {
        let repo = TestRepo::new();
        std::fs::create_dir(repo.root.join("nested")).unwrap();
        repo.write("nested/own.txt", "inside\n");
        repo.write("outside.txt", "other workspace\n");
        repo.git(&["add", "-A"]);
        let root = repo.root.join("nested");
        let snapshot = staged_context(root.to_str().unwrap(), preview(), false).unwrap();
        assert!(snapshot.patch.contains("own.txt"));
        assert!(!snapshot.patch.contains("other workspace"));
    }

    #[test]
    fn rebase_summary_excludes_replayed_commits_and_pins_file_previews() {
        let repo = TestRepo::new();
        repo.write("a.txt", "before\n");
        repo.commit("base");
        repo.git(&["checkout", "-qb", "incoming"]);
        repo.write("a.txt", "upstream\n");
        repo.write("package.json", "{}\n");
        let upstream = repo.commit("fix: update dependencies");
        repo.git(&["checkout", "-q", "main"]);
        repo.write("mine.txt", "local\n");
        let before = repo.commit("local work");
        let outcome = pull(repo.path(), "main", "HEAD", Some("refs/heads/incoming"), || {
            Ok(repo.git(&["rebase", "incoming"]))
        }).unwrap();
        let range = outcome.range.unwrap();
        assert_eq!(range.before, before);
        assert_eq!(range.upstream, upstream);
        assert_ne!(range.after, upstream);
        repo.write("a.txt", "unrelated\n");
        repo.commit("later");
        let summary = pull_summary(repo.path(), range, preview()).unwrap();
        assert_eq!(summary.commit_count, 1);
        assert_eq!(summary.commits[0].subject, "fix: update dependencies");
        assert_eq!(summary.file_count, 2);
        assert_eq!(summary.files, vec!["a.txt", "package.json"]);
        let diff = pull_patch(repo.path(), &summary.range, "a.txt", preview()).unwrap();
        assert!(diff.patch.contains("+upstream"));
        assert!(!diff.patch.contains("unrelated"));
        let tiny = PreviewValues { bytes: 10, lines: 2 };
        let clipped = pull_summary(repo.path(), summary.range.clone(), &tiny).unwrap();
        assert_eq!(clipped.file_count, 2);
        assert_eq!(clipped.files, vec!["a.txt"]);
        let mut invalid = summary.range;
        invalid.before = "--help".into();
        assert_eq!(pull_summary(repo.path(), invalid, preview()).err().unwrap().code, "git.invalidSha");
    }

    #[test]
    fn unchanged_and_failed_integrations_do_not_produce_summaries() {
        let repo = TestRepo::new();
        repo.write("a.txt", "one");
        repo.commit("baseline");
        let no_op = pull(repo.path(), "main", "HEAD", None, || Ok(String::new())).unwrap();
        assert!(no_op.range.is_none());
        let error = pull(repo.path(), "main", "HEAD", None, || Err(AppError::c("git.pullDirty")));
        assert_eq!(error.err().unwrap().code, "git.pullDirty");
    }
}
