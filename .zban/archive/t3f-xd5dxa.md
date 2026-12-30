---
title: Show pull requests and a true update time on zban issues
status: done
type: feature
parent: t3f-46b71s
blocked_by:
  - t3f-7mzxee
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:33:37Z
closed_at: 2026-12-30T19:34:37Z
---

Two facts an ordinary issue tracker shows and zban does not record. T3 Code can derive both.

## Pull requests

The issue panel can list linked pull requests, but the zban tracker always returns none. T3 Code stores the pull requests of each thread, and `ZbanThreadsLive.ts` already reads the threads linked to an issue. Show the pull requests of those threads.

Settle first: a thread can be linked to several issues and several pull requests, so a pull request can belong to another issue. Decide whether to show it on all of them or to leave out the ones that cannot be told apart. `closesIssue` stays false, because merging a pull request does not close a zban issue.

## Update time

zban records no update time, so the tracker reports the creation time as `updatedAt`. The list sorts by it, so an issue changed today stays far down. Use the time of the last commit that changed the issue file, in the copy that `t3f-7mzxee` chooses. For an edit not yet committed, use the file's own time. For a committed file that time is no guide, as a checkout changes it. The stored zban calls are not used, because they miss edits.

The list reads every issue of a folder, so get all commit times in one git call and measure it on a project with about 700 issues. Page cursors use the creation time today and must follow the new order.

## Scope

The logic stays in `packages/issue-tracker-zban` and fork-owned server files (ADR-1). Nothing is written to the issue file.

- [x] An issue lists the pull requests of its linked threads, with their state
- [x] The rule for a thread with several issues is decided and written in the requirement
- [x] An issue changed recently comes first in the list, and pages neither repeat nor skip an issue
- [x] The list stays fast on about 700 issues, with the measured time in this issue

## Summary of Changes

- **Linked pull requests (`REQ-ZBAN-ACTIVITY`)**: Extended `ZbanThreads` / `ZbanThreadsLive` to return non-dismissed pull requests per linked thread with their canonical host-aware key (`threadPullRequestKeyOf`) and total linked issue count across trackers. `issueLinkedPullRequests` in `packages/issue-tracker-zban/src/server/issueActivity.ts` includes all non-dismissed PRs for single-issue threads, restricts multi-issue threads to PRs whose title or `headBranch` mentions the key with key boundaries, deduplicates by canonical host-aware key (preferring populated snapshots and freshest `syncedAt`), keeps `closesIssue: false`, and caps at 50 entries sorted newest-linked first. Enabled `CAPABILITIES.linkedPullRequests` and updated `IssueDetailPanel.tsx` to key linked PR rows by `link.url` so cross-host collisions never duplicate rows on refresh.
- **Git-backed update time and paging (`REQ-ZBAN-ISSUES`)**: Added `issueUpdateTimes` to `ZbanProjects` / `ZbanProjectsLive` (one `git log --diff-merges=combined --format=tformat:%x1e%ct --diff-filter=AMCT --name-only -z --no-renames` per distinct verified HEAD plus one `git status --porcelain=v1 -z --untracked-files=all` per verified folder and `stat` for dirty/untracked issue files, merged via shared `mergeIssueUpdateTimes` with newest dirty mtime winning). Wired `updatedAt` across `listIssues`, `getIssueSummaries`, and `getIssue` (falling back to `createdAt`), and made `listIssues` cursors monotonic over normalized UTC ISO timestamps for both `sort: "updated"` and `sort: "created"`.
- **Ruled out**: `git log -m` (falsely stamps untouched `.zban/` files on upstream-sync merges where the second parent lacks `.zban/`; `--diff-merges=combined` captures real conflict resolutions without stamping unrelated merges) and repository+number PR deduplication (collapses GitHub and GitLab PRs sharing `org/repo#N`).
- **Touched Mara items**: `REQ-ZBAN-ISSUES`, `REQ-ZBAN-ACTIVITY`.
- **Performance (696-issue `convesoft/mara` repo)**: `listIssues(state=all, limit=50)` median 50.7 ms (min 49.6 ms, max 100.8 ms), full 4-page pagination returned all 696 unique issues with 0 duplicates and 0 skips; `git log --diff-merges=combined -- .zban/` measured 20.2 ms and `git status` 2.6 ms.
- **Verification**: `dev checks` passed (40 s; format, 9,866-file check, knip, graphql, html preview, i18n, astro, 8 test files / 70 tests including `IssueDetailPanel.browser.test.tsx`, React compiler, `check --variant assumptions`); `dev build` passed (7/7 targets); Mara revision comparison `c38b326faea..d9e8ba87889` `complete` with 0 lost checks (51 -> 61 tests); independent Thermos reviews approved with 0 open findings (Claude Fable R1 Approve; Codex Astra R3 Approve).
