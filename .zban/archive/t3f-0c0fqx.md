---
title: Draw a zban issue's links and task progress visually, without changing upstream's contract
status: done
type: feature
discovered_from: t3f-w6kaw5
created_at: 2026-12-31T13:04:48Z
closed_at: 2026-12-31T14:29:19Z
---

The issue panel shows a zban issue's links and task progress as Markdown text below a `---` line (`t3f-w6kaw5`). The owner wants them to look like the rest of the panel, without a change to `packages/contracts`.

## What already exists

- `ZbanIssueLink.tsx` (fork-owned) already reads each linked issue's summary, with its state and title, in one batched request per message, and shows the hover card. It can put `IssueStateGlyph` before the link with no extra request. Every zban link then shows its state, in the panel and in chat.
- `IssueStateGlyph` from `issuePresentation.tsx`, the colored state icon of the issue list.
- The "Linked pull requests" section (`PullRequestSection` and `LinkedPullRequestRow` in `IssueDetailPanel.tsx`) is the look to match.
- `TunnelUsageMeter` in `cloud/TunnelUsage.tsx` is a segmented "3 of 5" meter with `role="meter"`. `DesktopUpdateStatusIcon.tsx` has a small progress ring. Neither is a shared UI component.
- The Markdown filter drops `<progress>` and `<meter>`, so a bar cannot come from the issue text alone.

## Plan

1. State icons on zban links, in `ZbanIssueLink.tsx`. With them, the Links section reads like the pull request rows.
2. One extension point in the panel header. The issue panel has none: it takes no slot, and each tracker's differences are written into it. `STANDALONE_TRACKERS` in `issuePresentation.tsx` already holds a line per tracker with its name and icon, zban included. Add an optional header component to that entry, and render it once in `IssueDetailPanel.tsx` beside the state, given the issue's detail. That is about two lines in upstream's panel and one field in the list, the kind of registry edit FORK.md allows. Later zban visuals then live in fork files only, with no further upstream edit and no new conflict for the upstream sync.
3. A task meter as zban's header component, in a fork file. Count the body's checkboxes on the client, as zban counts them, in `packages/client-runtime` (AGENTS.md). Reuse the markup of `TunnelUsageMeter` in `cloud/TunnelUsage.tsx` by copying it into the fork file, unless moving it into a shared component is the smaller change to upstream.
4. Decide whether the text "**Tasks:** 3 of 5 tasks" stays in the body. Agents read the body through `read_issue`, so it is likely to stay.

Desktop and web only (ADR-4).

- [x] Every zban link shows its state icon, in the panel and in chat, with no extra request
- [x] The panel header shows the task meter for an issue with checkboxes, and nothing without them
- [x] No change to `packages/contracts`
- [x] The only upstream code edits are the header field in `issuePresentation.tsx` and its one use in `IssueDetailPanel.tsx`; everything else is in fork-owned files, apart from added entries in upstream files: the translation catalogs, the `zban-issue-progress` export and the `@t3tools/issue-tracker-zban` dependency in `packages/client-runtime/package.json` with its `pnpm-lock.yaml` entry, and cases in existing browser tests
- [x] Rejected in the pull request: a task meter drawn inside the description from a special zban link (it sits below the text, agents see an odd link, and chat would draw it too)
- [x] Before and after screenshots in the pull request

## Summary of Changes

- `ZbanIssueLink.tsx` draws the state icon (with the readable state as its label) before each zban link, from the summary it already loads; no extra request and no nested tooltip.
- `HeaderExtra` on `STANDALONE_TRACKERS` and `IssueHeaderExtra` in `issuePresentation.tsx`, rendered once in `IssueDetailPanel.tsx`. zban's `ZbanIssueHeader.tsx` shows `3 of 5 tasks`, or for an epic `8 of 9 closed · 3 of 5 tasks`, each part with its own segmented bar and `role="meter"`. In a narrow panel the labels and then the bars give way.
- The meter reads only zban's generated footer (`generatedFooter.ts`, shared by the server writer and `client-runtime`'s `zban-issue-progress`). The footer starts with a `<!-- zban-footer -->` marker and the reader takes the last one, so text the author wrote never feeds the meter. The "**Tasks:**" line stays in the body (plan step 4), because agents read it through `read_issue` and the meter reads it too.
- No change to `packages/contracts`. Upstream code edits for this issue: the header field and component in `issuePresentation.tsx` and one line in `IssueDetailPanel.tsx`. Added entries in upstream files: translation catalogs, the `client-runtime` export and its `@t3tools/issue-tracker-zban` dependency (with the `pnpm-lock.yaml` entry), and cases in existing browser tests.
- Tried and ruled out: counting the body's checkboxes on the client (author text could feed it, and it duplicated zban's count); parsing the whole body for the children heading (an author's copy could decoy it); a meter inside the description from a special zban link (rejected in the plan; noted in the pull request).
- Proof: `packages/issue-tracker-zban` tests, `IssueDetailPanel.browser` and `ChatMarkdown.browser` passed; `dev checks` passed on the PR head. Narrow layout checked in the dev app with real CSS: the old bar class overlapped by 12px and ran 36px into the state at 360px; the new one does neither at 360, 420 and 520px. Before (PR #7) and after screenshots in the pull request.
- Reviews: Codex GPT-6.3 Astra over five rounds and a Gemini 4 Neon second opinion; every finding fixed, last round PASS.
- Mara: REQ-ZBAN-ISSUES.
