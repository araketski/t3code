---
title: Show zban statuses as readable state names
status: in-progress
type: feature
discovered_from: t3f-w6kaw5
created_at: 2026-12-31T13:37:53Z
---

The issue panel, the list and the hover card show zban's raw statuses, such as `done` and `in-progress`. The tracker sends the status as the state's name (`ZbanIssueTracker.ts`, the `open` and `closed` state builder), and upstream shows the name as it is.

## Change

Map each status to a readable name in `packages/issue-tracker-zban`: `Draft`, `To do`, `In progress`, `Done`, `Cancelled`. The category and close reason stay as they are, so filters and closing do not change. `read_issue` returns the same names.

Use the same names where the tracker writes statuses into text: the Links section of `issueBody.ts`, such as "(`done`, 4 of 4 tasks)", and Activity entries from `issueChanges.ts`, such as "moved to done".

Labels such as `feature` and `epic` stay as zban writes them, because they are zban's words for filtering.

No change to contracts or upstream files (ADR-1).

- [ ] The panel, the list and the hover card show the readable names
- [ ] The Links section and Activity use the same names
- [ ] Filtering open and closed issues works as before
- [ ] REQ-ZBAN-ISSUES names the mapping if it lists statuses
