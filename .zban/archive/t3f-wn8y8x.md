---
title: Open a zban key in backticks from a pull request or issue body
status: done
type: bug
discovered_from: t3f-8b9rk2
created_at: 2026-12-31T13:37:49Z
closed_at: 2026-12-31T14:29:03Z
---

In chat, a zban key in backticks such as `t3f-0c0fqx` opens the issue panel and shows the hover card (PR #7). In a pull request's body or comments, and in an issue's body or Activity, the same key stays plain code.

## Cause

`MarkdownCode` in `apps/web/src/components/ChatMarkdown.tsx` handles inline code only when the text is not from a git host (`if (!sourceControlContent && ...)`). Upstream skips it so that a path in a pull request body does not become a link to a file on the reader's disk. The zban key check that PR #7 added sits inside that same condition, so it never runs for that text. The pull request view and the issue panel both pass the project (`pullRequestMarkdownContext` and the issue panel's `markdownContext`), so nothing else is missing.

## Change

Move the zban key check out of the condition and keep the file path check inside it. Edit only the lines PR #7 added, so the fork's delta in that upstream file does not grow.

A key that is not an issue of the project stays plain text, as in chat. A key without backticks stays plain text too, as in chat.

Desktop and web only (ADR-4).

- [x] A zban key in backticks opens the issue and shows the hover card in a pull request's body and comments
- [x] The same works in an issue's body and Activity
- [x] A file path in backticks in a pull request body is still not a link
- [x] Checked in a dev build on a pull request whose body names a zban key, with a screenshot in the pull request

## Summary of Changes

- `MarkdownCode` in `ChatMarkdown.tsx` runs the zban key branch for any inline code; only the file chip stays behind `!sourceControlContent`. The browser test "opens a key in backticks from pull request text and leaves a file path as code" uses the real link with `sourceControlContent: true`; it failed before the change.
- Proof: `ChatMarkdown.browser` passed (125). In a dev build PR #28's description shows `t3f-wn8y8x` and `t3f-y34w2p` as links with state icons, and a click opens the issue; a key in an issue body links too. Screenshot in the pull request.
- Mara: REQ-ZBAN-ISSUES.
