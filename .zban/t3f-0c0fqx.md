---
title: Draw a zban issue's links and task progress visually, without changing upstream's contract
status: in-progress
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
2. One extension point in the panel header. The issue panel has none: it takes no slot, and each tracker's differences are written into it. `STANDALONE_TRACKERS` in `issuePresentation.tsx` already holds a line per tracker with its name and icon, zban included. Add an optional header component to that entry, and render it once in `IssueDetailPanel.tsx` beside the state, given the issue's detail. That is about two lines in upstream's panel and one field in the list, the kind of registry edit FORK.md allows. Later zban visuals then live in fork files only, with no further upstream edit and no new conflict for the upstream sync.
3. A task meter as zban's header component, in a fork file. Count the body's checkboxes on the client, as zban counts them, in `packages/client-runtime` (AGENTS.md). Reuse the markup of `TunnelUsageMeter` in `cloud/TunnelUsage.tsx` by copying it into the fork file, unless moving it into a shared component is the smaller change to upstream.
4. Decide whether the text "**Tasks:** 3 of 5 tasks" stays in the body. Agents read the body through `read_issue`, so it is likely to stay.

Desktop and web only (ADR-4).

- [ ] Every zban link shows its state icon, in the panel and in chat, with no extra request
- [ ] The panel header shows the task meter for an issue with checkboxes, and nothing without them
- [ ] No change to `packages/contracts`
- [ ] The only upstream edits are the header field in `issuePresentation.tsx` and its one use in `IssueDetailPanel.tsx`; everything else is in fork-owned files
- [ ] Rejected in the pull request: a task meter drawn inside the description from a special zban link (it sits below the text, agents see an odd link, and chat would draw it too)
- [ ] Before and after screenshots in the pull request
