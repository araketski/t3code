---
title: Show a linked issue as its worktree has it, before the merge
status: done
type: feature
parent: t3f-46b71s
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:25:23Z
closed_at: 2026-12-30T17:25:20Z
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
- [x] The panel, the linked-thread status and the list show a worktree's newer copy, committed or not, or the list's exception is documented with its measured time
- [x] An issue missing in the project folder uses the same choice
- [x] Assignees names running threads until the project folder's copy is closed
- [x] Tests cover each case in the table on real git repositories

## Summary of Changes

Implemented one shared git-history copy choice across `getIssue`, `getIssueSummaries`, and `listIssues`, keeping `Assignees` populated for running linked threads until the project folder copy is closed.

### Prototype measurements (2026-12-30, 5 runs each, throwaway script removed)

- `convesoft/bor` (193 worktrees, 109 issues): panel 11.0 ms median (10.9 to 11.7 ms); list with 109 linked issues x 5 worktrees 32.0 ms median (30.7 to 34.2 ms).
- `convesoft/mara` (42 worktrees, 696 issues): panel 14.9 ms median (13.8 to 17.3 ms); list with 50 linked issues x 3 worktrees 41.5 ms median vs 33.9 ms baseline `zban list`; worst-case all 696 issues x 3 worktrees 263.8 ms median (limiter: 38 distinct HEAD `git log` calls).
- SQLite linked-worktrees query on the 7.7 GB real database: 0.36 ms median, walking `orchestration_v2_projection_threads_issues_idx`.
- Decision: `listIssues` uses the same copy choice with no exception.

### Proof and checks

- `dev test` on all 5 zban test files (`copyChoice.test.ts`, `issueActivity.test.ts`, `ZbanIssueTracker.test.ts`, `ZbanProjectsLive.test.ts`, `ZbanThreadsLive.test.ts`): 5 files, 33 tests passed.
- `dev checks` on `3180eac127a`: passed (format, 0 lint/type errors across 9,768 files, knip, graphql, i18n, astro, 6 test files / 35 tests, `zban check`, `mara project validate`).
- `dev build`: passed (6/6 desktop, server, and web targets).
- Mara revision comparison (`5700568471b..cd8b1e3ac8d`): `verification-changes` and `test-changes` both complete with zero lost checks or tests.
- Live stack check against a disposable SQLite copy of real T3 data: `t3f-7mzxee` (`todo` in project folder, `in-progress` in this worktree) resolved to `in-progress` across `getIssue`, `getIssueSummaries`, and `listIssues`; `bor` (193 worktrees) `listIssues` ran in 77.3 ms.
- Independent thermos review (Codex `gpt-6.3-astra` high + Claude `claude-fable-5-2` medium): all security/correctness and code-quality findings resolved; final head `3180eac127a` approved with zero remaining findings.

### Tried and ruled out

- Per-worktree `git rev-parse HEAD` and per-(worktree, key) `git log`: replaced by single `git worktree list --porcelain -z` layout plus `git log` batched per distinct HEAD commit.
- Spawning `git` inside `packages/issue-tracker-zban`: kept all git execution behind `ZbanProjects` (`GitVcsDriver`) so `IssueTrackerRegistry.ts` stays untouched.
- Hardcoding SHA-1 only: added SHA-256 detection from git history SHAs so SHA-256 repositories resolve by history too.

### Mara IDs touched

ADR-5, REQ-ZBAN-ISSUES, REQ-ZBAN-ACTIVITY
