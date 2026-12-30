---
title: Show a linked issue as its worktree has it, before the merge
status: todo
type: feature
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:25:23Z
---

The issue panel reads the project folder's copy of an issue whenever that folder has one. Work happens in worktrees, so a status, a ticked task or a summary stays hidden until the merge. The owner wants to see it while the work runs.

T3 Code knows which threads an issue is linked to and each thread's worktree. The tracker can read the issue from those worktrees and pick a copy.

## What the history shows (measured 2026-12-30, the owner's projects)

- 88% of 2,945 recorded issue updates name a worktree, and so do 86% of the changes to `done`.
- Main threads make 62% of the updates, implementation workers 33%, research workers 4%. Reviewers and testers make almost none.
- 764 of 1,001 updated issues were edited by one thread only.
- In two projects with many worktrees, 94 issues had committed changes on a branch. In 55 the copy was already in the history of `main`, so it was old. In 34 there was one newer copy, in 4 git showed which of several was newest, and in 1 the edits were truly parallel.

## Which copy wins

1. Look only in the worktrees of threads linked to the issue.
2. Drop a copy whose content is already in the history of the project folder's branch. It is old.
3. Drop a copy that is an earlier version in another worktree's history.
4. An uncommitted edit is newer than any committed copy.
5. If several are left, take the one of the thread linked last, leaving out reviewers and testers. Researchers count, as they edit issues.
6. If none is left, or the file changed both in the project folder and in the worktree since the branch split off, the project folder's copy wins, as today.

## Scope

- The issue panel, and the status shown beside a linked thread. The full issue list stays on the project folder until its cost is measured.
- The logic stays in `packages/issue-tracker-zban` and fork-owned server files (ADR-1). No change to contracts, model-facing text or the panel.
- Read only. An issue that exists only in an unlinked worktree still opens by its key.
- Assignees keeps "open" as its condition. A running linked thread says more than a status that someone must remember to set.

ADR-5 says that the project folder wins and rejects reading a thread's own worktree. Revise it first.

- [ ] Prototype the choice of the copy, and time it on a project with about 200 worktrees
- [ ] Revise ADR-5 and REQ-ZBAN-ISSUES
- [ ] The panel and the linked-thread status show a worktree's newer copy, committed or not
- [ ] An old copy in a worktree never replaces a newer one in the project folder, also after a squash merge
- [ ] Tests cover each rule above on real git repositories
