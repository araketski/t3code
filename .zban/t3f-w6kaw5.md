---
title: Show a zban issue's links, epics and task progress, and offer its labels in the list filter
status: in-progress
type: feature
parent: t3f-46b71s
blocked_by:
  - t3f-7mzxee
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:33:32Z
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

- [ ] An issue shows its links in both directions, with title and status, and a click opens the linked issue
- [ ] An epic shows its progress and its children
- [ ] An issue and each child of an epic show their task progress
- [ ] The filter menu offers the labels in use, and picking one narrows the list
- [ ] The issue panel still offers no change to labels
- [ ] A linked issue shows the same status here and in its own panel
- [x] REQ-ZBAN-ISSUES describes all three, and the limit for a child created in a worktree
