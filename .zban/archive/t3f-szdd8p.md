---
title: Find zban issues that exist only on a worktree's branch
status: done
type: feature
discovered_from: t3f-8b9rk2
created_at: 2026-12-29T21:13:18Z
closed_at: 2026-12-29T22:37:14Z
---

A thread in a worktree reads the project folder's `.zban/` (ADR-5). An issue that an agent creates on the worktree's branch cannot be linked until the branch is merged.

`projectScope` knows the project and not the thread's worktree, so this needs a scope that follows the thread, or a second lookup in the worktree's `.zban/`. Keep the rule that a client cannot name a folder outside T3's own projects and worktrees.

## Design

A key that the project folder does not hold is looked up in the project's other worktrees, as git lists them. Keys are random, so this needs no thread, no change to the wire contract and none to upstream code. The link still names the project folder, so it works after the merge. If both hold the issue, the project folder wins.

- [x] Look up a missing key in the project's worktrees: read, link and search by key
- [x] Start zban only in worktrees that hold the issue's file (bor has 192 worktrees)
- [x] Prove it live with an issue that exists only in a worktree

## Summary of Changes

- A key that the project folder has no file for is looked up in the project's other worktrees. Git verifies each worktree that holds the file before it is read. Reading, linking and searching by key use it. The list does not.
- The link names the project folder. If both hold the issue, the project folder wins. Of several branch copies the file changed last wins (ADR-5).
- Proof on a dev build: an issue that exists only in a linked worktree was linked with `link_issue`, read, and opened in the issue panel. `ZbanProjectsLive.test.ts` covers nested, replaced and symlinked worktrees with real git.
- Ruled out: reading the thread's own worktree first, because tracker calls name a project and no thread.
