---
title: Show what changed on a zban issue, and in which thread
status: in-progress
type: feature
parent: t3f-46b71s
blocked_by:
  - t3f-7mzxee
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:33:43Z
---

Activity lists the threads linked to an issue and its closing. An ordinary tracker also shows what changed: status, tasks, text, links. zban keeps no history, but T3 Code stores each call an agent makes to zban's MCP tools, with its time, its thread and its input.

## Source

The stored `create_issue` and `update_issue` calls are the main source. Measured on 2026-12-30 in the owner's database: 3,892 calls since 12 November, all readable, about 1% failed.

| Change                                     | Calls     |
| ------------------------------------------ | --------- |
| Text added at the end                      | 1,404     |
| Status                                     | 1,291     |
| Tasks ticked                               | 968       |
| Issue created                              | 946       |
| Description edited, with old and new text  | 524       |
| Links added or removed                     | about 155 |
| Description replaced, without the old text | 145       |
| Handoff note                               | 84        |
| Title                                      | 81        |
| Priority, tags, type                       | about 60  |

The calls are history only. They never decide the title, status, tasks or links that the panel shows, which come from the current copy of the file (`t3f-7mzxee`). For 133 of 565 issues the last recorded status differs from the file on `main`, because edits outside recorded calls are missing.

Build this after `t3f-7mzxee`. Before it, Activity would say "moved to done" while the panel still shows the project folder's older status.

Git is a weak source. Pull requests are squash-merged, so in four projects only 20 of 1,085 issues show ticks in more than one commit on the main branch.

## What Activity shows

- One entry per call, however much it changed, such as "Ticked 3 tasks, added Summary of Changes, moved to done", with a link to the thread.
- The names of ticked tasks. Added text and old and new text are shortened or folded. Check first what the panel's Markdown can fold.
- No entry for a failed call or for bookkeeping, such as removing a handoff note.

Build it in two steps: first created, status, ticked tasks, added sections and title, then links, description changes and the rest.

## Constraints

- Read only the threads linked to the issue. One pass over every stored call takes about 15 seconds. Measure the time to open an issue on a lead's long thread.
- Take the issue key from the call's own input, never from a mention elsewhere in it. `ZbanThreadsLive.ts` made that mistake with roles before its review.
- Codex and Claude store the tool under different names (`zban.update_issue`, `mcp__zban__update_issue`). Cover every provider the owner uses.
- The logic stays in `packages/issue-tracker-zban` and fork-owned server files (ADR-1). Nothing is written to the issue file (ADR-5).

## Limits to state in the requirement

- Changes made with the `zban` shell command, by hand, on another machine or in a thread that is not linked are missing.
- An entry can describe a change that the current copy lacks, for example from an abandoned worktree.
- A link shows in the Activity of the issue that was changed, not of the other one. `t3f-w6kaw5` shows current links on both.

The file also decides the closing. A closed issue has one "Closed" entry, at the time in the file. If a recorded call closed it, that entry names its thread, and the call's own entry leaves the closing out. An earlier closing that was undone stays an ordinary status change.

Decide whether the "Linked from" and "Worked on it in" entries stay when the same thread also has entries of its own.

- [ ] Activity shows creation, status, ticked tasks, added sections and title changes, each with its thread
- [ ] One call gives one entry, and a failed call gives none
- [ ] A call that only mentions another issue's key adds nothing to that issue
- [ ] The "Closed" entry is shown once, with the time from the file and the thread from the call
- [ ] The recorded calls change nothing in the panel outside Activity
- [ ] Activity shows link, description, priority, tag and type changes
- [ ] The time to open an issue is measured on the largest real thread and written here
- [ ] An issue still opens when the calls cannot be read
- [ ] REQ-ZBAN-ACTIVITY describes the entries and the limits
