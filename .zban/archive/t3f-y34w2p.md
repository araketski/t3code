---
title: Show zban statuses as readable state names
status: done
type: feature
discovered_from: t3f-w6kaw5
created_at: 2026-12-31T13:37:53Z
closed_at: 2026-12-31T14:28:50Z
---

The issue panel, the list and the hover card show zban's raw statuses, such as `done` and `in-progress`. The tracker sends the status as the state's name (`ZbanIssueTracker.ts`, the `open` and `closed` state builder), and upstream shows the name as it is.

## Change

Map each status to a readable name in `packages/issue-tracker-zban`: `Draft`, `To do`, `In progress`, `Done`, `Cancelled`. The category and close reason stay as they are, so filters and closing do not change. `read_issue` returns the same names.

Use the same names where the tracker writes statuses into text: the Links section of `issueBody.ts`, such as "(`done`, 4 of 4 tasks)", and Activity entries from `issueChanges.ts`, such as "moved to done".

Labels such as `feature` and `epic` stay as zban writes them, because they are zban's words for filtering.

No change to contracts or upstream files (ADR-1).

- [x] The panel, the list and the hover card show the readable names
- [x] The Links section and Activity use the same names
- [x] Filtering open and closed issues works as before
- [x] REQ-ZBAN-ISSUES names the mapping if it lists statuses

## Summary of Changes

- `statusName.ts` in `packages/issue-tracker-zban` maps draft, todo, in-progress, done and cancelled to Draft, To do, In progress, Done and Cancelled. `toState`, the Links rows of `issueBody.ts` ("(Done, 6 of 6 tasks)") and "moved to" in `issueChanges.ts` use it. Category and close reason are unchanged, so filters work as before. The lookup uses `Object.hasOwn`, so a status such as `toString` passes through unchanged (a test failed on the plain lookup).
- Proof: `vp test run packages/issue-tracker-zban` passed. `dev checks` passed on the PR head. In a dev build the badge reads "In progress" and the epic's Links rows read "(Done, 6 of 6 tasks)".
- Review: Codex GPT-6.3 Astra (thermo-nuclear-review) and a Gemini 4 Neon second opinion; findings fixed.
- Mara: REQ-ZBAN-ISSUES.
