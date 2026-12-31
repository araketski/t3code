---
title: Show a pull request on the zban issue whose file names it
status: in-progress
type: feature
discovered_from: t3f-xd5dxa
created_at: 2026-12-31T13:04:35Z
---

The issue panel lists the pull requests of the threads linked to a zban issue. A thread linked to several issues adds only those pull requests whose title or branch names the issue's key. Lead threads link several issues and name their pull requests by feature, so most real pull requests stay hidden. When `t3f-xd5dxa` was designed, 8 of 9 zban threads with pull requests were linked to several issues.

Example, checked on 2026-12-31 with `read_issue` on the owner's server (0.1.19 build 7034): `t3f-3rjqv6` returns no pull requests. Its thread "Fork releases and in-app updates" made #3 and #6 and is linked to three issues. Neither pull request names the key, but the issue's own summary says "PR #3".

## Change

In a thread linked to several issues, also add a pull request that the current copy of the issue file names, by its URL or as `#N` or `PR #N`. Only the pull requests of linked threads count, so `#3` can only mean a pull request of one of those threads. A number counts only when exactly one pull request of those threads has it. A zban folder names no repository, so two pull requests with the same number in different repositories count only by URL.

A side chat copies its parent's issue links and pull requests. T3 Code does not count side chats as linked threads, and this change keeps that.

## Scope

The logic stays in `packages/issue-tracker-zban` (ADR-1). `closesIssue` stays false.

- [ ] `t3f-3rjqv6` shows #3, which its file names, and not #6, which it does not, checked with `read_issue` on a copy of the owner's data
- [ ] A pull request that names neither the key nor appears in the file stays hidden for a thread linked to several issues
- [ ] REQ-ZBAN-ACTIVITY states the rule
