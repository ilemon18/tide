//! Line operations reconstruct a patch from current Git output; client patches are version guards only.
use super::{
    git,
    git_graph::{run_command, strings},
};
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use serde::Deserialize;
use std::collections::HashSet;
use tauri::State;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedLine {
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
}
#[derive(Clone)]
struct Line {
    kind: char,
    text: String,
    old: Option<u32>,
    new: Option<u32>,
    no_newline: bool,
}
struct Hunk {
    old: u32,
    new: u32,
    lines: Vec<Line>,
}
fn start(value: &str) -> AppResult<u32> {
    value
        .get(1..)
        .and_then(|value| value.split(',').next())
        .and_then(|value| value.parse().ok())
        .ok_or_else(|| AppError::c("git.linesUnsupported"))
}
fn parse(patch: &str) -> AppResult<Vec<Hunk>> {
    let mut hunks: Vec<Hunk> = Vec::new();
    let mut old = 0;
    let mut new = 0;
    for raw in patch.split('\n') {
        if raw.starts_with("@@ ") {
            let fields: Vec<_> = raw.split_whitespace().collect();
            if fields.len() < 4 {
                return Err(AppError::c("git.linesUnsupported"));
            }
            old = start(fields[1])?;
            new = start(fields[2])?;
            hunks.push(Hunk {
                old: old.max(1),
                new: new.max(1),
                lines: Vec::new(),
            });
            continue;
        }
        let Some(hunk) = hunks.last_mut() else {
            continue;
        };
        if raw.starts_with("\\ No newline") {
            if let Some(line) = hunk.lines.last_mut() {
                line.no_newline = true;
            }
            continue;
        }
        let Some(kind) = raw
            .chars()
            .next()
            .filter(|kind| [' ', '+', '-'].contains(kind))
        else {
            continue;
        };
        let line = Line {
            kind,
            text: raw[1..].into(),
            old: if kind == '+' { None } else { Some(old) },
            new: if kind == '-' { None } else { Some(new) },
            no_newline: false,
        };
        if kind != '+' {
            old += 1;
        }
        if kind != '-' {
            new += 1;
        }
        hunk.lines.push(line);
    }
    Ok(hunks)
}
fn selected_patch(
    rel: &str,
    patch: &str,
    selected: &[SelectedLine],
    reverse: bool,
) -> AppResult<String> {
    if selected.is_empty()
        || selected.len() > 3000
        || rel.chars().any(char::is_control)
        || patch.lines().any(|line| {
            line.starts_with("rename from ")
                || line.starts_with("copy from ")
                || line.starts_with("old mode ")
        })
    {
        return Err(AppError::c("git.linesUnsupported"));
    }
    let old: HashSet<_> = selected
        .iter()
        .filter_map(|line| {
            if reverse {
                line.new_line
            } else {
                line.old_line
            }
        })
        .collect();
    let new: HashSet<_> = selected
        .iter()
        .filter_map(|line| {
            if reverse {
                line.old_line
            } else {
                line.new_line
            }
        })
        .collect();
    let mut hunks = parse(patch)?;
    if reverse {
        for hunk in &mut hunks {
            std::mem::swap(&mut hunk.old, &mut hunk.new);
            for line in &mut hunk.lines {
                std::mem::swap(&mut line.old, &mut line.new);
                line.kind = match line.kind {
                    '+' => '-',
                    '-' => '+',
                    other => other,
                };
            }
        }
    }
    let mut body = String::new();
    let mut delta = 0i64;
    let mut changed = 0;
    let mut before_total = 0;
    let mut after_total = 0;
    for hunk in hunks {
        let mut lines = Vec::new();
        for mut line in hunk.lines {
            if line.kind == '-' && !line.old.is_some_and(|line| old.contains(&line)) {
                line.kind = ' ';
            }
            if line.kind == '+' && !line.new.is_some_and(|line| new.contains(&line)) {
                continue;
            }
            lines.push(line);
        }
        let old_count = lines.iter().filter(|line| line.kind != '+').count();
        let new_count = lines.iter().filter(|line| line.kind != '-').count();
        before_total += old_count;
        after_total += new_count;
        let mut positions = Vec::new();
        let mut old_at = hunk.old as i64;
        let mut new_at = hunk.old as i64 + delta;
        for line in &lines {
            positions.push((old_at, new_at));
            if line.kind != '+' {
                old_at += 1;
            }
            if line.kind != '-' {
                new_at += 1;
            }
        }
        let changes: Vec<_> = lines
            .iter()
            .enumerate()
            .filter(|(_, line)| line.kind != ' ')
            .map(|(index, _)| index)
            .collect();
        let mut index = 0;
        while index < changes.len() {
            let from = changes[index].saturating_sub(3);
            let mut last = changes[index];
            index += 1;
            while index < changes.len() && changes[index] <= last + 7 {
                last = changes[index];
                index += 1;
            }
            let to = (last + 4).min(lines.len());
            let slice = &lines[from..to];
            let a = slice.iter().filter(|line| line.kind != '+').count();
            let b = slice.iter().filter(|line| line.kind != '-').count();
            let (old_at, new_at) = positions[from];
            body.push_str(&format!(
                "@@ -{},{} +{},{} @@\n",
                if a == 0 { old_at - 1 } else { old_at },
                a,
                if b == 0 { new_at - 1 } else { new_at },
                b
            ));
            for line in slice {
                body.push(line.kind);
                body.push_str(&line.text);
                body.push('\n');
                if line.no_newline {
                    body.push_str("\\ No newline at end of file\n");
                }
                if line.kind != ' ' {
                    changed += 1;
                }
            }
        }
        delta += new_count as i64 - old_count as i64;
    }
    if changed == 0 {
        return Err(AppError::c("git.linesUnsupported"));
    }
    let old_path = serde_json::to_string(&format!("a/{rel}"))
        .map_err(|_| AppError::c("git.linesUnsupported"))?;
    let new_path = serde_json::to_string(&format!("b/{rel}"))
        .map_err(|_| AppError::c("git.linesUnsupported"))?;
    let mode = patch
        .lines()
        .find_map(|line| {
            line.strip_prefix("new file mode ")
                .or_else(|| line.strip_prefix("deleted file mode "))
        })
        .unwrap_or("100644");
    let mut header = format!("diff --git {old_path} {new_path}\n");
    let created = patch.lines().any(|line| line.starts_with("new file mode "));
    let deleted = patch
        .lines()
        .any(|line| line.starts_with("deleted file mode "));
    if before_total == 0 && if reverse { deleted } else { created } {
        header.push_str(&format!(
            "new file mode {mode}\n--- /dev/null\n+++ {new_path}\n"
        ));
    } else if after_total == 0 && if reverse { created } else { deleted } {
        header.push_str(&format!(
            "deleted file mode {mode}\n--- {old_path}\n+++ /dev/null\n"
        ));
    } else {
        header.push_str(&format!("--- {old_path}\n+++ {new_path}\n"));
    }
    Ok(header + &body)
}
fn apply(root: &str, patch: &str, target: &str, check: bool) -> AppResult<()> {
    let mut args = strings(&["apply", "--whitespace=nowarn"]);
    if target == "index" {
        args.push("--cached".into());
    } else if target == "both" {
        args.push("--index".into());
    }
    if check {
        args.push("--check".into());
    }
    let mut command = git::git_cmd(root);
    command.args(&args);
    run_command(
        &mut command,
        root,
        &args,
        64 * 1024,
        None,
        Some(patch.as_bytes()),
    )?;
    Ok(())
}
#[tauri::command(async)]
pub fn git_apply_lines(
    state: State<'_, AppState>,
    root: String,
    rel: String,
    staged: bool,
    action: String,
    expected_patch: String,
    selected: Vec<SelectedLine>,
) -> AppResult<()> {
    let path = state.authorize(&root)?;
    let abs = crate::state::resolve_in_root(&path, &rel)?;
    crate::state::assert_inside(&path, &abs)?;
    if std::fs::symlink_metadata(&abs).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(AppError::c("fs.symlinkUnsupported"));
    }
    if expected_patch.len() > 512 * 1024
        || !["stage", "unstage", "discard"].contains(&action.as_str())
        || (staged && action == "stage")
        || (!staged && action == "unstage")
    {
        return Err(AppError::c("git.linesUnsupported"));
    }
    if git::read_status(&path)?
        .conflicts
        .iter()
        .any(|file| file.path == rel)
    {
        return Err(AppError::c("git.linesUnsupported"));
    }
    let current = git::read_diff_full(&path, &rel, staged)?;
    if current.binary || current.truncated {
        return Err(AppError::c("git.linesUnsupported"));
    }
    if current.patch != expected_patch {
        return Err(AppError::c("git.linesChanged"));
    }
    let patch = selected_patch(&rel, &current.patch, &selected, action != "stage")?;
    let root = path.to_string_lossy();
    if action == "discard" && staged {
        // Independent preflights preserve unrelated unstaged edits; overlapping changes refuse safely.
        apply(&root, &patch, "worktree", true)?;
        apply(&root, &patch, "index", true)?;
        apply(&root, &patch, "index", false)?;
        if let Err(error) = apply(&root, &patch, "worktree", false) {
            let args = strings(&["apply", "--cached", "--reverse", "--whitespace=nowarn"]);
            let mut command = git::git_cmd(&root);
            command.args(&args);
            run_command(
                &mut command,
                &root,
                &args,
                64 * 1024,
                None,
                Some(patch.as_bytes()),
            )?;
            return Err(error);
        }
        return Ok(());
    }
    let target = if action == "discard" {
        "worktree"
    } else {
        "index"
    };
    apply(&root, &patch, target, true)?;
    // Git revalidates the same patch while holding the index lock; no raw client patch is applied.
    apply(&root, &patch, target, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    const PATCH: &str = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n";
    #[test]
    fn partial_replacement_is_reversible_without_unselected_edits() {
        let selection = [SelectedLine {
            old_line: Some(2),
            new_line: Some(2),
        }];
        let forward = selected_patch("a", PATCH, &selection, false).unwrap();
        assert!(forward.contains("-b\n+B\n"));
        let reverse = selected_patch("a", PATCH, &selection, true).unwrap();
        assert!(reverse.contains("+b\n-B\n"));
    }
    #[test]
    fn empty_and_stale_line_numbers_never_create_a_patch() {
        assert!(selected_patch("a", PATCH, &[], false).is_err());
        assert!(selected_patch(
            "a",
            PATCH,
            &[SelectedLine {
                old_line: Some(99),
                new_line: Some(99)
            }],
            false
        )
        .is_err());
    }
    #[test]
    fn partial_unstage_of_added_file_keeps_remaining_lines() {
        let patch = "diff --git a/a b/a\nnew file mode 100644\n--- /dev/null\n+++ b/a\n@@ -0,0 +1,2 @@\n+first\n+second\n";
        let selected = [SelectedLine {
            old_line: None,
            new_line: Some(1),
        }];
        let reverse = selected_patch("a", patch, &selected, true).unwrap();
        assert!(!reverse.contains("deleted file mode"));
        assert!(reverse.contains("-first\n second\n"));
    }
    #[test]
    fn actual_git_preserves_noncontiguous_and_mixed_changes() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let base = (1..=20).map(|i| format!("line {i}\n")).collect::<String>();
        repo.write("a file.txt", &base);
        repo.commit("base");
        let edited = base
            .replace("line 2\n", "changed 2\n")
            .replace("line 18\n", "changed 18\n");
        repo.write("a file.txt", &edited);
        let diff = git::read_diff_full(&repo.root, "a file.txt", false).unwrap();
        let selected = [SelectedLine {
            old_line: Some(2),
            new_line: Some(2),
        }];
        let patch = selected_patch("a file.txt", &diff.patch, &selected, false).unwrap();
        apply(repo.path(), &patch, "index", true).unwrap();
        apply(repo.path(), &patch, "index", false).unwrap();
        assert_eq!(
            repo.git(&["show", ":a file.txt"]),
            base.replace("line 2\n", "changed 2\n")
        );
        assert_eq!(
            std::fs::read_to_string(repo.root.join("a file.txt")).unwrap(),
            edited
        );
        let staged = git::read_diff_full(&repo.root, "a file.txt", true).unwrap();
        let reverse = selected_patch("a file.txt", &staged.patch, &selected, true).unwrap();
        // Discard a staged replacement while retaining an unrelated working-tree edit.
        apply(repo.path(), &reverse, "worktree", true).unwrap();
        apply(repo.path(), &reverse, "index", true).unwrap();
        apply(repo.path(), &reverse, "index", false).unwrap();
        apply(repo.path(), &reverse, "worktree", false).unwrap();
        assert_eq!(repo.git(&["show", ":a file.txt"]), base);
        assert_eq!(
            std::fs::read_to_string(repo.root.join("a file.txt")).unwrap(),
            base.replace("line 18\n", "changed 18\n")
        );
    }
    #[test]
    fn actual_git_handles_added_deleted_crlf_and_missing_newline() {
        for (before, after, old_line, new_line) in [
            ("", "first\nsecond\n", None, Some(1)),
            ("first\nsecond\n", "", Some(1), None),
            ("a\r\nb\r\n", "a\r\nB\r\n", Some(2), Some(2)),
            ("a\nb", "a\nB", Some(2), Some(2)),
        ] {
            let repo = super::super::git_test_repo::TestRepo::new();
            repo.write("special [x] 文件.txt", before);
            repo.commit("base");
            if after.is_empty() {
                std::fs::remove_file(repo.root.join("special [x] 文件.txt")).unwrap();
            } else {
                repo.write("special [x] 文件.txt", after);
            }
            let diff = git::read_diff_full(&repo.root, "special [x] 文件.txt", false).unwrap();
            let selected = [SelectedLine { old_line, new_line }];
            let forward =
                selected_patch("special [x] 文件.txt", &diff.patch, &selected, false).unwrap();
            apply(repo.path(), &forward, "index", true).unwrap();
            apply(repo.path(), &forward, "index", false).unwrap();
            let staged = git::read_diff_full(&repo.root, "special [x] 文件.txt", true).unwrap();
            let reverse =
                selected_patch("special [x] 文件.txt", &staged.patch, &selected, true).unwrap();
            apply(repo.path(), &reverse, "index", true).unwrap();
            apply(repo.path(), &reverse, "index", false).unwrap();
            assert_eq!(repo.git(&["show", ":special [x] 文件.txt"]), before);
        }
    }
}
