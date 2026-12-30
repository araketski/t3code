---
title: "Show who works on a zban issue: linked threads in Activity and Assignees"
status: done
type: feature
discovered_from: t3f-8b9rk2
created_at: 2026-12-30T00:06:57Z
closed_at: 2026-12-30T00:23:54Z
---

The owner wants to see in the issue panel which agents and threads work on an issue, and to click through to a delegated worker's thread. zban keeps no history and names no people, so Activity and Assignees are empty today.

A link between an issue and a thread is the source. The lead links its own thread and the thread of every child it gives the issue to (a rule in the owner's instruction files, not in T3 Code). `delegate_task` stays as it is: T3 Code already stores the call in the lead's thread, with `role` and the child's thread id.

**Activity**, oldest first: one entry per linked thread, with a link to it, its model and the time of the link, and one entry when the issue is closed.

- Main thread, or a child without a known role: "Linked from <thread>".
- Child with a role: "Working on it in", then "Worked on it in". The same for review, research, design and test. A failed or stopped run says so. "Reviewed" means finished, not approved.

**Assignees**: the models of linked implementation threads that run now, else of linked threads without a role that run now. Only while the issue is open: a status changed in a worktree shows here only after the merge, so "in progress" would hide most delegated work. Never reviewers, testers or researchers.

Constraints: the logic stays in `packages/issue-tracker-zban`, with one fork-owned server file that hands it the thread data (as `ZbanProjectsLive.ts` does for folders). No change to model-facing text, contracts or the panel (ADR-1). Nothing is written to the issue file (ADR-5).

Left out: mentions in chat, review verdicts, the git history of the issue file, live updates (the panel refreshes as before).

- [x] A thread title in an Activity entry opens the thread
- [x] Activity and Assignees follow the rules above, also after a run ends
- [x] An issue still opens when the thread data cannot be read

## Summary of Changes

- `issueActivity.ts` in the zban package holds the rules for Activity and Assignees. `ZbanThreadsLive.ts` on the server hands it the linked threads. The only upstream edit is the wiring in `IssueTrackerRegistry.ts`.
- The role comes from the line T3 Code puts first in a delegated thread, the state from the thread snapshot, the model from the run that used it.
- Proven in a dev build with a demo project: the entries, the click into a worker's thread, and Assignees before and after the worker's run ended. The panel shows a change after Refresh or its 30 second cache.
- Tried and dropped: reading the role from the stored `delegate_task` call (a call can mention another thread, and a blocking call names no child until it ends) or from the task record (another server's children have none here) and the state from the newest run (a held or cancelled follow-up hides the run that works).
- Requirement REQ-ZBAN-ACTIVITY, decision ADR-5.
