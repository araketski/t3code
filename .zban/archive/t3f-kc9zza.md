---
title: A zban issue's tab shows its key in capitals, and one issue can open in two tabs
status: done
type: bug
discovered_from: t3f-xd5dxa
created_at: 2026-12-31T13:04:40Z
closed_at: 2026-12-31T14:29:08Z
---

Seen by the owner on 2026-12-31 on 0.1.19 build 7034, with `t3f-3rjqv6`:

- The issue panel's tab reads `T3F-3RJQV6`, while the panel's header reads `t3f-3rjqv6`. T3 Code stores the key in capitals (`key`) and keeps zban's form in `displayKey`, so the tab probably uses `key`.
- The same issue was open in two tabs. The cause is not known. It may be two openings of one issue under two letter cases, such as one from a chat link and one from the list.

Find the cause before fixing it. The fix belongs in fork-owned code if it can.

- [x] Find which field the tab label reads and why the issue had two tabs
- [x] The tab shows `t3f-3rjqv6`
- [x] Opening the same issue from the list and from a chat link selects one tab

## Summary of Changes

- Cause: the tab label read `key`, which T3 Code stores in capitals. The surface id was built from the key as given, so an opening with `t3f-3rjqv6` (a chat link) and one with `T3F-3RJQV6` (the list) made two surfaces. This mechanism matches the report; the owner's saved tabs were not inspected, so it is the likely cause rather than a proven one.
- Fix: `canonicalIssueTarget` in `rightPanelStore.ts` stores zban targets with host `zban` and an upper-case key, and builds the id from that, so both openings select one tab. `RightPanelTabs.tsx` titles a zban tab with the lower-case key. Storage version 18 migrates saved zban tabs; the migration test goes through `persist.rehydrate()` from version 17 and failed before the bump.
- Proof: `rightPanelStore` and `RightPanelTabs` tests passed (45). In a dev build the tab reads `t3f-46b71s`, and reopening from the list keeps one tab.
- Mara: REQ-ZBAN-ISSUES.
