//! Compare a recorded task with disk. The history is a path filter, never write authority.
use super::*;
use crate::commands::{agent, git_graph};
use std::collections::HashSet;

const MAX_TASK_ROWS: usize = 3000;
// Most consecutive snapshots match. Bound Git invocations even for a long, fragmented history.
const MAX_GAPS: usize = 24;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordedTurn {
    snapshot: TurnSnapshot,
    head: Option<String>,
    #[serde(default)]
    head_changed: bool,
    files: Vec<TurnRevertTarget>,
    #[serde(default)]
    truncated: bool,
    #[serde(default)]
    stale: bool,
}

#[derive(Deserialize)]
pub struct TaskRange {
    checkpoint: Option<TurnBaseline>,
    turns: Vec<RecordedTurn>,
    #[serde(default)]
    incomplete: bool,
}

#[derive(Serialize)]
pub struct TaskReview {
    changes: TurnChanges,
    mixed: Vec<String>,
    drifted: Vec<String>,
    blocked: Vec<String>,
    incomplete: bool,
}

fn unsafe_task() -> AppError {
    AppError::c("git.taskUnsafe")
}

fn checkpoint(root: &Path) -> AppResult<TurnBaseline> {
    let point = turn_snapshot(root).ok_or_else(|| AppError::c("git.taskSnapshot"))?;
    if point.snapshot.index.is_none() {
        return Err(AppError::c("git.taskSnapshot"));
    }
    Ok(point)
}

#[tauri::command(async)]
pub fn git_task_checkpoint(
    state: State<'_, AppState>, window: tauri::Window, root: String,
) -> AppResult<TurnBaseline> {
    let root = state.authorize_window(window.label(), &root)?;
    let _guard = agent::exclusive_worktree(&root).ok_or_else(|| AppError::c("git.taskBusy"))?;
    checkpoint(&root)
}

// Validate all intermediate trees in one subprocess. A missing object is a history gap even
// when the missing ID matches the next turn's start. Only full hexadecimal IDs reach Git.
fn trees_available(cwd: &str, ids: &HashSet<&str>) -> AppResult<bool> {
    if ids.iter().any(|id| !matches!(id.len(), 40 | 64) || !id.bytes().all(|b| b.is_ascii_hexdigit())) {
        return Ok(false);
    }
    let mut input = String::new();
    for id in ids {
        input.push_str(id);
        input.push('\n');
    }
    let args = git_graph::strings(&["cat-file", "--batch-check=%(objecttype)"]);
    let bytes = git_graph::run_command(
        git_cmd(cwd).args(&args), cwd, &args, ids.len() * 80, None, Some(input.as_bytes()),
    )?;
    Ok(bytes.len() == ids.len() * 5 && bytes.chunks_exact(5).all(|row| row == b"tree\n"))
}

fn different_paths(
    cwd: &str, from: &str, to: &str, scope: &HashSet<String>, out: &mut HashSet<String>,
) -> AppResult<()> {
    if from == to {
        return Ok(());
    }
    let args = git_graph::strings(&[
        "diff", "--relative", "--name-only", "--no-renames", "--no-ext-diff",
        "--no-textconv", "-z", from, to, "--", ".",
    ]);
    let raw = git_graph::bounded(cwd, &args, preview_defaults().expanded.bytes, None)?;
    for path in raw.split(|&b| b == 0).filter(|path| !path.is_empty()) {
        if let Ok(path) = std::str::from_utf8(path) {
            if scope.contains(path) { out.insert(path.to_owned()); }
        }
    }
    Ok(())
}

// A user edit to an intermediate spelling belongs to its entire rename chain.
fn follow_renames(paths: &mut HashSet<String>, turns: &[RecordedTurn]) {
    if paths.is_empty() { return; }
    let mut edges = std::collections::HashMap::<&str, Vec<&str>>::new();
    for file in turns.iter().flat_map(|turn| &turn.files) {
        if let Some(old) = &file.old_path {
            edges.entry(old).or_default().push(&file.path);
            edges.entry(&file.path).or_default().push(old);
        }
    }
    let mut queue: Vec<_> = edges.keys().copied().filter(|name| paths.contains(*name)).collect();
    while let Some(path) = queue.pop() {
        for &neighbor in &edges[path] {
            if paths.insert(neighbor.to_owned()) { queue.push(neighbor); }
        }
    }
}

fn review(root: &Path, range: &TaskRange) -> AppResult<TaskReview> {
    let cwd = root.to_string_lossy();
    if range.turns.len() > MAX_TASK_ROWS || range.turns.iter().map(|turn| turn.files.len()).sum::<usize>() > MAX_TASK_ROWS {
        return Err(AppError::c("git.outputLimit"));
    }
    let start = range.checkpoint.clone().or_else(|| range.turns.first().map(|t| TurnBaseline {
        snapshot: t.snapshot.clone(), head: t.head.clone(),
    })).ok_or_else(unsafe_task)?;
    turn_tree(&cwd, Some(&start.snapshot.worktree))?;
    let disk = turn_snapshot(root).ok_or_else(|| AppError::c("git.taskSnapshot"))?;
    let mut incomplete = range.incomplete || disk.snapshot.index.is_none();
    let mut committed = disk.head != start.head;
    let mut allowed = HashSet::new();
    let mut trees = HashSet::new();
    let mut gaps = HashSet::new();
    let mut previous = (Some(start.snapshot.worktree.as_str()), start.snapshot.index.as_deref());
    for turn in &range.turns {
        incomplete |= turn.stale || turn.truncated || turn.files.len() > MAX_TURN_FILES;
        committed |= turn.head_changed || turn.head != start.head;
        for file in &turn.files {
            for path in file.old_path.iter().chain(std::iter::once(&file.path)) {
                if invalid_turn_path(path) || path.contains('\u{fffd}') || (cfg!(windows) && path.contains('\\')) {
                    return Err(unsafe_task());
                }
                allowed.insert(path.clone());
            }
        }
        let snap = &turn.snapshot;
        let before = (Some(snap.worktree.as_str()), snap.index.as_deref());
        let after = (snap.after_worktree.as_deref(), snap.after_index.as_deref());
        for (a, b) in [(previous.0, before.0), (previous.1, before.1), (before.1, after.1)] {
            if let (Some(a), Some(b)) = (a, b) {
                if a != b { gaps.insert((a, b)); }
            } else {
                incomplete = true;
            }
        }
        for id in [before.0, before.1, after.0, after.1] {
            if let Some(id) = id { trees.insert(id); } else { incomplete = true; }
        }
        previous = after;
    }
    if let Some(id) = start.snapshot.index.as_deref() {
        trees.insert(id);
    } else {
        incomplete = true;
    }
    let mut changes = turn_changes(root, &start, &disk, Some(&allowed))
        .ok_or_else(|| AppError::c("git.turnSnapshotMissing"))?;
    changes.head_changed = committed;
    let mut preexisting = HashSet::new();
    let mut intervening = HashSet::new();
    let mut drifted = HashSet::new();
    let available = trees_available(&cwd, &trees)?;
    incomplete |= changes.truncated || !available || gaps.len() > MAX_GAPS;
    if available {
        if let Some(index) = &start.snapshot.index {
            different_paths(&cwd, &start.snapshot.worktree, index, &allowed, &mut preexisting)?;
        }
        if let Some(head) = start.head.as_ref().filter(|_| !committed) {
            // A matching live HEAD validates the transcript field before its use as a revision.
            different_paths(&cwd, &start.snapshot.worktree, head, &allowed, &mut preexisting)?;
        }
        if gaps.len() <= MAX_GAPS {
            for (a, b) in gaps {
                different_paths(&cwd, a, b, &allowed, &mut intervening)?;
            }
        }
        if let Some(end) = previous.0 {
            different_paths(&cwd, end, &disk.snapshot.worktree, &allowed, &mut drifted)?;
        }
        if let (Some(end), Some(now)) = (previous.1, disk.snapshot.index.as_deref()) {
            different_paths(&cwd, end, now, &allowed, &mut drifted)?;
        }
    }
    follow_renames(&mut preexisting, &range.turns);
    follow_renames(&mut intervening, &range.turns);
    follow_renames(&mut drifted, &range.turns);
    let operation = repo_paths(&cwd)?.is_none_or(|paths| detect_operation(&paths.gitdir).is_some());
    let mut result = TaskReview {
        changes, mixed: Vec::new(), drifted: Vec::new(), blocked: Vec::new(), incomplete,
    };
    for file in &result.changes.files {
        let contains = |set: &HashSet<String>| set.contains(&file.path)
            || file.old_path.as_ref().is_some_and(|old| set.contains(old));
        let overlap = contains(&intervening);
        let drifted = contains(&drifted);
        if overlap || contains(&preexisting) { result.mixed.push(file.path.clone()); }
        if drifted { result.drifted.push(file.path.clone()); }
        if incomplete || committed || overlap || drifted || operation || start.head.is_none()
            || file.binary || file.status == "T"
        {
            result.blocked.push(file.path.clone());
        }
    }
    Ok(result)
}

#[tauri::command(async)]
pub fn git_task_review(
    state: State<'_, AppState>, window: tauri::Window, root: String, range: TaskRange,
) -> AppResult<TaskReview> {
    review(&state.authorize_window(window.label(), &root)?, &range)
}

fn unsupported() -> AppError {
    AppError::c("git.linesUnsupported")
}

// Consume lines in order so even a large file with a small patch needs no line-offset table.
fn take_lines<'a>(source: &mut &'a [u8], count: u32) -> AppResult<&'a [u8]> {
    let start = *source;
    for _ in 0..count {
        if source.is_empty() {
            return Err(unsupported());
        }
        let len = source.iter().position(|&b| b == b'\n').map_or(source.len(), |n| n + 1);
        *source = &(*source)[len..];
    }
    Ok(&start[..start.len() - source.len()])
}

fn restore_hunks(mut before: &[u8], mut after: &[u8], patch: &str, selection: &[usize]) -> AppResult<Vec<u8>> {
    let mut selected: HashSet<_> = selection.iter().copied().collect();
    if selected.is_empty() || selected.len() != selection.len() || before.contains(&0) || after.contains(&0)
        || std::str::from_utf8(before).is_err() || std::str::from_utf8(after).is_err()
        || patch.lines().any(|line| line.starts_with("old mode "))
    {
        return Err(unsupported());
    }
    let mut output = Vec::with_capacity(after.len());
    let mut old_line = 0;
    let mut new_line = 0;
    for (index, header) in patch.lines().filter(|line| line.starts_with("@@ ")).enumerate() {
        let (a, ac, b, bc) = parse_hunk_header(header).ok_or_else(unsupported)?;
        let offset = |line: u32, count: u32| line.checked_sub(u32::from(count != 0)).ok_or_else(unsupported);
        let old = offset(a, ac)?;
        let new = offset(b, bc)?;
        let left = take_lines(&mut before, old.checked_sub(old_line).ok_or_else(unsupported)?)?;
        let right = take_lines(&mut after, new.checked_sub(new_line).ok_or_else(unsupported)?)?;
        if left != right {
            return Err(unsupported());
        }
        output.extend_from_slice(right);
        let original = take_lines(&mut before, ac)?;
        let changed = take_lines(&mut after, bc)?;
        output.extend_from_slice(if selected.remove(&index) { original } else { changed });
        old_line = old.checked_add(ac).ok_or_else(unsupported)?;
        new_line = new.checked_add(bc).ok_or_else(unsupported)?;
    }
    if !selected.is_empty() || before != after {
        return Err(unsupported());
    }
    output.extend_from_slice(after);
    Ok(output)
}

fn restore(
    root: &Path, range: &TaskRange, file: &TurnRevertTarget, hunks: Option<&[usize]>,
    patch: &str, limits: &PreviewValues,
) -> AppResult<GitTurnRevertResult> {
    let result = review(root, range)?;
    if result.incomplete || result.blocked.contains(&file.path)
        || !result.changes.files.iter().any(|row| {
            row.path == file.path && row.old_path == file.old_path && row.status == file.status
        })
    {
        return Err(unsafe_task());
    }
    let snapshot = &result.changes.snapshot;
    let files = std::slice::from_ref(file);
    let paths = turn_paths(root, files)?;
    let cwd = root.to_string_lossy();
    let entries = turn_entries(&cwd, &snapshot.worktree, snapshot.after_worktree.as_deref().ok_or_else(unsafe_task)?, &paths)?;
    let max_blob = limits.bytes.saturating_mul(preview_defaults().expanded_blob_multiplier);
    for entry in entries.values() {
        for oid in entry.before.iter().chain(entry.after.iter()) {
            let (ok, size) = run_text_with_timeout(&cwd, &["cat-file", "-s", oid])?;
            if !ok || size.trim().parse::<usize>().map_or(true, |size| size > max_blob) {
                return Err(AppError::c("git.outputLimit"));
            }
        }
    }
    let actual = turn_diff(root, snapshot, files, limits)?;
    if actual.binary || actual.truncated || actual.patch.is_empty() || patch != actual.patch.as_str() {
        return Err(AppError::c("git.linesChanged"));
    }
    if let Some(hunks) = hunks {
        if file.status != "M" || hunks.is_empty() || hunks.len() > limits.lines {
            return Err(unsupported());
        }
    }
    revert_turn_with(root, snapshot, files, |blobs, index_paths| {
        // Task recovery is worktree-only. Never reverse a staged change, even one made during the task.
        if !index_paths.is_empty() {
            return Err(unsafe_task());
        }
        if let Some(selection) = hunks {
            let after = entries[&file.path].after.as_deref().ok_or_else(unsupported)?;
            let contents = read_blobs(&cwd, &[after])?;
            let [original] = blobs else { return Err(unsupported()); };
            *original = restore_hunks(original, contents.first().ok_or_else(unsupported)?, &actual.patch, selection)?;
        }
        let (ok, head) = run_text_with_timeout(&cwd, &["rev-parse", "--verify", "HEAD"])?;
        if !ok || Some(head.trim()) != result.changes.head.as_deref()
            || repo_paths(&cwd)?.is_none_or(|paths| detect_operation(&paths.gitdir).is_some())
        {
            return Err(unsafe_task());
        }
        Ok(())
    })
}

#[tauri::command(async)]
pub fn git_task_revert(
    app: AppHandle, state: State<'_, AppState>, window: tauri::Window, root: String,
    range: TaskRange, file: TurnRevertTarget, hunks: Option<Vec<usize>>, patch: String,
) -> AppResult<GitTurnRevertResult> {
    let root = state.authorize_window(window.label(), &root)?;
    let _guard = agent::exclusive_worktree(&root).ok_or_else(|| AppError::c("git.taskBusy"))?;
    restore(&root, &range, &file, hunks.as_deref(), &patch, &diff_preview_limits(&app, true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_repo::TestRepo;

    fn recorded(root: &Path, start: &TurnBaseline, end: &TurnBaseline) -> RecordedTurn {
        let changes = turn_changes(root, start, end, None).unwrap();
        RecordedTurn {
            snapshot: changes.snapshot, head: changes.head, head_changed: changes.head_changed,
            truncated: changes.truncated, stale: false,
            files: changes.files.into_iter().map(|f| TurnRevertTarget {
                path: f.path, old_path: f.old_path, status: f.status,
            }).collect(),
        }
    }

    fn modified(path: &str) -> TurnRevertTarget {
        TurnRevertTarget { path: path.to_owned(), status: "M".into(), old_path: None }
    }

    #[test]
    fn task_net_preserves_checkpoint_edits_and_the_index_and_omits_canceled_changes() {
        let repo = TestRepo::new();
        repo.write("a", "committed\n");
        repo.write("b", "unchanged\n");
        repo.commit("base");
        repo.write("a", "staged\n");
        repo.git(&["add", "a"]);
        repo.write("a", "my draft\n");
        let point = checkpoint(&repo.root).unwrap();
        repo.write("a", "attempt\n");
        repo.write("b", "attempt\n");
        let middle = checkpoint(&repo.root).unwrap();
        repo.write("a", "final\n");
        repo.write("b", "unchanged\n");
        let end = checkpoint(&repo.root).unwrap();
        let range = TaskRange {
            checkpoint: Some(point.clone()), incomplete: false,
            turns: vec![recorded(&repo.root, &point, &middle), recorded(&repo.root, &middle, &end)],
        };
        repo.write("unrelated", "mine\n");
        repo.git(&["add", "unrelated"]);
        let review_before = review(&repo.root, &range).unwrap();
        assert_eq!(review_before.changes.files.len(), 1);
        assert_eq!(review_before.mixed, ["a"]);
        assert!(review_before.blocked.is_empty());
        let index = repo.git(&["write-tree"]);
        let limits = &preview_defaults().expanded;
        let file = modified("a");
        let diff = turn_diff(&repo.root, &review_before.changes.snapshot, std::slice::from_ref(&file), limits).unwrap();
        assert!(restore(&repo.root, &range, &file, None, "earlier preview", limits).is_err());
        let result = restore(&repo.root, &range, &file, None, &diff.patch, limits).unwrap();
        assert!(result.error.is_none());
        assert_eq!(std::fs::read_to_string(repo.root.join("a")).unwrap(), "my draft\n");
        assert_eq!(repo.git(&["write-tree"]), index);
        assert!(review(&repo.root, &range).unwrap().changes.files.is_empty());
    }

    #[test]
    fn gap_in_a_rename_chain_and_later_staging_or_disk_writes_block_only_affected_files() {
        let repo = TestRepo::new();
        for path in ["a", "staged", "later", "safe"] { repo.write(path, path); }
        repo.commit("base");
        let start = checkpoint(&repo.root).unwrap();
        std::fs::rename(repo.root.join("a"), repo.root.join("middle")).unwrap();
        let first = checkpoint(&repo.root).unwrap();
        repo.write("middle", "edit outside the task\n");
        let second = checkpoint(&repo.root).unwrap();
        std::fs::rename(repo.root.join("middle"), repo.root.join("z")).unwrap();
        for path in ["staged", "later", "safe"] { repo.write(path, "task\n"); }
        let end = checkpoint(&repo.root).unwrap();
        let mut range = TaskRange {
            checkpoint: None, incomplete: false,
            turns: vec![recorded(&repo.root, &start, &first), recorded(&repo.root, &second, &end)],
        };
        repo.write("later", "local\n");
        repo.git(&["add", "staged"]);
        let result = review(&repo.root, &range).unwrap();
        for path in ["a", "z", "later", "staged"] {
            assert!(result.blocked.iter().any(|p| p == path), "{path}");
        }
        assert!(!result.blocked.iter().any(|p| p == "safe"));
        let limits = &preview_defaults().expanded;
        assert!(restore(&repo.root, &range, &modified("later"), None, "stale", limits).is_err());
        assert_eq!(std::fs::read_to_string(repo.root.join("later")).unwrap(), "local\n");
        range.incomplete = true;
        assert!(restore(&repo.root, &range, &modified("safe"), None, "stale", limits).is_err());
        range.incomplete = false;
        repo.commit("checkpoint moved");
        assert!(review(&repo.root, &range).unwrap().changes.head_changed);
        assert!(restore(&repo.root, &range, &modified("safe"), None, "stale", limits).is_err());
    }

    #[test]
    fn task_hunks_match_the_displayed_patch_and_keep_unselected_content() {
        let repo = TestRepo::new();
        let base = "first\n1\n2\n3\n4\n5\n6\n7\n8\nlast";
        repo.write("a", base);
        repo.commit("base");
        let start = checkpoint(&repo.root).unwrap();
        repo.write("a", &base.replace("first", "new\nfirst").replace("last", "changed"));
        let end = checkpoint(&repo.root).unwrap();
        let range = TaskRange {
            checkpoint: None, incomplete: false, turns: vec![recorded(&repo.root, &start, &end)],
        };
        let file = modified("a");
        let limits = &preview_defaults().expanded;
        let diff = turn_diff(&repo.root, &range.turns[0].snapshot, std::slice::from_ref(&file), limits).unwrap();
        assert!(restore(&repo.root, &range, &file, Some(&[0]), "older patch", limits).is_err());
        let result = restore(&repo.root, &range, &file, Some(&[0]), &diff.patch, limits).unwrap();
        assert!(result.error.is_none());
        assert_eq!(std::fs::read_to_string(repo.root.join("a")).unwrap(), base.replace("last", "changed"));
        assert_eq!(review(&repo.root, &range).unwrap().drifted, ["a"]);
    }

    #[test]
    fn partial_restore_accepts_only_complete_unique_hunks_and_matching_context() {
        let patch = "@@ -0,0 +1 @@\n+extra\n@@ -2 +2,0 @@\n-old\n";
        let (old, new) = (b"same\nold\n", b"extra\nsame\n");
        assert_eq!(restore_hunks(old, new, patch, &[1, 0]).unwrap().as_slice(), old);
        assert!(restore_hunks(old, new, patch, &[1, 1]).is_err());
        assert!(restore_hunks(old, new, patch, &[2]).is_err());
        assert!(restore_hunks(old, b"extra\nother\n", patch, &[0]).is_err());
    }

    #[test]
    fn a_missing_or_discontinuous_checkpoint_never_falls_back_to_the_first_turn() {
        let repo = TestRepo::new();
        repo.write("a", "start\n");
        repo.commit("base");
        let point = checkpoint(&repo.root).unwrap();
        repo.write("a", "user\n");
        let start = checkpoint(&repo.root).unwrap();
        repo.write("a", "agent\n");
        let end = checkpoint(&repo.root).unwrap();
        let mut range = TaskRange {
            checkpoint: Some(point), incomplete: false, turns: vec![recorded(&repo.root, &start, &end)],
        };
        let file = modified("a");
        let limits = &preview_defaults().expanded;
        let original = review(&repo.root, &range).unwrap();
        let patch = turn_diff(&repo.root, &original.changes.snapshot, &[modified("a")], limits).unwrap().patch;
        assert_eq!(original.blocked, ["a"]);
        assert!(restore(&repo.root, &range, &file, None, &patch, limits).is_err());
        range.checkpoint.as_mut().unwrap().snapshot.worktree = "0".repeat(40);
        assert_eq!(restore(&repo.root, &range, &file, None, &patch, limits).unwrap_err().code, "git.turnSnapshotMissing");
        range.checkpoint = Some(start);
        range.turns[0].snapshot.after_index = Some("0".repeat(40));
        assert!(review(&repo.root, &range).unwrap().incomplete);
        assert_eq!(std::fs::read_to_string(repo.root.join("a")).unwrap(), "agent\n");
    }

    #[test]
    fn restore_rechecks_the_file_and_index_even_with_the_exact_confirmed_patch() {
        let repo = TestRepo::new();
        repo.write("a", "base\n");
        repo.commit("base");
        let start = checkpoint(&repo.root).unwrap();
        repo.write("a", "agent\n");
        let end = checkpoint(&repo.root).unwrap();
        let range = TaskRange {
            checkpoint: None, incomplete: false, turns: vec![recorded(&repo.root, &start, &end)],
        };
        let limits = &preview_defaults().expanded;
        let file = modified("a");
        let snapshot = &review(&repo.root, &range).unwrap().changes.snapshot;
        let patch = turn_diff(&repo.root, snapshot, &[modified("a")], limits).unwrap().patch;
        repo.write("a", "local\n");
        assert!(restore(&repo.root, &range, &file, None, &patch, limits).is_err());
        assert_eq!(std::fs::read_to_string(repo.root.join("a")).unwrap(), "local\n");
        repo.git(&["add", "a"]);
        repo.write("a", "agent\n");
        assert!(restore(&repo.root, &range, &file, None, &patch, limits).is_err());
        assert_eq!(repo.git(&["show", ":a"]).trim(), "local");
    }

    #[cfg(unix)]
    #[test]
    fn mode_and_content_changes_require_whole_file_restore_and_preserve_private_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let repo = TestRepo::new();
        repo.git(&["config", "core.filemode", "true"]);
        let path = repo.root.join("a");
        repo.write("a", "before\n");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        repo.commit("base");
        let start = checkpoint(&repo.root).unwrap();
        repo.write("a", "after\n");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        let end = checkpoint(&repo.root).unwrap();
        let range = TaskRange {
            checkpoint: None, incomplete: false, turns: vec![recorded(&repo.root, &start, &end)],
        };
        let limits = &preview_defaults().expanded;
        let file = modified("a");
        let patch = turn_diff(&repo.root, &range.turns[0].snapshot, &[modified("a")], limits).unwrap().patch;
        assert_eq!(restore(&repo.root, &range, &file, Some(&[0]), &patch, limits).unwrap_err().code, "git.linesUnsupported");
        let result = restore(&repo.root, &range, &file, None, &patch, limits).unwrap();
        assert!(result.error.is_none());
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before\n");
    }
}
