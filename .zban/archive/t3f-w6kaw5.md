---
title: Show a zban issue's links, epics and task progress, and offer its labels in the list filter
status: done
type: feature
parent: t3f-46b71s
blocked_by:
  - t3f-7mzxee
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:33:32Z
closed_at: 2026-12-30T17:57:09Z
---

Three gaps against an ordinary issue tracker, all in how T3 Code reads zban.

## Links between issues

zban returns parent, children, blockers, blocked issues, related issues and where an issue was discovered, in both directions. T3 Code shows none of them, as its issue contract has no field for them. The owner's projects use them heavily: in four of them, 462 of 1,085 issues have a parent and 268 have a blocker.

Add a short Links section below the description, with the key, title and status of each linked issue. An epic starts with its progress, such as "8 of 9 closed", then its children. A click opens the issue, as a zban link in chat does. Agents that read the issue through T3 Code see the section too.

An issue's own links come from its current copy, as `t3f-7mzxee` chooses it. Links that other issues hold, such as an epic's children, come from the project folder, because zban finds them within one folder. The title, status and task count of each linked issue come from that issue's current copy.

A child created in a worktree therefore appears under its epic only after the merge. The owner accepts this for now.

Find out first whether the issue panel's Markdown opens a zban link. The chat does since `t3f-pmfh1w`.

## Task progress

zban counts the checkboxes of an issue as its tasks and does not close an issue with open ones. 982 of 1,085 issues in four of the owner's projects have them. Show the count, such as "3 of 5 tasks", on the issue and on each child of an epic. Count the tasks in the current copy, so a box ticked in a worktree counts at once. The checkboxes stay read-only: ticking one is an edit and belongs to `t3f-3r1pbs`.

## Labels

The tracker applies a label filter, but the filter menu has no zban labels to offer, because the tracker has no `listCandidates`. Return the types, priorities and tags in use. The server asks only trackers whose `labels` capability is on, and the panel uses the same flag to draw its label control. Confirm that the control stays disabled for a read-only issue, and that a label change is refused.

## Scope

The logic stays in `packages/issue-tracker-zban` (ADR-1). No tree view and no filter by epic in the list, as those need changes to upstream's page. Picking the label `epic` lists the epics, and an epic lists its children.

- [x] An issue shows its links in both directions, with title and status, and a click opens the linked issue
- [x] An epic shows its progress and its children
- [x] An issue and each child of an epic show their task progress
- [x] The filter menu offers the labels in use, and picking one narrows the list
- [x] The issue panel still offers no change to labels
- [x] A linked issue shows the same status here and in its own panel
- [x] REQ-ZBAN-ISSUES describes all three, and the limit for a child created in a worktree

## Summary of Changes

Implemented bidirectional issue links, epic/task progress, and label filter candidates for zban issues:

- Added `packages/issue-tracker-zban/src/server/issueBody.ts` (`collectIssueRelations`, `referencedIssueKeys`, `formatIssueBody`) with table-driven 7-group link rendering, `(X of Y closed)` epic progress (omitted if any child fails resolution), `**Tasks:** X of Y task(s)` counts on issues and epic children, angle-bracket `<zban://...>` URLs, and numeric HTML entity escaping for linked titles so Markdown, HTML entities, and math delimiters render literally in both math modes.
- Wired `ZbanIssueTracker.ts` to expose `capabilities.labels = true` (read-only, `update` absent), implement `listCandidates` across project folder and winning worktree copies, use empty reverse links when the project copy is absent (preventing unmerged worktree children from leaking), and resolve linked issue metadata through the shared current-copy path.
- Added a one-line upstream guard in `apps/web/src/components/issue/IssueDetailPanel.tsx` (`detail.capabilities.labels && (canLabel || detail.capabilities.edit)`) so read-only zban issues do not render a disabled "Change labels" button with a misleading triage tooltip.
- Split the growing tracker test suite into `ZbanIssueTracker.test.ts` (719 lines), `ZbanIssueTracker.testkit.ts`, and `ZbanIssueTracker.links.test.ts`, plus `issueBody.test.ts`.
- Updated Mara requirement `REQ-ZBAN-ISSUES` in `docs/fork/zban-tracker.mara.md`.

### Tried and ruled out

- Backslash-escaping linked titles (`\[web\]`): ruled out after review showed `wordsHast` interprets `\[...\]` as display math when math rendering is enabled; switched to numeric character references (`&#91;`, etc.) verified in `wordsHast` with math both on and off.
- Falling back to `scopeIssue ?? issue` for reverse links when the project copy is absent: ruled out because it exposed unmerged worktree children in violation of `REQ-ZBAN-ISSUES`; replaced with empty reverse links.

### Proof

- `dev checks` on `bcf21981b99`: passed (format, vp check across 9,772 files, knip, HTML preview assets, i18n, astro check, 5 test files / 26 tests including Chromium `IssueDetailPanel.browser.test.tsx`, react compiler, `check --variant assumptions`).
- `dev build` on `bcf21981b99`: passed (6/6 targets).
- `dev test` on all 9 affected files (zban server tests, `ZbanProjectsLive`, `ZbanThreadsLive`, `IssueService`, `IssueDetailPanel.browser.test.tsx`): passed (59 tests).
- Mara revision comparison (`24d54c1b313..bcf21981b99`): `verification-changes` and `test-changes` both `complete`, 0 lost checks, tests 15 -> 23.
- Live-DB stack verification on real epic `t3f-46b71s` confirmed child progress, current-copy worktree resolution, `listCandidates`, and `labels: ["epic"]` filtering.
- Independent `thermos` reviews: Claude Fable (R2 `4f4ccaacfe1`) Approve; Codex Astra (R3 `bcf21981b99`) Approve with 0 open findings.
