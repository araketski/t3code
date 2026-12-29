---
title: Find zban issues that exist only on a worktree's branch
status: draft
type: feature
discovered_from: t3f-8b9rk2
created_at: 2026-12-29T21:13:18Z
---

A thread in a worktree reads the project folder's `.zban/` (ADR-5). An issue that an agent creates on the worktree's branch cannot be linked until the branch is merged.

`projectScope` knows the project and not the thread's worktree, so this needs a scope that follows the thread, or a second lookup in the worktree's `.zban/`. Keep the rule that a client cannot name a folder outside T3's own projects and worktrees.
