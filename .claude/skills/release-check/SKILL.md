---
name: release-check
description: Run Tide's release preflight only when the user explicitly asks for a release check / 发布前检查 / 打包前检查. Checks local Git/version state, workflows, Tauri bundle and update manifest, then runs verification, build and Rust tests. Fixes local failures but never commits, tags, pushes or publishes. Its static check does not query GitHub.
---

Read [`.ai/skills/release-check/SKILL.md`](../../../.ai/skills/release-check/SKILL.md) relative to the
repository root and follow it exactly. This file only makes the skill discoverable to this agent.
