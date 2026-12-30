---
title: Show a zban issue's status history from git in Activity
status: todo
type: feature
related:
  - t3f-7mzxee
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:33:43Z
---

Activity lists the threads linked to an issue and its closing. An ordinary tracker also shows when an issue was started, reopened or renamed. zban keeps no history, but the issue file's git history has it.

T3 Code's issue events have the kinds `state-changed`, `closed`, `reopened`, `renamed`, `labeled` and `unlabeled`, and the panel already draws events among the comments. Read the commits that changed the issue file and compare the header fields of neighbouring versions.

## Limits to know

- The history is only as fine as the commits. Pull requests are squash-merged, so many issues first appear on the main branch as `done`: 78 of 107 in one of the owner's projects. The steps before that exist only on the branch.
- This is why it is related to `t3f-7mzxee`, which reads linked worktrees. Do that one first and share its git code, then a running branch shows its steps until the merge.
- A closed issue's file moves to `.zban/archive/`, so the history must follow both paths.
- Commits name the person who runs the agents, not the agent. Leave the actor out, or decide what to show.

Measure first how many issues would show more than their creation and closing. If it is few, cancel this issue.

- [ ] The share of issues with a useful history is measured, and the owner agrees to go on
- [ ] Activity shows status, title and tag changes with their times, in order with the linked threads
- [ ] The "Closed" entry is not shown twice
- [ ] An issue still opens without git or without commits
- [ ] REQ-ZBAN-ACTIVITY describes the events
