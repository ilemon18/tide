---
name: tide-release
description: Run Tide's full release flow only when the user explicitly asks to release / 发布 / 发版 / 打包发布. Runs the preflight and verification gate in fix mode, creates one subject-only commit through git-commit-message, derives the next patch tag (or the user's version), then atomically pushes main and that new tag to GitHub. Stops on any branch other than main; never force-pushes, moves or deletes tags, or publishes directly.
---

Read [`.ai/skills/tide-release/SKILL.md`](../../../.ai/skills/tide-release/SKILL.md) relative to the
repository root and follow it exactly. This file only makes the skill discoverable to this agent.
