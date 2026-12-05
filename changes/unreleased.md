# Unreleased

- Git Graph: remote branch and tag single-clicks locate the target commit without closing the picker; double-click checks out after confirmation. Navigation keeps unrelated filters and sort order, and visibility toggles preserve the selected commit or HEAD. The detached-HEAD filter-row return button is removed; toolbar Reset returns to the saved or most recent local branch.
- Git menu excludes lock repair and original-branch recovery entries; toolbar Reset returns to a valid saved/recent branch, skips stale saved branches, aborts in-progress operations and protects untracked files.
- Git Graph More no longer duplicates the toolbar Reset action.
