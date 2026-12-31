---
title: Draw a zban issue's links and task progress visually, without changing upstream's contract
status: draft
type: feature
discovered_from: t3f-w6kaw5
created_at: 2026-12-31T13:04:48Z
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
2. A task meter in the panel header, counted on the client from the body's checkboxes, as zban counts them. Put the counting in `packages/client-runtime` (AGENTS.md) and the meter beside the state. That is a small edit to upstream's panel. Reuse the meter's markup by moving `TunnelUsageMeter`'s meter into a shared component, or copy it into a fork file, whichever is the smaller change to upstream.
3. Decide whether the text "**Tasks:** 3 of 5 tasks" stays in the body. Agents read the body through `read_issue`, so it is likely to stay.

Desktop and web only (ADR-4).

- [ ] Every zban link shows its state icon, in the panel and in chat, with no extra request
- [ ] The panel header shows the task meter for an issue with checkboxes, and nothing without them
- [ ] No change to `packages/contracts`
- [ ] Before and after screenshots in the pull request
