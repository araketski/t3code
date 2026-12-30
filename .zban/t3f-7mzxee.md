---
title: Show a linked issue as its worktree has it, before the merge
status: in-progress
type: feature
parent: t3f-46b71s
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:25:23Z
---

The issue panel reads the project folder's copy of an issue whenever that folder has one. Work happens in worktrees, so a status, a ticked task or a summary stays hidden until the merge. The owner wants to see it while the work runs.

T3 Code knows which threads an issue is linked to and each thread's worktree. The tracker can read the issue from those worktrees and choose the current copy.

## Which copy is current

The candidates are the project folder's file and the files in the worktrees of threads linked to the issue, as they are on disk, committed or not.

- A copy is newer than another if the other's content appears earlier in its own git history, and the reverse is not true. An uncommitted edit counts as the last step of that history.
- The current copy is the one newer than every other copy with different content.
- If there is no such copy, the project folder's copy is current.

The rule covers these cases:

| Case                                                                          | Current copy         |
| ----------------------------------------------------------------------------- | -------------------- |
| Only the worktree changed, committed or not                                   | The worktree's       |
| The worktree still has an old version, also after a squash merge              | The project folder's |
| Both changed since the branch split off, for example in an abandoned worktree | The project folder's |
| Two worktrees changed it in parallel                                          | The project folder's |
| The worktree is gone                                                          | The project folder's |

An issue that the project folder does not hold is looked up in all worktrees of the project, as today, so that it can be linked. The same rule chooses among several copies. If it finds none, the file changed last wins, as today.

The choice never uses a file's time where git can decide, and never the stored zban calls or the order of the links.

## Where it applies

One function chooses the copy, and every reader uses it: the panel, the status beside a linked thread, the issue list, linked issues and children (`t3f-w6kaw5`) and the update time (`t3f-xd5dxa`). Otherwise the list and the panel show different statuses.

The list is the costly one. If the prototype shows that it is too slow, keep the list on the project folder and state the difference in REQ-ZBAN-ISSUES.

## Assignees

Assignees is empty once an issue is closed. With this change an agent's `done` shows before the review and the merge, while threads still work. Keep naming the running threads until the project folder's copy is closed.

## What the history shows (measured 2026-12-30, the owner's projects)

- 88% of 2,945 recorded issue updates name a worktree, and so do 86% of the changes to `done`.
- In two projects with many worktrees, 94 issues had committed changes on a branch. In 55 the copy was already in the history of `main`, so it was old. In 34 there was one newer copy, in 4 git showed which of several was newest, and in 1 the edits were truly parallel.
- Of 113 worktree copies that are not in the history of `main`, 41 have also changed on `main`, for example `in-progress` in the worktree and `done` on `main`. The project folder is right there. In the other 72 only the worktree changed.
- The folder of the last recorded call is no guide: for 29 of those 72 it is another folder.

## Limits

- An issue changed only in a worktree of no linked thread shows the project folder's copy.
- The project folder is as fresh as its last pull. T3 Code's automatic pull keeps it current, but skips a checkout with local changes or untracked files. The tracker does not work around that.

## Scope

- The logic stays in `packages/issue-tracker-zban` and fork-owned server files (ADR-1). No change to contracts, model-facing text or the panel.
- Read only.

ADR-5 says that the project folder wins and rejects reading a thread's own worktree. REQ-ZBAN-ACTIVITY says that a status changed in a worktree shows only after the merge. Revise both first.

- [x] Prototype the choice of the copy, and time the panel and the list on a project with about 200 worktrees and 700 issues
- [x] Revise ADR-5, REQ-ZBAN-ISSUES and REQ-ZBAN-ACTIVITY
- [ ] The panel, the linked-thread status and the list show a worktree's newer copy, committed or not, or the list's exception is documented with its measured time
- [ ] An issue missing in the project folder uses the same choice
- [ ] Assignees names running threads until the project folder's copy is closed
- [ ] Tests cover each case in the table on real git repositories
