---
title: Merge and release clean upstream syncs without asking
status: draft
type: feature
discovered_from: t3f-8xfykj
created_at: 2026-12-30T16:59:33Z
---

Goal: the fork follows upstream nightlies end to end. The owner wants this once the version that asks has run for a while.

Today `~/.t3/workflows/upstream-sync.ts` on `t3gion` opens a thread in the "Upstream sync" group: for a clean sync it asks whether to merge and release, after a conflict or a failed check it asks whether to fix that.

- [ ] Look at how the syncs since 2026-12-30 went: which needed a person, and whether a clean one ever broke the fork
- [ ] Agree with the owner what runs without a question: merge and release of a clean sync, resolving conflicts, updating the devices
- [ ] Change the workflow, ADR-2 and FORK.md to match, and still open a thread when something fails
