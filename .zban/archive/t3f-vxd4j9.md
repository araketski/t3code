---
title: Show what changed on a zban issue, and in which thread
status: done
type: feature
parent: t3f-46b71s
blocked_by:
  - t3f-7mzxee
discovered_from: t3f-hax4cy
created_at: 2026-12-30T00:33:43Z
closed_at: 2026-12-30T18:47:04Z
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

- [x] Activity shows creation, status, ticked tasks, added sections and title changes, each with its thread
- [x] One call gives one entry, and a failed call gives none
- [x] A call that only mentions another issue's key adds nothing to that issue
- [x] The "Closed" entry is shown once, with the time from the file and the thread from the call
- [x] The recorded calls change nothing in the panel outside Activity
- [x] Activity shows link, description, priority, tag and type changes
- [x] The time to open an issue is measured on the largest real thread and written here
- [x] An issue still opens when the calls cannot be read
- [x] REQ-ZBAN-ACTIVITY describes the entries and the limits

## Summary of Changes

Implemented recorded zban MCP call history in issue Activity:

- Added `packages/issue-tracker-zban/src/server/issueChanges.ts` (exported via `@t3tools/issue-tracker-zban/server/issueChanges`) to parse completed `create_issue` and `update_issue` calls across Codex (`zban.*`), Claude (`mcp__zban__*`), Antigravity (`zban.*` / `mcp__zban__*`), and OpenCode 2 (`t3u-<8-hex>-zban_*`), matching strictly by `input.id` (updates) or `output` `id` (creates) and rejecting failed/non-zban calls.
- Summarized each call into one Activity entry with clickable thread links, ticked/unticked tasks (supporting `-`, `*`, `+`, and numbered markers while skipping flush-left and indented fenced code blocks and preserving reordered and duplicate-label transitions), folded `<details><summary>` blocks with dynamic backtick fences for appended sections, description edits/rewrites, and handoff notes, explicit `body: ""` clearing (`Cleared the description`), link additions/removals with `<zban://...>` URLs, and bounded inline fields/lists (surrogate-pair safe).
- Added `ZbanThreads.issueCalls` and implemented it in `apps/server/src/issue/ZbanThreadsLive.ts` with a single read-only query walking `orchestration_v2_projection_turn_items_thread_type_idx (thread_id, type, status)`, preserving interrupts and returning `[]` on error.
- Updated `packages/issue-tracker-zban/src/server/issueActivity.ts` to merge call entries with linked threads (keeping delegated roles and no-call threads while pruning redundant plain `Linked from` entries), attribute the single file-timed `Closed` entry to the first closing call after the latest recorded reopening (clamping whole-second rounding drift `< 2s` so `IssueDetailPanel`'s `createdAt` sort keeps `Closed` last), and cap rendered call entries at 200.
- Wired `ZbanIssueTracker.getIssue` to read `threads.issueCalls` and pass `(calls, input.scope)` into `issueActivity`, leaving all fields outside Activity strictly file-backed.
- Updated Mara requirement `REQ-ZBAN-ACTIVITY` in `docs/fork/zban-tracker.mara.md`.

### Measured open time on the largest real threads (2026-12-30, 7.7 GB live database)

- Largest linked-issue thread (`26f9a7d2…`, 3,253 turn items, 27 linked threads on `bor-t8ykb3`): **5.88 ms** median SQL query on live DB; **25.6 ms** end-to-end `getIssue` on disposable DB copy.
- This lead thread (`f9201240…`, 2,228 turn items, 8 linked threads on `t3f-w6kaw5`): **4.91 ms** median SQL query; **17.4 ms** end-to-end `getIssue` (14 Activity entries).
- Most issue calls in one thread (`622f2aec…`, 264 calls, ~400 KB payloads): **19 ms** SQL query (Fable read-only measurement).
- Largest thread by stored tool data (`2bb93953…`, 75 MB): **39 ms** SQL query (Fable read-only measurement).

### Tried and ruled out

- Putting `ORDER BY i.ordinal, i.turn_item_id` in SQL: ruled out because SQLite fell back to `orchestration_v2_projection_turn_items_thread_ordinal_idx` (scanning all 3,253 items) instead of `orchestration_v2_projection_turn_items_thread_type_idx`; sorting the small result set in JS kept the indexed plan.
- Picking the last matching `outputClosedAt` for closing attribution: ruled out because zban preserves `closed_at` on `done -> cancelled`; switched to the first chronological match after the latest recorded reopening.
- Pure net bag-count checklist diffing and flush-left-only fence parsing: ruled out because newly added checkboxes looked unticked, duplicate opposite transitions cancelled, and indented fences leaked examples; switched to fenced-aware line-by-line + unmatched bag diffing.

### Proof

- `dev checks` on `85e5545c1c9`: passed (unused patches, format, `vp check` across 9,774 files, knip, graphql, HTML preview assets, i18n, astro check, 7 test files / 53 tests, `check --variant assumptions`).
- `dev build` on `85e5545c1c9`: passed (6/6 targets).
- Mara revision comparison (`7745e98f24e..85e5545c1c9`): `verification-changes` and `test-changes` both `complete`, 0 lost checks, tests 23 -> 51.
- Independent `thermos` reviews: Claude Fable Approve (R1/R2, 1-line indented-fence fix verified with test); Codex Astra Approve (R4 on `85e5545c1c9`, 0 open findings).
