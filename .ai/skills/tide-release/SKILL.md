---
name: tide-release
description: Run Tide's full release flow only when the user explicitly asks to release / 发布 / 发版 / 打包发布. Runs the preflight and verification gate in fix mode, creates one subject-only commit through git-commit-message, derives the next patch tag (or the user's version), then atomically pushes main and that new tag to GitHub. Stops on any branch other than main; never force-pushes, moves or deletes tags, or publishes directly.
---

# Tide release and push

Use only when the user explicitly asks to release, publish a version or push a release (release / 发布 / 发版 /
打包发布). This skill composes the canonical [release-check](../release-check/SKILL.md),
[verify](../verify/SKILL.md) and [git-commit-message](../git-commit-message/SKILL.md)
procedures. The request authorizes the commit, tag and push below; do not ask for a second confirmation. The
tag push triggers `.github/workflows/release.yml`; this skill never creates a GitHub Release object itself.

## Guard before any mutation

Run `git branch --show-current`. If it is not exactly `main`, stop immediately with:

    Release aborted: current branch is <branch>; only main can be released. Switch to main and rerun.

Do not fetch, check, commit, tag or push on another branch. Then stop on an in-progress merge, rebase,
cherry-pick or revert. Require an `origin` remote that resolves to a GitHub repository.

Run `git fetch --tags origin` before deriving the version. If local `main` is behind `origin/main`, stop and
report `git pull --rebase origin main`; never auto-rebase a dirty or diverged tree. Do not rewrite history.

## Version

- A user-supplied `X.Y.Z` or `vX.Y.Z` wins; validate semver and strip the leading `v`.
- Otherwise use the highest local semver `v*` tag after the fetch, increment the patch and drop any
  prerelease; with no tag use `0.0.1`.
- Stop when the target tag already exists locally or on `origin`, or is not newer than the latest tag. Never
  delete, force or move a tag.
- Announce the target. Do not run `scripts/set-version.mjs`: the tag is the version source and
  `release.yml` stamps `package.json`, `tauri.conf.json`, `Cargo.toml` and `Cargo.lock` from it.

## Gate and fixes

Run the [release-check](../release-check/SKILL.md) Gate in fix mode with `--allow-dirty` while the tree is
dirty; it owns the command order, verification gate, build and Rust tests. Then run the targeted tests from
the [verify](../verify/SKILL.md) Tests section that the release-check gate has not already run (it already runs
the full `cargo test`). Require one successful full `pnpm test:frontend` per gate pass. Reuse its result only
from this pass on the unchanged tree. After fixes the new pass must run it again. Run
`sh scripts/test-install.sh` when installer files changed and
`node --test scripts/dmg-contract.test.mjs` when DMG configuration, artwork, guards or the release workflow
changed. Rerun a failed step after fixing it, then restart the whole gate. Fix root causes; never weaken a
guard, delete a test, skip a step or pass `--no-verify`. If a failure is outside the worktree (credentials,
remote state, runner capacity), stop and report it.

## Changelog and one commit

Ensure `changes/unreleased.md` describes this release; add a concise entry when the current work is missing.
Never clear the file. Stage the tested tree with `git add -A` so the single commit matches the gate, then:

    bash .ai/skills/git-commit-message/scripts/collect.sh
    bash .ai/skills/git-commit-message/scripts/commit.sh "<subject>"

Compose exactly one English subject through that skill; show the body only in the reply. If there is nothing
to commit, do not create an empty commit: continue only when commits exist after the latest tag (or, with no
tag, when `HEAD` has commits); otherwise stop and report that there is nothing to release. A failing hook stops
the flow; never amend or bypass it. After the commit, `git status --porcelain=v1 -uall` must be empty; a dirty
tree stops the flow.

## Tag and push

Run the clean-tree preflight, create a lightweight tag on `HEAD`, then push only `main` and this new tag:

    pnpm release:check <version>
    git tag "v<version>"
    git push --atomic origin main "refs/tags/v<version>"
    git ls-remote origin refs/heads/main "refs/tags/v<version>"

Verify both remote refs match the local `HEAD` and tag commit. Never use `--tags` or `--follow-tags`, and
never force-push. If the push fails, keep the local commit and tag and report the exact retry refspec. Tag
pushes start `ci.yml` and `release.yml`; report the Actions URL and do not wait unless asked. Never create,
move or delete a tag or release to recover from a failure.

## Report

Report the branch, target version, commit hash and subject, every gate result, tag, remote verification and
the Actions trigger. On a guard stop, report the reason and the next command; do not continue partially.
