---
title: A zban issue's tab shows its key in capitals, and one issue can open in two tabs
status: in-progress
type: bug
discovered_from: t3f-xd5dxa
created_at: 2026-12-31T13:04:40Z
---

Seen by the owner on 2026-12-31 on 0.1.19 build 7034, with `t3f-3rjqv6`:

- The issue panel's tab reads `T3F-3RJQV6`, while the panel's header reads `t3f-3rjqv6`. T3 Code stores the key in capitals (`key`) and keeps zban's form in `displayKey`, so the tab probably uses `key`.
- The same issue was open in two tabs. The cause is not known. It may be two openings of one issue under two letter cases, such as one from a chat link and one from the list.

Find the cause before fixing it. The fix belongs in fork-owned code if it can.

- [ ] Find which field the tab label reads and why the issue had two tabs
- [ ] The tab shows `t3f-3rjqv6`
- [ ] Opening the same issue from the list and from a chat link selects one tab
