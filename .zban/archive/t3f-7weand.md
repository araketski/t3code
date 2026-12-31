---
title: Show a pull request on the zban issue whose file names it
status: done
type: feature
discovered_from: t3f-xd5dxa
created_at: 2026-12-31T13:04:35Z
closed_at: 2026-12-31T14:28:58Z
---

The issue panel lists the pull requests of the threads linked to a zban issue. A thread linked to several issues adds only those pull requests whose title or branch names the issue's key. Lead threads link several issues and name their pull requests by feature, so most real pull requests stay hidden. When `t3f-xd5dxa` was designed, 8 of 9 zban threads with pull requests were linked to several issues.

Example, checked on 2026-12-31 with `read_issue` on the owner's server (0.1.19 build 7034): `t3f-3rjqv6` returns no pull requests. Its thread "Fork releases and in-app updates" made #3 and #6 and is linked to three issues. Neither pull request names the key, but the issue's own summary says "PR #3".

## Change

In a thread linked to several issues, also add a pull request that the current copy of the issue file names, by its URL or as `#N` or `PR #N`. Only the pull requests of linked threads count, so `#3` can only mean a pull request of one of those threads. A number counts only when exactly one pull request of those threads has it. A zban folder names no repository, so two pull requests with the same number in different repositories count only by URL.

A side chat copies its parent's issue links and pull requests. T3 Code does not count side chats as linked threads, and this change keeps that.

## Scope

The logic stays in `packages/issue-tracker-zban` (ADR-1). `closesIssue` stays false.

- [x] From its multi-issue thread, `t3f-3rjqv6` gets #3, which its file names, and not #6, which it does not. Checked with the real matcher on a copy of the owner's data instead of `read_issue`, because the dev copy holds no pull requests. #6 still shows, from a second thread linked only to this issue
- [x] A pull request that names neither the key nor appears in the file stays hidden for a thread linked to several issues
- [x] REQ-ZBAN-ACTIVITY states the rule

## Summary of Changes

- `issueLinkedPullRequests` in `issueActivity.ts` also includes, from a thread linked to several issues, a pull request that the issue's current file names by URL (also a sub-page of it) or as a standalone `#N` / `PR #N`, when exactly one linked pull request has that number. `ZbanIssueTracker.getIssue` passes the raw body. A colour that runs into letters (`#3b82f6`), `owner/repo#3`, `page#3`, inline link targets (`(#3)`, `(#3.1)`, `(#3 "Setup")`, `( #3 )`) and entities (`&#3;`) never count; each case is in the test. Still counted: a reference-style link definition (`[step]: #3`) and an all-digit colour (`#123`) when a linked pull request has that number.
- Proof on real data: a read-only copy of the owner's `statev2.sqlite`, the current `t3f-3rjqv6` file and the real `issueLinkedPullRequests` (not `read_issue` through a server, since the dev copy holds no pull requests). From the multi-issue thread "Fork releases and in-app updates" alone (PRs 3, 6, 8, 9, 14, 21) it returns #3 only; without the body it returns none. The full result is #3 and #6, because a second thread linked only to this issue made both, and a single-issue thread counts all its pull requests, as REQ-ZBAN-ACTIVITY says. The copy was deleted afterwards.
- `vp test run packages/issue-tracker-zban` passed; `dev checks` passed on the PR head. Reviews: Codex GPT-6.3 Astra over five rounds found the anchor and entity cases, all fixed; the last round passed.
- Tried and ruled out: parsing the whole body for any `#N` (matched colours and anchors).
- Mara: REQ-ZBAN-ACTIVITY.
