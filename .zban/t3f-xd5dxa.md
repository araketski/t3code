---
title: Show pull requests and a true update time on zban issues
status: in-progress
type: feature
parent: t3f-46b71s
blocked_by:
  - t3f-7mzxee
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:33:37Z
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

- [ ] An issue lists the pull requests of its linked threads, with their state
- [ ] The rule for a thread with several issues is decided and written in the requirement
- [ ] An issue changed recently comes first in the list, and pages neither repeat nor skip an issue
- [ ] The list stays fast on about 700 issues, with the measured time in this issue
